import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    if (current(c.file) !== c.before) {
      throw new Error(`${c.file} changed since the plan was made; run fix again`);
    }
  }
  for (const c of changes) {
    if (c.after === null) {
      rmSync(c.file, { force: true });
    } else {
      mkdirSync(path.dirname(c.file), { recursive: true });
      writeFileSync(c.file, c.after, { flag: c.before === null ? "wx" : "w" });
    }
  }
  return changes.map((c) => c.file);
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
