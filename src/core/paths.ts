import path from "node:path";

/** Converts a native path to POSIX separators. */
export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

export interface DisplayRoots {
  /** Directory the agent is launched in. */
  cwd: string;
  /** User home directory, or null when home is excluded. */
  home: string | null;
}

/**
 * Formats an absolute path for output: `./x` under cwd, `~/x` under home, otherwise relative to
 * cwd (`../x`). Never returns an absolute home path.
 */
export function displayPath(abs: string, roots: DisplayRoots): string {
  const rel = path.relative(roots.cwd, abs);
  if (rel === "") return ".";
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) return `./${toPosix(rel)}`;
  if (roots.home !== null) {
    const relHome = path.relative(roots.home, abs);
    if (relHome === "") return "~";
    if (!relHome.startsWith("..") && !path.isAbsolute(relHome)) return `~/${toPosix(relHome)}`;
  }
  return toPosix(rel);
}

/** True if `child` is `parent` or inside it. */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Stable comparison for POSIX display paths (code-unit order, locale-independent). */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
