import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import { toPosix } from "../core/paths.ts";

/** Directories never walked, whatever .gitignore says. */
const ALWAYS_SKIP = new Set([".git", "node_modules"]);

export interface WalkResult {
  /** Files under the root, POSIX paths relative to it, sorted. Includes gitignored files. */
  files: string[];
  /** Subset of `files` matched by a .gitignore. */
  ignored: Set<string>;
  /** Directories under the root (excluding the root), POSIX relative paths, sorted. */
  dirs: string[];
  /**
   * Symlinks to directories under the root, POSIX relative paths, sorted. They are not followed:
   * only rules that say an agent follows them (skill folders) look inside.
   */
  links: string[];
  /** True if the walk stopped at `maxEntries`. */
  truncated: boolean;
}

interface Scope {
  base: string;
  ig: Ignore;
}

/**
 * Walks `root` depth-first, skipping `.git`, `node_modules` and gitignored directories.
 * Gitignored files are listed (some agents read them, such as CLAUDE.local.md) and flagged.
 * Hidden directories such as `.cursor` and `.github` are walked.
 */
export function walk(root: string, maxEntries = 100_000): WalkResult {
  const files: string[] = [];
  const ignored = new Set<string>();
  const dirs: string[] = [];
  const links: string[] = [];
  let count = 0;
  let truncated = false;

  const visit = (absDir: string, scopes: Scope[]): void => {
    if (truncated) return;
    const local = readGitignore(absDir);
    const here = local ? [...scopes, { base: absDir, ig: local }] : scopes;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (++count > maxEntries) {
        truncated = true;
        return;
      }
      const abs = path.join(absDir, entry.name);
      const isDir = entry.isDirectory();
      if (isDir && ALWAYS_SKIP.has(entry.name)) continue;
      // Symlinked files are listed (agents read them); symlinked directories are not followed.
      if (entry.isSymbolicLink() && isDirTarget(abs)) {
        if (!isIgnored(abs, true, here)) links.push(toPosix(path.relative(root, abs)));
        continue;
      }
      if (!isDir && !entry.isFile() && !(entry.isSymbolicLink() && isFileTarget(abs))) continue;
      const isIgn = isIgnored(abs, isDir, here);
      const rel = toPosix(path.relative(root, abs));
      if (isDir) {
        if (isIgn) continue;
        dirs.push(rel);
        visit(abs, here);
      } else {
        files.push(rel);
        if (isIgn) ignored.add(rel);
      }
    }
  };

  visit(root, []);
  files.sort();
  dirs.sort();
  links.sort();
  return { files, ignored, dirs, links, truncated };
}

function isDirTarget(abs: string): boolean {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

function isFileTarget(abs: string): boolean {
  try {
    return statSync(abs).isFile();
  } catch {
    return false;
  }
}

function readGitignore(dir: string): Ignore | null {
  try {
    return ignore().add(readFileSync(path.join(dir, ".gitignore"), "utf8"));
  } catch {
    return null;
  }
}

function isIgnored(abs: string, isDir: boolean, scopes: Scope[]): boolean {
  for (const { base, ig } of scopes) {
    const rel = toPosix(path.relative(base, abs));
    if (ig.ignores(isDir ? `${rel}/` : rel)) return true;
  }
  return false;
}
