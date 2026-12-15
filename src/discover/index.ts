import {
  type Dirent,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";
import ignore from "ignore";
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
  /** The user's real home directory, even with `--no-home`, so `fix` can stay out of it. */
  realHome: string | null;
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
  /**
   * Files under `absDir` (recursive or not), sorted. With home left out, files in it are absent,
   * unless `throughLink`: a symlink in the project that points there is read by agents anyway.
   */
  filesIn(absDir: string, recursive: boolean, throughLink?: boolean): string[];
  /** Directories strictly below `absDir` within the root, sorted. */
  dirsBelow(absDir: string): string[];
  /** File contents (UTF-8), cached; null if unreadable. */
  read(abs: string): string | null;
  /** File contents as bytes, for exact comparison; null if unreadable. Not cached. */
  bytes(abs: string): Buffer | null;
  /** File size in bytes, or 0. */
  size(abs: string): number;
  /** The real path of a file (symlinks resolved), or the path itself if it can't be resolved. */
  realpath(abs: string): string;
  /** Symlinks to directories directly inside `absDir` (absolute paths, sorted). Not followed. */
  dirLinks(absDir: string): string[];
  /** The directory a symlinked directory points at (absolute), or null. */
  linkTarget(absLink: string): string | null;
}

/**
 * A folder moved by `fix`, with symlinks left pointing at its new place. `withEdits` simulates
 * it; `applyFixes` performs it.
 */
export interface Relocation {
  /** Absolute folder before the move. */
  from: string;
  /** Absolute folder after the move. */
  to: string;
  /** Absolute paths of the symlinks to `to` created afterwards (`from` among them, usually). */
  links: string[];
}

type Base = Pick<Project, "cwd" | "home" | "realHome" | "gitRoot" | "root" | "ceiling">;

export function discover(opts: DiscoverOptions): Project {
  const cwd = path.resolve(opts.cwd);
  const home = opts.home === null ? null : path.resolve(opts.home);
  const realHome = home ?? (opts.hiddenHome ? path.resolve(opts.hiddenHome) : null);
  const ceiling = opts.ceiling ? path.resolve(opts.ceiling) : null;
  const hidden = home === null && opts.hiddenHome ? path.resolve(opts.hiddenHome) : null;
  const gitRoot = findGitRoot(cwd, ceiling);
  const root = gitRoot ?? cwd;
  const cache = new Map<string, string | null>();
  const read = (abs: string) => {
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
  };
  const size = (abs: string) => {
    try {
      return statSync(abs).size;
    } catch {
      return 0;
    }
  };
  const bytes = (abs: string) => {
    try {
      return readFileSync(abs);
    } catch {
      return null;
    }
  };
  return makeProject(
    { cwd, home, realHome, gitRoot, root, ceiling },
    walk(root),
    hidden,
    read,
    size,
    bytes,
  );
}

function makeProject(
  base: Base,
  tree: WalkResult,
  hidden: string | null,
  read: (abs: string) => string | null,
  size: (abs: string) => number,
  bytes: (abs: string) => Buffer | null,
): Project {
  const { root } = base;
  const fileSet = new Set(tree.files);
  const rel = (abs: string) => toPosix(path.relative(root, abs));
  return {
    cwd: base.cwd,
    home: base.home,
    realHome: base.realHome,
    gitRoot: base.gitRoot,
    root,
    ceiling: base.ceiling,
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
    filesIn(absDir, recursive, throughLink = false) {
      if (isInside(absDir, root)) {
        const prefix = absDir === root ? "" : `${rel(absDir)}/`;
        return tree.files
          .filter(
            (f) => f.startsWith(prefix) && (recursive || !f.slice(prefix.length).includes("/")),
          )
          .map((f) => path.join(root, f));
      }
      if (hidden !== null && isInside(absDir, hidden) && !throughLink) return [];
      return listOutside(absDir, recursive);
    },
    dirsBelow(absDir) {
      if (!isInside(absDir, root)) return [];
      const prefix = absDir === root ? "" : `${rel(absDir)}/`;
      return tree.dirs
        .filter((d) => d.startsWith(prefix) && d !== rel(absDir))
        .map((d) => path.join(root, d));
    },
    read,
    size,
    bytes,
    realpath(abs) {
      try {
        return realpathSync(abs);
      } catch {
        return abs;
      }
    },
    dirLinks(absDir) {
      if (isInside(absDir, root)) {
        const prefix = absDir === root ? "" : `${rel(absDir)}/`;
        return tree.links
          .filter((l) => l.startsWith(prefix) && !l.slice(prefix.length).includes("/"))
          .map((l) => path.join(root, l));
      }
      if (hidden !== null && isInside(absDir, hidden)) return [];
      return listLinksOutside(absDir);
    },
    linkTarget(absLink) {
      try {
        if (!lstatSync(absLink).isSymbolicLink() || !statSync(absLink).isDirectory()) return null;
        return realpathSync(absLink);
      } catch {
        return null;
      }
    },
  };
}

function listLinksOutside(absDir: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isSymbolicLink())
    .map((e) => path.join(absDir, e.name))
    .filter((abs) => {
      try {
        return statSync(abs).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
}

/**
 * The project as it would look with `edits` applied (absolute path → new content, or null to
 * delete). `fix` re-simulates this to check a plan before showing it. Edits outside the root are
 * ignored.
 */
export function withEdits(
  project: Project,
  edits: Map<string, string | null>,
  relocations: Relocation[] = [],
): Project {
  const root = project.root;
  const rel = (abs: string) => toPosix(path.relative(root, abs));
  const files = new Set(project.tree.files);
  const dirs = new Set(project.tree.dirs);
  const links = new Set(project.tree.links);
  // A moved folder: its files leave `from` and appear under `to`; new links point at `to`.
  const moved = relocations.filter((r) => isInside(r.from, root) && isInside(r.to, root));
  for (const r of moved) {
    for (const f of [...files]) {
      const abs = path.join(root, f);
      if (!isInside(abs, r.from)) continue;
      files.delete(f);
      files.add(rel(path.join(r.to, path.relative(r.from, abs))));
    }
    for (const d of [...dirs]) {
      const abs = path.join(root, d);
      if (isInside(abs, r.from)) dirs.delete(d);
    }
    for (let d = r.to; d !== root && isInside(d, root); d = path.dirname(d)) dirs.add(rel(d));
    for (const l of r.links) if (isInside(l, root)) links.add(rel(l));
  }
  /** Where a path's content is on disk today: undoes the planned moves and links. */
  const original = (abs: string): string => {
    for (const r of moved) {
      for (const l of r.links)
        if (isInside(abs, l)) return original(path.join(r.to, path.relative(l, abs)));
      if (isInside(abs, r.to)) return path.join(r.from, path.relative(r.to, abs));
    }
    return abs;
  };
  /** Where a path will really be after the plan: follows the planned links. */
  const planned = (abs: string): string | null => {
    for (const r of moved) {
      for (const l of r.links) if (isInside(abs, l)) return path.join(r.to, path.relative(l, abs));
      if (isInside(abs, r.to)) return abs;
    }
    return null;
  };
  for (const [abs, content] of edits) {
    if (!isInside(abs, root) || abs === root) continue;
    if (content === null) {
      files.delete(rel(abs));
      continue;
    }
    files.add(rel(abs));
    for (let d = path.dirname(abs); d !== root && isInside(d, root); d = path.dirname(d)) {
      dirs.add(rel(d));
    }
  }
  const ignored = new Set(project.tree.ignored);
  for (const [abs, content] of edits) {
    if (
      content !== null &&
      isInside(abs, root) &&
      !project.exists(abs) &&
      ignoredByGitignore(root, abs)
    ) {
      ignored.add(rel(abs));
    }
  }
  const tree: WalkResult = {
    files: [...files].sort(),
    dirs: [...dirs].sort(),
    links: [...links].sort(),
    ignored,
    truncated: project.tree.truncated,
  };
  const read = (abs: string) =>
    edits.has(abs) ? (edits.get(abs) ?? null) : project.read(original(abs));
  const size = (abs: string) =>
    edits.has(abs) ? Buffer.byteLength(edits.get(abs) ?? "", "utf8") : project.size(original(abs));
  const bytes = (abs: string) => {
    if (!edits.has(abs)) return project.bytes(original(abs));
    const content = edits.get(abs);
    return content === null || content === undefined ? null : Buffer.from(content, "utf8");
  };
  const hidden = project.home === null ? project.realHome : null;
  const view = makeProject(project, tree, hidden, read, size, bytes);
  if (moved.length === 0) return view;
  return {
    ...view,
    realpath: (abs) => planned(abs) ?? view.realpath(abs),
    linkTarget: (abs) => {
      for (const r of moved) if (r.links.includes(abs)) return r.to;
      // The old folder is gone; a link elsewhere may still point there.
      const target = view.linkTarget(abs);
      return target !== null && moved.some((r) => isInside(target, r.from)) ? null : target;
    },
  };
}

/** True if a .gitignore between `root` and the file's directory ignores it (new files too). */
export function ignoredByGitignore(root: string, abs: string): boolean {
  if (!isInside(abs, root)) return false;
  for (const dir of chain(root, path.dirname(abs))) {
    let text: string;
    try {
      text = readFileSync(path.join(dir, ".gitignore"), "utf8");
    } catch {
      continue;
    }
    if (
      ignore()
        .add(text)
        .ignores(toPosix(path.relative(dir, abs)))
    )
      return true;
  }
  return false;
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
