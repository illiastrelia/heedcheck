import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Analysis } from "../check/index.ts";
import { comparePaths, isInside, toPosix } from "../core/paths.ts";
import { refsIn, resolveRefs } from "../core/refs.ts";
import type { Finding } from "../core/types.ts";
import { findImports } from "../parse/imports.ts";

/** One file edit. `before`/`after` null mean the file doesn't exist before / is deleted after. */
export interface Change {
  file: string;
  before: string | null;
  after: string | null;
}

export interface Fix {
  id: string;
  title: string;
  changes: Change[];
}

/** A problem heedcheck can't repair safely, with advice. */
export interface Suggestion {
  file: string;
  line?: number;
  text: string;
}

export interface Plan {
  fixes: Fix[];
  suggestions: Suggestion[];
}

/** In-memory view of the project with planned edits applied, so fixes can build on each other. */
class Overlay {
  private edits = new Map<string, string | null>();
  private readonly analysis: Analysis;
  constructor(analysis: Analysis) {
    this.analysis = analysis;
  }

  read(file: string): string | null {
    if (this.edits.has(file)) return this.edits.get(file) ?? null;
    const { project } = this.analysis;
    return project.exists(file) ? project.read(file) : null;
  }

  exists(file: string): boolean {
    return this.read(file) !== null;
  }

  /** Records an edit and returns it as a Change against the original disk content. */
  write(file: string, after: string | null): Change {
    const { project } = this.analysis;
    const original = project.exists(file) ? project.read(file) : null;
    this.edits.set(file, after);
    return { file, before: original, after };
  }
}

const isBlank = (t: string | null) => t === null || t.trim() === "";

/** Plans every safe fix for an analysis. Pure: nothing is written. */
export function planFixes(analysis: Analysis): Plan {
  const { project } = analysis;
  const overlay = new Overlay(analysis);
  const fixes: Fix[] = [];
  const suggestions: Suggestion[] = [];
  const root = project.root;
  const at = (name: string) => path.join(root, name);
  const agent = (id: string) => analysis.agents.find((a) => a.id === id);
  const add = (id: string, title: string, changes: Change[]) => {
    const real = changes.filter((c) => c.before !== c.after);
    if (real.length > 0) fixes.push({ id, title, changes: real });
  };

  const claudeMd = at("CLAUDE.md");
  const agentsMd = at("AGENTS.md");
  const noInstr = analysis.findings.find((f) => f.check === "no-instructions");

  // 1. Codex CLI reads only AGENTS.md: move a lone CLAUDE.md into AGENTS.md and import it back.
  if (
    noInstr?.agents.includes("codex") &&
    !isBlank(overlay.read(claudeMd)) &&
    !isImportOnly(overlay.read(claudeMd)) &&
    !overlay.exists(agentsMd) &&
    !overlay.exists(at("AGENTS.override.md"))
  ) {
    const content = overlay.read(claudeMd) ?? "";
    add(
      "adopt-agents-md",
      "Move CLAUDE.md into AGENTS.md so every agent reads it; CLAUDE.md imports it",
      [overlay.write(agentsMd, content), overlay.write(claudeMd, "@AGENTS.md\n")],
    );
  }

  // 2. An exact copy of AGENTS.md in CLAUDE.md or GEMINI.md becomes an import of it.
  for (const f of analysis.findings.filter((x) => x.check === "duplicate-file")) {
    const origAbs = refsIn(f.message)[0] ?? null;
    if (
      origAbs &&
      path.basename(origAbs) === "AGENTS.md" &&
      path.dirname(origAbs) === path.dirname(f.file) &&
      ["CLAUDE.md", "GEMINI.md"].includes(path.basename(f.file))
    ) {
      add("dedupe", `Replace the copy in ${rel(analysis, f.file)} with an import of AGENTS.md`, [
        overlay.write(f.file, "@AGENTS.md\n"),
      ]);
    }
  }

  // 3. Claude Code skips AGENTS.md when a CLAUDE.md exists: import it from that CLAUDE.md.
  const claude = agent("claude-code");
  if (claude) {
    const skipped = claude.skipped
      .filter((s) => path.basename(s.file) === "AGENTS.md" && s.reason.startsWith("not loaded:"))
      .map((s) => s.file)
      .filter((f) => isInside(f, root))
      .sort(comparePaths);
    for (const file of skipped) {
      const dir = path.dirname(file);
      const target = [path.join(dir, "CLAUDE.md"), path.join(dir, ".claude", "CLAUDE.md")].find(
        (f) => overlay.exists(f),
      );
      if (!target || isBlank(overlay.read(file))) continue;
      const text = overlay.read(target) ?? "";
      const spec = toPosix(path.relative(path.dirname(target), file));
      if (imports(text).includes(spec)) continue;
      add(
        "import-agents-md",
        `Import ${spec} from ${rel(analysis, target)} so Claude Code reads it`,
        [overlay.write(target, `@${spec}\n\n${text}`)],
      );
    }
  }

  // 4. Gemini CLI reads only GEMINI.md: create one that imports the shared file.
  if (noInstr?.agents.includes("gemini-cli")) {
    const gemini = at("GEMINI.md");
    const source = [agentsMd, claudeMd].find(
      (f) => !isBlank(overlay.read(f)) && !isImportOnly(overlay.read(f)),
    );
    if (source && isBlank(overlay.read(gemini))) {
      const name = path.basename(source);
      add("gemini-import", `Create GEMINI.md importing ${name} so Gemini CLI reads it`, [
        overlay.write(gemini, `@${name}\n`),
      ]);
    }
  }

  for (const f of analysis.findings) {
    switch (f.check) {
      case "broken-import":
        repairImport(f, analysis, overlay, add, suggestions);
        break;
      case "deprecated-file": {
        if (path.basename(f.file) !== ".cursorrules") break;
        const target = path.join(path.dirname(f.file), ".cursor", "rules", "cursorrules.mdc");
        if (overlay.exists(target) || overlay.read(f.file) === null) break;
        const body = overlay.read(f.file) ?? "";
        add(
          "migrate-cursorrules",
          "Move .cursorrules to .cursor/rules/cursorrules.mdc (alwaysApply)",
          [
            overlay.write(target, `---\nalwaysApply: true\n---\n\n${body}`),
            overlay.write(f.file, null),
          ],
        );
        break;
      }
      case "empty-shadowing":
        if (overlay.exists(f.file) && isBlank(overlay.read(f.file))) {
          add(
            "remove-empty-override",
            `Delete the empty ${rel(analysis, f.file)} that hides AGENTS.md`,
            [overlay.write(f.file, null)],
          );
        }
        break;
      case "dead-glob":
        suggestions.push({
          file: f.file,
          text: `${plainMessage(f, analysis)}. ${globHint(f, analysis)}`,
        });
        break;
      case "missing-apply-to":
        suggestions.push({
          file: f.file,
          text: 'add `applyTo: "**"` (or narrower globs) to its frontmatter',
        });
        break;
      case "import-too-deep":
        suggestions.push({
          file: f.file,
          ...(f.line !== undefined ? { line: f.line } : {}),
          text: `${plainMessage(f, analysis)}; import it from a file nearer the top`,
        });
        break;
      default:
        break;
    }
  }

  for (const fix of fixes) {
    for (const c of fix.changes) {
      if (!isInside(c.file, root))
        throw new Error(`refusing to plan a change outside the project: ${c.file}`);
    }
  }
  return { fixes, suggestions };
}

function repairImport(
  f: Finding,
  analysis: Analysis,
  overlay: Overlay,
  add: (id: string, title: string, changes: Change[]) => void,
  suggestions: Suggestion[],
): void {
  const target = /^import @(\S+): file not found$/.exec(f.message)?.[1];
  if (!target || f.line === undefined || !isInside(f.file, analysis.project.root)) return;
  const base = path.posix.basename(target);
  const candidates = analysis.project.tree.files
    .filter((r) => path.posix.basename(r) === base)
    .map((r) => path.join(analysis.project.root, r));
  const only = candidates.length === 1 ? candidates[0] : undefined;
  if (!only) {
    const list = candidates.map((c) => rel(analysis, c)).join(", ");
    suggestions.push({
      file: f.file,
      line: f.line,
      text:
        candidates.length === 0
          ? `${f.message}; create it or remove the import`
          : `${f.message}; did you mean ${list}?`,
    });
    return;
  }
  const text = overlay.read(f.file);
  if (text === null) return;
  const fixed = toPosix(path.relative(path.dirname(f.file), only));
  const lines = text.split("\n");
  const line = lines[f.line - 1];
  if (line === undefined || !line.includes(`@${target}`)) return;
  lines[f.line - 1] = line.replace(`@${target}`, `@${fixed}`);
  add("repair-import", `Point @${target} in ${rel(analysis, f.file)} at ${fixed}`, [
    overlay.write(f.file, lines.join("\n")),
  ]);
}

function imports(text: string): string[] {
  return findImports(text, "at-path").map((i) => i.target);
}

/** True for a file that only imports others (`@AGENTS.md`), with no content of its own. */
function isImportOnly(text: string | null): boolean {
  if (text === null) return false;
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((l) => /^@\S+$/.test(l));
}

function globHint(f: Finding, analysis: Analysis): string {
  const glob = /"([^"]+)"/.exec(f.message)?.[1] ?? "";
  const parts = (glob.split(/[*?{[]/)[0] ?? "").split("/").filter(Boolean);
  const dirs = new Set(analysis.project.tree.dirs);
  // Deepest existing directory on the glob's static path.
  let base = "";
  for (const p of parts) {
    const next = base ? `${base}/${p}` : p;
    if (!dirs.has(next)) break;
    base = next;
  }
  const children = analysis.project.tree.dirs
    .filter((d) =>
      base === ""
        ? !d.includes("/")
        : d.startsWith(`${base}/`) && !d.slice(base.length + 1).includes("/"),
    )
    .filter((d) => !d.split("/").some((p) => p.startsWith(".")))
    .slice(0, 5);
  if (children.length > 0)
    return `Existing directories: ${children.map((d) => `${d}/`).join(", ")}`;
  return base ? `Closest existing directory: ${base}/` : "Check the path.";
}

/** A finding's message with path references as root-relative paths. */
function plainMessage(f: Finding, analysis: Analysis): string {
  return resolveRefs(f.message, (abs) => rel(analysis, abs));
}

function rel(analysis: Analysis, file: string): string {
  const r = toPosix(path.relative(analysis.project.root, file));
  return r.startsWith("..") ? r : `./${r}`;
}

/** Writes a plan's changes. Only ever touches files inside the project root. */
export function applyFixes(analysis: Analysis, fixes: Fix[]): string[] {
  // Later changes to the same file win; they were planned on top of earlier ones.
  const final = new Map<string, string | null>();
  for (const fix of fixes) for (const c of fix.changes) final.set(c.file, c.after);
  const written: string[] = [];
  for (const [file, after] of [...final.entries()].sort((a, b) => comparePaths(a[0], b[0]))) {
    if (!isInside(file, analysis.project.root)) {
      throw new Error(`refusing to write outside the project: ${file}`);
    }
    if (after === null) {
      rmSync(file, { force: true });
    } else {
      mkdirSync(path.dirname(file), { recursive: true });
      if (safeRead(file) !== after) writeFileSync(file, after);
    }
    written.push(file);
  }
  return written;
}

/** The combined before/after per file across fixes, for one diff per file. */
export function combinedChanges(fixes: Fix[]): Change[] {
  const byFile = new Map<string, Change>();
  for (const fix of fixes) {
    for (const c of fix.changes) {
      const prev = byFile.get(c.file);
      byFile.set(c.file, { file: c.file, before: prev ? prev.before : c.before, after: c.after });
    }
  }
  return [...byFile.values()].sort((a, b) => comparePaths(a.file, b.file));
}

function safeRead(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
