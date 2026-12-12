import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isInside, toPosix } from "../core/paths.ts";
import { type WalkResult, walk } from "./walk.ts";

export interface DiscoverOptions {
  /** Absolute launch directory. */
  cwd: string;
  /** Absolute home directory, or null to leave home out. */
  home: string | null;
  /**
   * Highest directory looked at when walking parents (inclusive). Defaults to the filesystem
   * root's child. Tests set it to the fixture root so they stay hermetic.
   */
  ceiling?: string;
  /**
   * With home left out (`home: null`), the real home directory: files inside it but outside the
   * project are treated as absent, so parent walks don't pick them up either.
   */
  hiddenHome?: string;
}

/** Read-only view of the files an agent could see. Paths are absolute. */
export interface Project {
  cwd: string;
  home: string | null;
  /** Nearest ancestor of cwd (inclusive) that contains `.git`, or null. */
  gitRoot: string | null;
  /** gitRoot, or cwd outside git. The tree below it is walked. */
  root: string;
  ceiling: string | null;
  tree: WalkResult;
  /** True if `abs` is a file. Under the root it uses the walk; elsewhere the filesystem. */
  exists(abs: string): boolean;
  /** True if `abs` is under the root and matched by a .gitignore. */
  isIgnored(abs: string): boolean;
  /** Files under `absDir` (recursive or not), sorted. */
  filesIn(absDir: string, recursive: boolean): string[];
  /** Directories strictly below `absDir` within the root, sorted. */
  dirsBelow(absDir: string): string[];
  /** File contents (UTF-8), cached; null if unreadable. */
  read(abs: string): string | null;
  /** File size in bytes, or 0. */
  size(abs: string): number;
}

export function discover(opts: DiscoverOptions): Project {
  const cwd = path.resolve(opts.cwd);
  const home = opts.home === null ? null : path.resolve(opts.home);
  const ceiling = opts.ceiling ? path.resolve(opts.ceiling) : null;
  const hidden = home === null && opts.hiddenHome ? path.resolve(opts.hiddenHome) : null;
  const gitRoot = findGitRoot(cwd, ceiling);
  const root = gitRoot ?? cwd;
  const tree = walk(root);
  const fileSet = new Set(tree.files);
  const cache = new Map<string, string | null>();
  const rel = (abs: string) => toPosix(path.relative(root, abs));

  const project: Project = {
    cwd,
    home,
    gitRoot,
    root,
    ceiling,
    tree,
    exists(abs) {
      if (isInside(abs, root)) return fileSet.has(rel(abs));
      if (hidden !== null && isInside(abs, hidden)) return false;
      try {
        return statSync(abs).isFile();
      } catch {
        return false;
      }
    },
    isIgnored(abs) {
      return isInside(abs, root) && tree.ignored.has(rel(abs));
    },
    filesIn(absDir, recursive) {
      if (isInside(absDir, root)) {
        const prefix = absDir === root ? "" : `${rel(absDir)}/`;
        return tree.files
          .filter(
            (f) => f.startsWith(prefix) && (recursive || !f.slice(prefix.length).includes("/")),
          )
          .map((f) => path.join(root, f));
      }
      if (hidden !== null && isInside(absDir, hidden)) return [];
      return listOutside(absDir, recursive);
    },
    dirsBelow(absDir) {
      if (!isInside(absDir, root)) return [];
      const prefix = absDir === root ? "" : `${rel(absDir)}/`;
      return tree.dirs
        .filter((d) => d.startsWith(prefix) && d !== rel(absDir))
        .map((d) => path.join(root, d));
    },
    read(abs) {
      if (!cache.has(abs)) {
        let text: string | null = null;
        try {
          text = readFileSync(abs, "utf8");
        } catch {
          text = null;
        }
        cache.set(abs, text);
      }
      return cache.get(abs) ?? null;
    },
    size(abs) {
      try {
        return statSync(abs).size;
      } catch {
        return 0;
      }
    },
  };
  return project;
}

function findGitRoot(cwd: string, ceiling: string | null): string | null {
  let dir = cwd;
  for (;;) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    if (ceiling && dir === ceiling) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function listOutside(absDir: string, recursive: boolean): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isFile()) out.push(abs);
      else if (recursive && e.isDirectory() && e.name !== "node_modules" && e.name !== ".git")
        visit(abs);
    }
  };
  visit(absDir);
  return out.sort();
}

/** Directories from `top` down to `bottom` (both inclusive). `top` must contain `bottom`. */
export function chain(top: string, bottom: string): string[] {
  const out: string[] = [];
  let dir = bottom;
  for (;;) {
    out.push(dir);
    if (dir === top) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return out.reverse();
}
