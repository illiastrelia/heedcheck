import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { comparePaths, isInside } from "../core/paths.ts";
import { combinedChanges, type Fix, type Move, type Plan, throughLink } from "./plan.ts";

export type { Change, Fix, Plan, Reanalyze, Suggestion } from "./plan.ts";
export { combinedChanges, planFixes, writeRootOf } from "./plan.ts";

/**
 * Writes a plan. Before touching anything it checks every target again: inside the write root,
 * not through a symlink, and unchanged on disk since the plan was shown. If any check fails,
 * nothing is written.
 */
export function applyFixes(plan: Plan, onNote: (text: string) => void = () => {}): string[] {
  const changes = combinedChanges(plan.fixes).sort((a, b) => comparePaths(a.file, b.file));
  const moves: Move[] = plan.fixes.flatMap((f) => f.moves ?? []);
  for (const m of moves) checkMove(m, plan.writeRoot);
  for (const c of changes) {
    if (!isInside(c.file, plan.writeRoot))
      throw new Error(`refusing to write outside the project: ${c.file}`);
    if (throughLink(c.file, plan.writeRoot))
      throw new Error(`refusing to write through a symlink: ${c.file}`);
    if (c.before === null && occupied(c.file)) {
      throw new FixWriteError(c.file, "something already exists at this path", []);
    }
    if (current(c.file) !== c.before) {
      throw new FixWriteError(c.file, "changed since the plan was made; run fix again", []);
    }
    if (c.before !== null) {
      try {
        accessSync(c.file, constants.W_OK);
      } catch {
        throw new FixWriteError(c.file, "is not writable", []);
      }
    }
  }
  // Stage every new content in a temporary file next to its target, then rename them all. A
  // failure while staging leaves the project untouched; renaming replaces the directory entry,
  // so hardlinked files elsewhere are not modified.
  const staged: { tmp: string; file: string }[] = [];
  const createdDirs: string[] = [];
  try {
    for (const c of changes) {
      if (c.after === null) continue;
      const dir = path.dirname(c.file);
      if (!existsSync(dir)) {
        // Remember the topmost directory created, so a failure can remove all of them.
        let top = dir;
        while (!existsSync(path.dirname(top))) top = path.dirname(top);
        mkdirSync(dir, { recursive: true });
        createdDirs.push(top);
      }
      const tmp = path.join(dir, `.${path.basename(c.file)}.heedcheck-${process.pid}.tmp`);
      writeFileSync(tmp, c.after, { flag: "wx" });
      // Keep the original file's permissions (a private file stays private).
      if (c.before !== null) chmodSync(tmp, statSync(c.file).mode & 0o7777);
      staged.push({ tmp, file: c.file });
    }
  } catch (error) {
    for (const s of staged) rmSync(s.tmp, { force: true });
    for (const d of createdDirs.reverse()) rmSync(d, { recursive: true, force: true });
    const reason = error instanceof Error ? error.message : String(error);
    throw new FixWriteError(staged.at(-1)?.file ?? plan.writeRoot, reason, []);
  }
  const done: string[] = [];
  try {
    for (const s of staged) {
      renameSync(s.tmp, s.file);
      done.push(s.file);
    }
    for (const c of changes) {
      if (c.after !== null) continue;
      rmSync(c.file, { force: true });
      done.push(c.file);
    }
  } catch (error) {
    for (const s of staged) rmSync(s.tmp, { force: true });
    const reason = error instanceof Error ? error.message : String(error);
    throw new FixWriteError(plan.writeRoot, reason, done);
  }
  for (const m of moves) applyMove(m, plan.writeRoot, done, onNote);
  return done;
}

/** Refuses a move whose folders changed since the plan, or that would write through a link. */
function checkMove(m: Move, writeRoot: string): void {
  for (const p of [m.from, m.to, ...m.links]) {
    if (!isInside(p, writeRoot)) throw new Error(`refusing to write outside the project: ${p}`);
  }
  let from: ReturnType<typeof lstatSync>;
  try {
    from = lstatSync(m.from);
  } catch {
    throw new FixWriteError(m.from, "no longer exists; run fix again", []);
  }
  if (!from.isDirectory() || throughLink(m.from, writeRoot))
    throw new FixWriteError(m.from, "is no longer a plain folder; run fix again", []);
  if (occupied(m.to)) throw new FixWriteError(m.to, "something already exists at this path", []);
  if (throughLink(m.to, writeRoot))
    throw new FixWriteError(m.to, "would be written through a symlink", []);
  for (const l of m.links) {
    if (l !== m.from && occupied(l))
      throw new FixWriteError(l, "something already exists at this path", []);
  }
}

/**
 * Moves the folder, then links each old place to the new one. Where a symlink can't be made
 * (Windows without Developer Mode), the folder is copied there instead and a note says so. If
 * that fails too, the folder is moved back.
 */
function applyMove(m: Move, writeRoot: string, done: string[], onNote: (t: string) => void): void {
  const show = (p: string) => path.relative(writeRoot, p).split(path.sep).join("/");
  mkdirSync(path.dirname(m.to), { recursive: true });
  renameSync(m.from, m.to);
  done.push(m.to);
  const made: string[] = [];
  try {
    for (const link of m.links) {
      mkdirSync(path.dirname(link), { recursive: true });
      try {
        symlinkSync(path.relative(path.dirname(link), m.to), link, "dir");
      } catch {
        cpSync(m.to, link, { recursive: true });
        onNote(
          `could not create a symlink at ${show(link)}; copied the skill there instead (keep the copies in sync)`,
        );
      }
      made.push(link);
      done.push(link);
    }
  } catch (error) {
    for (const l of made) rmSync(l, { recursive: true, force: true });
    renameSync(m.to, m.from);
    const reason = error instanceof Error ? error.message : String(error);
    throw new FixWriteError(m.from, `${reason}; the folder was moved back`, done);
  }
}

/** A write that was refused or failed. `written` lists files already replaced (usually none). */
export class FixWriteError extends Error {
  readonly file: string;
  readonly reason: string;
  readonly written: string[];
  constructor(file: string, reason: string, written: string[]) {
    super(`${file}: ${reason}`);
    this.file = file;
    this.reason = reason;
    this.written = written;
  }
}

function occupied(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

function current(file: string): string | null {
  try {
    if (!lstatSync(file).isFile()) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export type { Fix as FixType };
