import path from "node:path";
import picomatch from "picomatch";
import { isInside, toPosix } from "../core/paths.ts";
import { ref } from "../core/refs.ts";
import { estimateTokens } from "../core/tokens.ts";
import type {
  AgentResult,
  ConditionalFile,
  ConfigItem,
  Finding,
  LoadedFile,
  SkippedFile,
} from "../core/types.ts";
import { chain, ignoredByGitignore, type Project } from "../discover/index.ts";
import { parseFrontmatter } from "../parse/frontmatter.ts";
import { findImports } from "../parse/imports.ts";
import { collectItems } from "./items.ts";
import type {
  Base,
  FilesRule,
  ImportsRule,
  LimitRule,
  Rule,
  RulesDirRule,
  SkillsRule,
  Spec,
  SubdirsRule,
} from "./spec.ts";

export interface Simulation extends AgentResult {
  findings: Finding[];
}

interface State {
  spec: Spec;
  project: Project;
  start: LoadedFile[];
  conditional: ConditionalFile[];
  skipped: SkippedFile[];
  findings: Finding[];
  /** Files already placed in start or conditional. */
  placed: Set<string>;
}

/** Applies one agent's spec to a project. Reads files only through `project`. */
export function simulate(spec: Spec, project: Project, opts: { items?: boolean } = {}): Simulation {
  const st: State = {
    spec,
    project,
    start: [],
    conditional: [],
    skipped: [],
    findings: [],
    placed: new Set(),
  };

  for (const rule of spec.rules) {
    if (rule.behaviour === "import-syntax" || rule.behaviour === "size-limit") continue;
    const blocker = st.start.find((f) => rule.unless?.includes(f.rule));
    if (blocker) {
      const shown = ref(blocker.file);
      for (const file of candidates(rule, st)) skip(st, file, `not loaded: ${shown} is present`);
      continue;
    }
    apply(rule, st);
  }
  for (const rule of spec.rules) if (rule.behaviour === "import-syntax") expandImports(rule, st);
  for (const rule of spec.rules) if (rule.behaviour === "size-limit") applyLimits(rule, st);

  return {
    id: spec.id,
    name: spec.name,
    vendor: spec.vendor,
    start: st.start,
    conditional: st.conditional,
    skipped: finalSkipped(st),
    tokens: st.start.reduce((n, f) => n + f.tokens, 0),
    findings: st.findings,
    items: opts.items ? itemsWithFindings(spec, project, st) : [],
  };
}

/**
 * Subagents, MCP servers and hooks, only when asked for (they are compared only for chosen
 * agents, and config files such as ~/.claude.json can be large). A config file that doesn't
 * parse is reported, so a server missing because of it isn't a mystery.
 */
function itemsWithFindings(spec: Spec, project: Project, st: State): ConfigItem[] {
  const { items, unreadable } = collectItems(spec, project);
  for (const file of unreadable) {
    st.findings.push(
      finding(
        st,
        "unreadable-config",
        "info",
        file,
        "could not parse this file, so its MCP servers and hooks are left out",
      ),
    );
  }
  return items;
}

function apply(rule: Rule, st: State): void {
  switch (rule.behaviour) {
    case "files":
      for (const dir of baseDirs(rule.base, st.project)) {
        pickInDir(st, rule, rule.dir ? path.join(dir, rule.dir) : dir, rule.trigger ?? null);
      }
      return;
    case "on-demand-subdir":
      for (const dir of st.project.dirsBelow(st.project.cwd))
        pickInDir(st, rule, dir, rule.trigger);
      return;
    case "rules-dir":
      rulesDir(rule, st);
      return;
    case "skills":
      skills(rule, st);
      return;
    default:
      return;
  }
}

/** Directories a base expands to, top-down. */
export function baseDirs(base: Base, project: Project): string[] {
  switch (base) {
    case "home":
      return project.home === null ? [] : [project.home];
    case "project-root":
      return [project.root];
    case "launch":
      return [project.cwd];
    case "root-to-launch":
      return project.gitRoot ? chain(project.gitRoot, project.cwd) : [project.cwd];
    case "filesystem-to-launch":
      return chain(project.ceiling ?? topBelowFsRoot(project.cwd), project.cwd);
  }
}

function topBelowFsRoot(dir: string): string {
  let d = dir;
  for (;;) {
    const parent = path.dirname(d);
    if (path.dirname(parent) === parent || parent === d) return d;
    d = parent;
  }
}

/** Files a blocked rule would have loaded, so the report can say why they don't. */
function candidates(rule: Rule, st: State): string[] {
  if (rule.behaviour !== "files") return [];
  const out: string[] = [];
  for (const base of baseDirs(rule.base, st.project)) {
    const dir = rule.dir ? path.join(base, rule.dir) : base;
    for (const name of rule.names) {
      const file = path.join(dir, name);
      if (st.project.exists(file)) out.push(file);
    }
  }
  return out;
}

function pickInDir(
  st: State,
  rule: FilesRule | SubdirsRule,
  dir: string,
  trigger: string | null,
): void {
  const { project } = st;
  let found = rule.names.map((n) => path.join(dir, n)).filter((f) => project.exists(f));
  if (found.length === 0) return;

  if ("respectGitignore" in rule && rule.respectGitignore) {
    for (const f of found.filter((f) => project.isIgnored(f)))
      skip(st, f, "not loaded: matched by .gitignore");
    found = found.filter((f) => !project.isIgnored(f));
  }
  const sibling = rule.skipIfSiblings?.find((n) => project.exists(path.join(dir, n)));
  if (sibling) {
    for (const f of found) skip(st, f, `not loaded: ${sibling} is in the same directory`);
    return;
  }

  let chosen = found;
  if (rule.pick === "first") {
    const firstNonEmpty = "firstNonEmpty" in rule && rule.firstNonEmpty;
    const winner = firstNonEmpty
      ? (found.find((f) => !isBlank(project.read(f))) ?? found[0])
      : found[0];
    chosen = winner ? [winner] : [];
    for (const f of found) {
      if (f === winner) continue;
      if (firstNonEmpty && isBlank(project.read(f))) skip(st, f, "empty file, skipped");
      else skip(st, f, `shadowed by ${path.basename(winner ?? "")}`);
    }
  }

  for (const f of chosen) {
    if (isBlank(project.read(f))) {
      skip(st, f, "empty file, contributes nothing");
      if (rule.pick === "first" && found.length > 1) {
        st.findings.push(
          finding(
            st,
            "empty-shadowing",
            "warning",
            f,
            `empty ${path.basename(f)} hides ${found
              .filter((x) => x !== f)
              .map((x) => path.basename(x))
              .join(", ")}`,
          ),
        );
      }
      continue;
    }
    if (trigger === null) addStart(st, f, rule.id);
    else addConditional(st, f, rule.id, trigger);
    if ("deprecated" in rule && rule.deprecated) {
      st.findings.push(finding(st, "deprecated-file", "warning", f, rule.deprecated));
    }
  }
}

function rulesDir(rule: RulesDirRule, st: State): void {
  const { project } = st;
  for (const base of baseDirs(rule.base, project)) {
    const dir = path.join(base, rule.dir);
    for (const file of project.filesIn(dir, rule.recursive)) {
      const name = path.basename(file);
      if (!rule.suffixes.some((s) => name.endsWith(s))) {
        const ign = rule.ignoredSuffixes?.find((s) => name.endsWith(s));
        if (ign)
          skip(
            st,
            file,
            `ignored: ${st.spec.name} reads only ${rule.suffixes.join(", ")} files here`,
          );
        continue;
      }
      if (rule.respectGitignore && project.isIgnored(file)) {
        skip(st, file, "not loaded: matched by .gitignore");
        continue;
      }
      activate(rule, st, file, base);
    }
    if (rule.recursive === false) {
      for (const sub of project.dirsBelow(dir)) {
        for (const file of project.filesIn(sub, false)) {
          if (rule.suffixes.some((s) => file.endsWith(s))) {
            skip(
              st,
              file,
              `not loaded: ${st.spec.name} doesn't search subdirectories of ${rule.dir}`,
            );
          }
        }
      }
    }
  }
}

function activate(rule: RulesDirRule, st: State, file: string, base: string): void {
  const text = st.project.read(file) ?? "";
  const fm = parseFrontmatter(text);
  // Claude Code documents what happens with bad YAML: the rule loads as if it had no `paths`.
  // Cursor and Copilot don't, and Cursor itself writes `globs: **/*.py` unquoted, so for them
  // the block is read leniently as `key: value` lines.
  const strict = rule.activation === "paths-frontmatter";
  const data: Record<string, unknown> = strict ? (fm.data ?? {}) : (fm.data ?? fm.lenient ?? {});
  if (strict && fm.errors.length > 0) {
    const line = fm.errorLine ?? 2;
    st.findings.push(
      finding(
        st,
        "invalid-frontmatter",
        "warning",
        file,
        "frontmatter isn't valid YAML, so Claude Code loads this rule unconditionally (quote values that start with * or @)",
        { line, excerpt: (text.split(/\r?\n/)[line - 1] ?? "").trim().slice(0, 120) },
      ),
    );
  }
  switch (rule.activation) {
    case "always":
      addStart(st, file, rule.id);
      return;
    case "paths-frontmatter": {
      const globs = globList(data.paths);
      if (globs.length === 0) {
        addStart(st, file, rule.id);
        return;
      }
      addConditional(st, file, rule.id, `when working on ${globs.join(", ")}`);
      checkGlobs(st, file, globs, base, "paths");
      return;
    }
    case "apply-to-frontmatter": {
      if (rule.excludeAgent && globList(data.excludeAgent).includes(rule.excludeAgent)) {
        skip(st, file, `not loaded: excludeAgent "${rule.excludeAgent}"`);
        return;
      }
      const globs = globList(data.applyTo);
      if (globs.length === 0) {
        skip(st, file, "not loaded: no applyTo in frontmatter");
        st.findings.push(
          finding(
            st,
            "missing-apply-to",
            "warning",
            file,
            "no applyTo, so this file never applies",
          ),
        );
        return;
      }
      addConditional(st, file, rule.id, `when working on ${globs.join(", ")}`);
      checkGlobs(st, file, globs, st.project.root, "applyTo");
      return;
    }
    case "cursor-mdc": {
      const globs = globList(data.globs);
      const description = typeof data.description === "string" ? data.description.trim() : "";
      if (data.alwaysApply === true) addStart(st, file, rule.id);
      else if (globs.length > 0) {
        addConditional(st, file, rule.id, `when a file matching ${globs.join(", ")} is in context`);
        checkGlobs(st, file, globs, st.project.root, "glob");
      } else if (description)
        addConditional(st, file, rule.id, "when the agent picks it by description");
      else addConditional(st, file, rule.id, "only when @-mentioned");
      return;
    }
  }
}

function skills(rule: SkillsRule, st: State): void {
  const { project } = st;
  for (const base of baseDirs(rule.base, project)) {
    for (const d of rule.dirs) {
      const dir = path.join(base, d);
      const found = project.filesIn(dir, true).filter((file) => {
        if (path.basename(file) !== "SKILL.md") return false;
        if (!rule.recursive && path.dirname(path.dirname(file)) !== dir) return false;
        // Folders between the skills dir and SKILL.md: 1 for <dir>/<name>/SKILL.md.
        if (
          rule.maxDepth !== undefined &&
          path.relative(dir, file).split(path.sep).length - 1 > rule.maxDepth
        )
          return false;
        // Hidden folders (trash, staging, caches) are not skills.
        return !path
          .relative(dir, file)
          .split(path.sep)
          .some((part) => part.startsWith("."));
      });
      // A skill folder that is a symlink to a directory, for agents documented to follow it.
      if (rule.symlinkedFolders) {
        for (const link of project.dirLinks(dir)) {
          if (path.basename(link).startsWith(".")) continue;
          const file = path.join(link, "SKILL.md");
          if (project.linkTarget(link) !== null && project.read(file) !== null) found.push(file);
        }
        const key = (p: string) => p.split(path.sep).join("/");
        found.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
      }
      for (const file of found) {
        const fm = parseFrontmatter(project.read(file) ?? "");
        const name =
          typeof fm.data?.name === "string" ? fm.data.name : path.basename(path.dirname(file));
        const description =
          typeof fm.data?.description === "string" ? fm.data.description.trim() : "";
        if (!description) {
          st.findings.push(
            finding(
              st,
              "skill-no-description",
              "warning",
              file,
              `skill "${name}" has no description, so it can't be picked`,
            ),
          );
        }
        addConditional(st, file, rule.id, `skill "${name}", when its description matches the task`);
        const entry = st.conditional.at(-1);
        if (entry?.file === file) {
          entry.group = dir;
          entry.skill = name;
        }
      }
    }
  }
}

function expandImports(rule: ImportsRule, st: State): void {
  const { project } = st;
  const expand = <T extends LoadedFile>(group: T[]): T[] => {
    const out: T[] = [];
    for (const entry of group) {
      out.push(entry);
      if (!rule.in.includes(entry.rule) || entry.importedFrom) continue;
      const visit = (file: string, depth: number): void => {
        if (rule.exceptNames?.includes(path.basename(file))) return;
        for (const imp of findImports(project.read(file) ?? "", rule.syntax)) {
          const at = { line: imp.line, excerpt: imp.excerpt };
          if (imp.target.startsWith("~/") && !rule.allowHome) {
            st.findings.push(
              finding(
                st,
                "unsupported-import",
                "warning",
                file,
                `import @${imp.target}: ${st.spec.name} doesn't load ~/ paths`,
                at,
              ),
            );
            continue;
          }
          if (path.isAbsolute(imp.target) && !rule.allowAbsolute) {
            st.findings.push(
              finding(
                st,
                "unsupported-import",
                "warning",
                file,
                `import @${imp.target}: ${st.spec.name} doesn't load absolute paths`,
                at,
              ),
            );
            continue;
          }
          const target = resolveImport(imp.target, file, project, rule.relativeTo ?? "file");
          if (target === null) continue;
          if (rule.withinProject && !isInside(target, project.root)) {
            st.findings.push(
              finding(
                st,
                "unsupported-import",
                "warning",
                file,
                `import @${imp.target}: outside the project, ${st.spec.name} won't load it`,
                at,
              ),
            );
            continue;
          }
          if (!project.exists(target)) {
            // `@cypress/react`, `@types/node` or `@cb.tasks_config` are package names and
            // decorators, not file imports. Only a target that looks like a file path (an
            // extension, or ./ ../ ~/ /) is reported when it doesn't resolve.
            if (!looksLikeFile(imp.target)) continue;
            // A gitignored target (CLAUDE.local.md, .ai/local.md) is a deliberate local file:
            // missing in a clone or in CI is normal, so it's a note, not an error.
            const local =
              isInside(target, project.root) && ignoredByGitignore(project.root, target);
            st.findings.push(
              finding(
                st,
                local ? "local-import" : "broken-import",
                local ? "info" : "error",
                file,
                local
                  ? `import @${imp.target}: not in the repository (gitignored, so only on machines that have it)`
                  : `import @${imp.target}: file not found`,
                at,
              ),
            );
            continue;
          }
          if (depth >= rule.maxDepth) {
            st.findings.push(
              finding(
                st,
                "import-too-deep",
                "warning",
                file,
                `import @${imp.target} is ${depth + 1} hops deep; ${st.spec.name} stops at ${rule.maxDepth}`,
                at,
              ),
            );
            continue;
          }
          if (st.placed.has(target)) continue;
          st.placed.add(target);
          out.push({
            ...entry,
            file: target,
            importedFrom: file,
            tokens: estimateTokens(project.read(target) ?? ""),
          });
          visit(target, depth + 1);
        }
      };
      visit(entry.file, 0);
    }
    return out;
  };
  st.start = expand(st.start);
  st.conditional = expand(st.conditional);
}

function resolveImport(
  target: string,
  from: string,
  project: Project,
  relativeTo: "file" | "project-root" | "either",
): string | null {
  if (target.startsWith("~/"))
    return project.home === null ? null : path.join(project.home, target.slice(2));
  if (path.isAbsolute(target)) return target;
  const fromFile = path.resolve(path.dirname(from), target);
  const fromRoot = path.resolve(project.root, target);
  if (relativeTo === "project-root") return fromRoot;
  if (relativeTo === "either") return project.exists(fromFile) ? fromFile : fromRoot;
  return fromFile;
}

function applyLimits(rule: LimitRule, st: State): void {
  const { project } = st;
  if (rule.maxFileBytes !== undefined) {
    const max = rule.maxFileBytes;
    st.start = st.start.filter((f) => {
      if (project.size(f.file) <= max) return true;
      skip(st, f.file, `not loaded: larger than ${bytes(max)}`, true);
      return false;
    });
  }
  if (rule.warnFileChars !== undefined) {
    for (const f of st.start) {
      const chars = (project.read(f.file) ?? "").length;
      if (chars > rule.warnFileChars) {
        st.findings.push(
          finding(
            st,
            "file-too-large",
            "warning",
            f.file,
            `${chars.toLocaleString("en-US")} characters; ${st.spec.name} warns above ${rule.warnFileChars.toLocaleString("en-US")}`,
          ),
        );
      }
    }
  }
  if (rule.maxTotalBytes !== undefined) {
    const limit = rule.maxTotalBytes;
    let remaining = limit;
    st.start = st.start.filter((f) => {
      if (rule.in && !rule.in.includes(f.rule)) return true;
      const size = project.size(f.file);
      if (remaining <= 0) {
        skip(st, f.file, `not loaded: past the ${bytes(limit)} combined limit`, true);
        return false;
      }
      if (size > remaining) {
        f.note = `truncated to ${bytes(remaining)} of ${bytes(size)}`;
        f.tokens = Math.ceil(remaining / 4);
        st.findings.push(
          finding(
            st,
            "truncated",
            "warning",
            f.file,
            `only the first ${bytes(remaining)} load; ${st.spec.name} stops at ${bytes(limit)} combined`,
          ),
        );
        remaining = 0;
        return true;
      }
      remaining -= size;
      return true;
    });
  }
}

function addStart(st: State, file: string, rule: string): void {
  if (st.placed.has(file)) return;
  st.placed.add(file);
  st.start.push({ file, rule, tokens: estimateTokens(st.project.read(file) ?? "") });
}

function addConditional(st: State, file: string, rule: string, trigger: string): void {
  if (st.placed.has(file)) return;
  st.placed.add(file);
  st.conditional.push({ file, rule, trigger, tokens: estimateTokens(st.project.read(file) ?? "") });
}

function skip(st: State, file: string, reason: string, force = false): void {
  st.skipped.push({ file, reason });
  if (force) st.placed.delete(file);
}

function finalSkipped(st: State): SkippedFile[] {
  const out = new Map<string, SkippedFile>();
  for (const s of st.skipped) {
    if (st.placed.has(s.file)) continue;
    if (!out.has(s.file)) out.set(s.file, s);
  }
  return [...out.values()];
}

function finding(
  st: State,
  check: string,
  severity: Finding["severity"],
  file: string,
  message: string,
  at?: { line: number; excerpt: string },
): Finding {
  const f: Finding = { check, severity, agents: [st.spec.id], file, message };
  if (at) {
    f.line = at.line;
    f.excerpt = at.excerpt;
  }
  return f;
}

function checkGlobs(st: State, file: string, globs: string[], base: string, field: string): void {
  const files = st.project.tree.files
    .map((f) => path.join(st.project.root, f))
    .filter((f) => isInside(f, base))
    .map((f) => toPosix(path.relative(base, f)));
  const matches = (glob: string) => {
    try {
      const matcher = picomatch(glob.replace(/^\//, ""), { dot: true });
      return files.some((f) => matcher(f));
    } catch {
      return false;
    }
  };
  if (globs.some(matches)) return;
  const shown = globs.map((g) => `"${g}"`).join(", ");
  st.findings.push(finding(st, "dead-glob", "warning", file, `${field} ${shown} matches no files`));
}

/** Frontmatter glob value: YAML list, or a comma-separated string. */
export function globList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return items
    .filter((v): v is string => typeof v === "string")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Extensions of files people import into instruction files. */
const IMPORT_EXTENSIONS = new Set(
  "md mdc markdown mdx txt rst adoc org json jsonc json5 yaml yml toml ini cfg conf env xml html csv sql sh bash zsh ps1 py rb go rs java kt kts swift c h cc cpp hpp cs php js jsx mjs cjs ts tsx vue svelte css scss lock gradle".split(
    " ",
  ),
);

/**
 * True for an import target written like a file path: `./x`, `../x`, `~/x`, `/x`, a known file
 * extension (`docs/style.md`, `package.json`), or a dotfile (`.cursorrules`). `@app.route`,
 * `@user.name` and `@scope/package` are not.
 */
export function looksLikeFile(target: string): boolean {
  if (/^(\.{1,2}\/|~\/|\/)/.test(target)) return true;
  const last = target.split("/").at(-1) ?? "";
  if (/^\.[A-Za-z0-9_-]+$/.test(last)) return true;
  const ext = /\.([A-Za-z0-9]+)$/.exec(last)?.[1]?.toLowerCase();
  return ext !== undefined && IMPORT_EXTENSIONS.has(ext);
}

function isBlank(text: string | null): boolean {
  return text === null || text.trim() === "";
}

function bytes(n: number): string {
  if (n >= 1024 * 1024 && n % (1024 * 1024) === 0) return `${n / (1024 * 1024)} MiB`;
  return n % 1024 === 0 ? `${n / 1024} KiB` : `${n} bytes`;
}
