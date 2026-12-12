import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { comparePaths, isInside } from "../core/paths.ts";
import { combinedChanges, type Fix, type Plan, throughLink } from "./plan.ts";

export type { Change, Fix, Plan, Reanalyze, Suggestion } from "./plan.ts";
export { combinedChanges, planFixes, writeRootOf } from "./plan.ts";

/**
 * Writes a plan. Before touching anything it checks every target again: inside the write root,
 * not through a symlink, and unchanged on disk since the plan was shown. If any check fails,
 * nothing is written.
 */
export function applyFixes(plan: Plan): string[] {
  const changes = combinedChanges(plan.fixes).sort((a, b) => comparePaths(a.file, b.file));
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
  return done;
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
