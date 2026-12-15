import { lstatSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { KIND_WORDS, shortName } from "../check/gaps.ts";
import type { AgentReport, Analysis } from "../check/index.ts";
import type { SkillCopy } from "../check/skills.ts";
import { comparePaths, isInside, toPosix } from "../core/paths.ts";
import { refsIn, resolveRefs } from "../core/refs.ts";
import type { Finding } from "../core/types.ts";
import { ignoredByGitignore, type Project, type Relocation, withEdits } from "../discover/index.ts";
import { findImports } from "../parse/imports.ts";

/** One file edit. `before`/`after` null mean the file doesn't exist before / is deleted after. */
export interface Change {
  file: string;
  before: string | null;
  after: string | null;
}

/** A folder `fix` moves, leaving symlinks to its new place. */
export interface Move extends Relocation {
  /** The folder's files, POSIX paths relative to it, sorted. */
  files: string[];
}

export interface Fix {
  id: string;
  title: string;
  changes: Change[];
  /** Folders moved by this fix (applied after the file changes). */
  moves?: Move[];
}

/** A problem heedcheck can't (or won't) repair safely, with advice. */
export interface Suggestion {
  file: string;
  line?: number;
  text: string;
}

export interface Plan {
  fixes: Fix[];
  suggestions: Suggestion[];
  /** Directory inside which changes are allowed. */
  writeRoot: string;
}

/** Re-runs the analysis on a project view; lets the planner check each fix before keeping it. */
export type Reanalyze = (project: Project) => Analysis;

/** Checks that only report contradictions in the user's own text; a fix may surface them. */
const CONTENT_CHECKS = new Set(["conflict", "divergence", "duplicate-file"]);

const isBlank = (t: string | null) => t === null || t.trim() === "";

function eolOf(text: string | null): string {
  return text?.includes("\r\n") ? "\r\n" : "\n";
}

/**
 * Where `fix` may write: the project root, or only the launch directory when the root contains
 * the user's home directory (home itself is a git repository).
 */
export function writeRootOf(project: Project): string {
  const home = project.realHome;
  return home !== null && isInside(home, project.root) ? project.cwd : project.root;
}

/** True if `file` (or any directory between it and `root`) is a symlink, or escapes `root`. */
export function throughLink(file: string, root: string): boolean {
  for (let p = file; isInside(p, root) && p !== root; p = path.dirname(p)) {
    try {
      if (lstatSync(p).isSymbolicLink()) return true;
    } catch {
      // Doesn't exist yet: fine.
    }
  }
  try {
    let dir = path.dirname(file);
    while (!exists(dir)) dir = path.dirname(dir);
    return !isInside(realpathSync(dir), realpathSync(root));
  } catch {
    return true;
  }
}

function exists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

class Overlay {
  edits = new Map<string, string | null>();
  private readonly project: Project;
  constructor(project: Project) {
    this.project = project;
  }
  read(file: string): string | null {
    if (this.edits.has(file)) return this.edits.get(file) ?? null;
    return this.project.exists(file) ? this.project.read(file) : null;
  }
  exists(file: string): boolean {
    return this.read(file) !== null;
  }
  original(file: string): string | null {
    return this.project.exists(file) ? this.project.read(file) : null;
  }
}

interface Candidate {
  id: string;
  title: string;
  edits: [string, string | null][];
  moves?: Move[];
  /** For share-skill: the skill's name, whose other gaps may change without getting worse. */
  skill?: string;
}

/** Plans every safe fix. Pure apart from lstat/realpath checks; nothing is written. */
export function planFixes(analysis: Analysis, reanalyze?: Reanalyze): Plan {
  const { project } = analysis;
  const root = project.root;
  const writeRoot = writeRootOf(project);
  const overlay = new Overlay(project);
  const fixes: Fix[] = [];
  /** Suggestions from the current pass (only the last pass's are kept). */
  let suggestions: Suggestion[] = [];
  /** Fixes that were considered and skipped, with the reason (kept across passes). */
  const skipNotes: Suggestion[] = [];
  const at = (name: string) => path.join(writeRoot, name);
  const show = (abs: string) => rel(project, abs);
  let current = analysis;
  /** Folder moves accepted so far, simulated together with the file edits. */
  const moves: Move[] = [];

  /** Checks a candidate and keeps it if it's safe and doesn't make anything worse. */
  const offer = (c: Candidate | null) => {
    if (!c) return;
    const edits = c.edits.filter(([file, after]) => overlay.read(file) !== after);
    const newMoves = c.moves ?? [];
    if (edits.length === 0 && newMoves.length === 0) return;
    for (const m of newMoves) {
      const why = moveProblem(m, project, writeRoot, moves);
      if (why) {
        skipNotes.push({ file: m.from, text: `skipped "${c.title}": ${why}` });
        return;
      }
    }
    for (const [file, after] of edits) {
      if (project.realHome && isInside(project.realHome, writeRoot)) {
        skipNotes.push({
          file,
          text: `skipped "${c.title}": heedcheck doesn't edit your home directory`,
        });
        return;
      }
      if (after !== null && overlay.original(file) === null && ignoredByGitignore(root, file)) {
        skipNotes.push({
          file,
          text: `skipped "${c.title}": ${show(file)} would be ignored by .gitignore`,
        });
        return;
      }
      if (
        !isInside(file, writeRoot) ||
        (project.realHome && isInside(file, project.realHome) && !isInside(file, project.cwd))
      ) {
        skipNotes.push({
          file,
          text: `skipped "${c.title}": ${show(file)} is outside the project`,
        });
        return;
      }
      if (throughLink(file, writeRoot)) {
        skipNotes.push({
          file,
          text: `skipped "${c.title}": ${show(file)} is a symlink (or inside one); edit its target yourself`,
        });
        return;
      }
    }
    if (reanalyze) {
      const next = new Map(overlay.edits);
      for (const [file, after] of edits) next.set(file, after);
      const after = reanalyze(withEdits(project, next, [...moves, ...newMoves]));
      const worse = regression(current, after, next, project, c.id, c.skill);
      if (worse) {
        skipNotes.push({
          file: edits[0]?.[0] ?? newMoves[0]?.from ?? root,
          text: `skipped "${c.title}": it would ${worse}`,
        });
        return;
      }
      current = after;
    }
    const changes: Change[] = edits.map(([file, after]) => ({
      file,
      before: overlay.original(file),
      after,
    }));
    for (const [file, after] of edits) overlay.edits.set(file, after);
    moves.push(...newMoves);
    fixes.push({
      id: c.id,
      title: c.title,
      changes,
      ...(newMoves.length ? { moves: newMoves } : {}),
    });
  };

  // Providers run until a pass accepts nothing new (a fixpoint), each pass on the analysis of
  // the project with the fixes accepted so far, so running fix twice never finds more to do.
  const runProviders = (a: Analysis) => {
    // 1. Line-based repairs first, before any fix moves or prepends lines.
    for (const f of a.findings.filter((x) => x.check === "broken-import")) {
      offer(repairImport(f, a, overlay, suggestions));
    }

    // 2. An exact copy of AGENTS.md in CLAUDE.md or GEMINI.md becomes an import of it.
    for (const f of a.findings.filter((x) => x.check === "duplicate-file")) {
      const origAbs = refsIn(f.message)[0];
      if (
        origAbs &&
        path.basename(origAbs) === "AGENTS.md" &&
        path.dirname(origAbs) === path.dirname(f.file) &&
        ["CLAUDE.md", "GEMINI.md"].includes(path.basename(f.file))
      ) {
        offer({
          id: "dedupe",
          title: `Replace the copy in ${show(f.file)} with an import of AGENTS.md`,
          edits: [[f.file, `@AGENTS.md${eolOf(overlay.read(f.file))}`]],
        });
      }
    }

    const claudeMd = at("CLAUDE.md");
    const agentsMd = at("AGENTS.md");
    const noInstr = a.findings.find((f) => f.check === "no-instructions");

    // 3. Codex CLI reads only AGENTS.md: move a lone CLAUDE.md into AGENTS.md and import it back.
    const claudeText = overlay.read(claudeMd);
    if (
      noInstr?.agents.includes("codex") &&
      !isBlank(claudeText) &&
      !isImportOnly(claudeText) &&
      !project.isIgnored(claudeMd) &&
      !overlay.exists(agentsMd) &&
      !overlay.exists(at("AGENTS.override.md"))
    ) {
      // Claude-only local imports (@CLAUDE.local.md) stay in CLAUDE.md, so other agents don't
      // start importing a Claude-specific personal file.
      const eol = eolOf(claudeText);
      const lines = (claudeText ?? "").split(/\r?\n/);
      const claudeOnly = lines.filter((l) => /^\s*@\S*CLAUDE\.local\.md\s*$/.test(l));
      const shared = lines.filter((l) => !claudeOnly.includes(l)).join(eol);
      offer({
        id: "adopt-agents-md",
        title: "Move CLAUDE.md into AGENTS.md so every agent reads it; CLAUDE.md imports it",
        edits: [
          [agentsMd, shared],
          [claudeMd, ["@AGENTS.md", ...claudeOnly.map((l) => l.trim())].join(eol) + eol],
        ],
      });
    }

    // 4. Claude Code skips AGENTS.md when a CLAUDE.md exists: import it from that CLAUDE.md.
    const claude = a.agents.find((a) => a.id === "claude-code");
    for (const file of (claude?.skipped ?? [])
      .filter((s) => path.basename(s.file) === "AGENTS.md" && s.reason.startsWith("not loaded:"))
      .map((s) => s.file)
      .filter((f) => isInside(f, writeRoot))
      .sort(comparePaths)) {
      const dir = path.dirname(file);
      const target = [path.join(dir, "CLAUDE.md"), path.join(dir, ".claude", "CLAUDE.md")].find(
        (f) => overlay.exists(f),
      );
      const agentsText = overlay.read(file);
      if (!target || isBlank(agentsText)) continue;
      // AGENTS.md that imports the CLAUDE.md would make a cycle.
      if (importTargets(agentsText ?? "", file).includes(target)) continue;
      const text = overlay.read(target) ?? "";
      if (importTargets(text, target).includes(file)) continue;
      const spec = toPosix(path.relative(path.dirname(target), file));
      const eol = eolOf(text);
      offer({
        id: "import-agents-md",
        title: `Import ${spec} from ${show(target)} so Claude Code reads it`,
        edits: [[target, `@${spec}${eol}${eol}${text}`]],
      });
    }

    // 5. Gemini CLI reads only GEMINI.md: create one that imports the shared file.
    if (noInstr?.agents.includes("gemini-cli")) {
      const gemini = at("GEMINI.md");
      const source = [agentsMd, claudeMd].find(
        (f) => !isBlank(overlay.read(f)) && !isImportOnly(overlay.read(f)) && !project.isIgnored(f),
      );
      if (source && isBlank(overlay.read(gemini))) {
        const name = path.basename(source);
        offer({
          id: "gemini-import",
          title: `Create GEMINI.md importing ${name} so Gemini CLI reads it`,
          edits: [[gemini, `@${name}${eolOf(overlay.read(source))}`]],
        });
      }
    }

    // 6. A skill the chosen agents miss moves into a folder they read; links keep it where it was.
    for (const g of a.skillGaps) {
      for (const copy of g.missing) {
        if (copy.user) {
          suggestions.push({
            file: copy.dir,
            text: `link or copy this skill into a skills folder ${agentName(a, g.agent)} reads (heedcheck doesn't edit your home directory)`,
          });
          continue;
        }
        offer(shareSkill(copy, a, moves, suggestions));
      }
      for (const d of g.differs) {
        suggestions.push({
          file: d.mine.dir,
          text: `skill "${d.name}" differs from ${rel(project, d.other.dir)}; keep one copy and make the other a symlink to it, or delete it`,
        });
      }
    }

    // 7. Rules, subagents, MCP servers and hooks: advice only (their formats differ per agent).
    for (const g of a.itemGaps) {
      const agent = a.allAgents.find((x) => x.id === g.agent);
      if (!agent) continue;
      const words = KIND_WORDS[g.kind];
      for (const m of g.missing) {
        const what = `${words.one} "${shortName(g.kind, m.name)}"`;
        const text =
          g.support === "no"
            ? g.kind === "rule"
              ? `${agent.name} has no rules: put what ${what} says in AGENTS.md if it always applies, or make it a skill`
              : `${agent.name} has no ${words.many}; ${what} can't reach it`
            : `${what} for ${agent.name}: ${(
                (m.user ? agent.support.userTarget : agent.support.target)[g.kind] ??
                  `set it up where ${agent.name} reads ${words.many}`
              ).replace("<name>", g.kind === "hook" ? "hooks" : m.name)}`;
        suggestions.push({ file: m.file, text });
      }
      for (const d of g.differs) {
        suggestions.push({
          file: d.mine.file,
          text: `${words.one} "${shortName(g.kind, d.name)}" differs from ${rel(project, d.other.file)}; keep one version for every agent`,
        });
      }
    }

    for (const f of a.findings) {
      switch (f.check) {
        case "deprecated-file": {
          if (path.basename(f.file) !== ".cursorrules") break;
          const target = path.join(path.dirname(f.file), ".cursor", "rules", "cursorrules.mdc");
          const body = overlay.read(f.file);
          if (overlay.exists(target) || body === null) break;
          const eol = eolOf(body);
          offer({
            id: "migrate-cursorrules",
            title: "Move .cursorrules to .cursor/rules/cursorrules.mdc (alwaysApply)",
            edits: [
              [target, `---${eol}alwaysApply: true${eol}---${eol}${eol}${body}`],
              [f.file, null],
            ],
          });
          break;
        }
        case "empty-shadowing":
          if (overlay.exists(f.file) && isBlank(overlay.read(f.file))) {
            offer({
              id: "remove-empty-override",
              title: `Delete the empty ${show(f.file)} that hides AGENTS.md`,
              edits: [[f.file, null]],
            });
          }
          break;
        case "dead-glob":
          suggestions.push({ file: f.file, text: `${plain(f, project)}. ${globHint(f, a)}` });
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
            text: `${plain(f, project)}; import it from a file nearer the top`,
          });
          break;
        default:
          break;
      }
    }
  };
  // Each pass that continues accepts at least one fix, and each finding yields at most one, so
  // this bound is never reached in practice; if it is, say so rather than stop silently.
  const maxPasses = reanalyze ? analysis.findings.length + 5 : 1;
  let settled = !reanalyze;
  for (let pass = 0; pass < maxPasses; pass++) {
    const accepted = fixes.length;
    suggestions = [];
    runProviders(current);
    if (fixes.length === accepted) {
      settled = true;
      break;
    }
  }
  if (!settled) {
    skipNotes.push({
      file: root,
      text: "more fixes may be possible; run fix again after applying these",
    });
  }
  const titles = new Set(fixes.map((f) => f.title));
  const seen = new Set<string>();
  const notes = [
    ...skipNotes.filter((n) => ![...titles].some((t) => n.text.includes(`"${t}"`))),
    ...suggestions,
  ].filter((n) => {
    const k = `${n.file}\0${n.line ?? 0}\0${n.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { fixes, suggestions: notes, writeRoot };
}

/** Why `after` is worse than `before`, or null. */
function regression(
  before: Analysis,
  after: Analysis,
  edits: Map<string, string | null>,
  project: Project,
  fixId: string,
  skill?: string,
): string | null {
  // Every agent, chosen or not: a fix must not take anything from an agent someone else uses.
  for (const a of before.allAgents) {
    const b = after.allAgents.find((x) => x.id === a.id);
    if (!b) continue;
    const now = new Set([...b.start, ...b.conditional].map((f) => f.file));
    const skillsNow = new Set(b.conditional.map((f) => f.skill).filter((n) => n !== undefined));
    for (const f of [...a.start, ...a.conditional]) {
      if (edits.has(f.file) && edits.get(f.file) === null) continue;
      // A moved skill still counts when the agent sees a skill of that name elsewhere.
      const skill = "skill" in f ? (f as { skill?: string }).skill : undefined;
      if (fixId === "share-skill" && skill !== undefined && skillsNow.has(skill)) continue;
      if (!now.has(f.file)) return `stop ${a.name} from loading ${rel(project, f.file)}`;
    }
  }
  // A fix that moves content must not shrink what an agent receives.
  if (fixId === "adopt-agents-md" || fixId === "migrate-cursorrules") {
    for (const a of before.agents) {
      const b = after.agents.find((x) => x.id === a.id);
      if (b && b.tokens < a.tokens)
        return `reduce what ${a.name} receives (≈${a.tokens} → ≈${b.tokens} tokens)`;
    }
  }
  // "No project instructions" is one finding whose agent list shrinks as fixes land; it's only
  // worse if an agent that had instructions loses them.
  const blocked = (a: Analysis) =>
    new Set(a.findings.find((f) => f.check === "no-instructions")?.agents ?? []);
  const was = blocked(before);
  const lost = [...blocked(after)].find((id) => !was.has(id));
  if (lost)
    return `leave ${after.agents.find((a) => a.id === lost)?.name ?? lost} without project instructions`;
  // Findings are compared per file. Content that moves (CLAUDE.md into AGENTS.md) takes its
  // findings along, so for a move the old file's findings count as the new file's.
  const key = (f: Finding, file = f.file) => `${f.check}\0${file}\0${plain(f, project)}`;
  const movedTo = (file: string) => {
    if (fixId !== "adopt-agents-md") return file;
    return path.basename(file) === "CLAUDE.md" ? path.join(path.dirname(file), "AGENTS.md") : file;
  };
  const had = new Set(before.findings.flatMap((f) => [key(f), key(f, movedTo(f.file))]));
  // Moving a skill re-words the gaps it leaves for agents it can't reach; not a new problem.
  const sameSkillGap = (f: Finding) =>
    skill !== undefined &&
    (f.check === "skill-missing" || f.check === "skill-differs") &&
    f.message.startsWith(`skill "${skill}" `);
  const added = after.findings.find(
    (f) =>
      !CONTENT_CHECKS.has(f.check) &&
      f.check !== "no-instructions" &&
      !sameSkillGap(f) &&
      !had.has(key(f)),
  );
  return added ? `add a problem: ${plain(added, project)}` : null;
}

function agentName(a: Analysis, id: string): string {
  return a.allAgents.find((x) => x.id === id)?.name ?? id;
}

/**
 * Moves a skill folder into a skills folder every chosen agent that misses it reads (preferring
 * the shared `.agents/skills`), and leaves symlinks where agents still need them: at the old place
 * for agents that saw it there, and in the folders of chosen agents that don't read the new one.
 * A link is only left for agents documented to follow it; otherwise the fix is not offered.
 */
function shareSkill(
  copy: SkillCopy,
  a: Analysis,
  planned: Move[],
  suggestions: Suggestion[],
): Candidate | null {
  const { project } = a;
  const missing = a.skillGaps
    .filter((g) => g.missing.some((m) => m.dir === copy.dir))
    .map((g) => a.allAgents.find((x) => x.id === g.agent))
    .filter((x): x is AgentReport => x !== undefined && x.skillDirs.length > 0);
  if (missing.length === 0) return null;
  const folder = path.basename(copy.dir);
  const reads = (agent: AgentReport, dir: string) => agent.skillDirs.includes(dir);
  // The project root serves every launch directory for agents that walk up to it; a folder only
  // read in the launch directory has to be there.
  const placeFor = (agents: AgentReport[], dir: string) =>
    agents.every((x) => x.skillDirsUpToRoot.includes(dir)) ? project.root : project.cwd;
  const shared = ".agents/skills";
  const dest = missing.some((x) => reads(x, shared))
    ? shared
    : (missing[0]?.skillDirs[0] as string);
  const to = path.join(
    placeFor(
      missing.filter((x) => reads(x, dest)),
      dest,
    ),
    dest,
    folder,
  );
  const links: string[] = [];
  const unreachable: string[] = [];
  // Agents that see the skill where it is now keep it through a link, unless they read `dest`.
  const sawIt = a.allAgents.filter((x) => copy.seenBy.includes(x.id) && !reads(x, dest));
  if (sawIt.length > 0) {
    const blind = sawIt.filter((x) => !x.followsSkillLinks);
    if (blind.length > 0) {
      suggestions.push({
        file: copy.dir,
        text: `not moved: ${blind.map((x) => x.name).join(", ")} would lose it, and nothing says ${blind.length === 1 ? "it follows" : "they follow"} a symlinked skill folder; copy it into ${dest}/ yourself`,
      });
      return null;
    }
    links.push(copy.dir);
  }
  const gain: AgentReport[] = [];
  for (const agent of missing) {
    if (reads(agent, dest)) {
      gain.push(agent);
      continue;
    }
    if (!agent.followsSkillLinks) {
      unreachable.push(agent.name);
      continue;
    }
    const dir = agent.skillDirs[0] as string;
    const link = path.join(placeFor([agent], dir), dir, folder);
    if (!links.includes(link)) links.push(link);
    gain.push(agent);
  }
  if (gain.length === 0) return null;
  if (unreachable.length > 0) {
    suggestions.push({
      file: copy.dir,
      text: `${unreachable.join(", ")} can't get it through a link (not documented); copy it into a folder ${unreachable.length === 1 ? "it reads" : "they read"}`,
    });
  }
  if (planned.some((m) => m.from === copy.dir)) return null;
  const files = project
    .filesIn(copy.dir, true)
    .map((f) => toPosix(path.relative(copy.dir, f)))
    .sort(comparePaths);
  const names = gain.map((x) => x.name).join(", ");
  return {
    id: "share-skill",
    title: `Move skill "${copy.name}" to ${rel(project, to)} so ${names} ${gain.length === 1 ? "gets" : "get"} it${links.length > 0 ? `; link ${links.map((l) => rel(project, l)).join(", ")} to it` : ""}`,
    edits: [],
    moves: [{ from: copy.dir, to, links: links.sort(comparePaths), files }],
    skill: copy.name,
  };
}

/** Why a folder move is unsafe, or null. */
function moveProblem(m: Move, project: Project, writeRoot: string, planned: Move[]): string | null {
  const show = (abs: string) => rel(project, abs);
  for (const p of [m.from, m.to, ...m.links]) {
    if (!isInside(p, writeRoot) || p === writeRoot) return `${show(p)} is outside the project`;
    if (project.realHome && isInside(p, project.realHome) && !isInside(p, project.cwd))
      return "heedcheck doesn't edit your home directory";
  }
  if (throughLink(m.from, writeRoot)) return `${show(m.from)} is a symlink (or inside one)`;
  if (throughLink(m.to, writeRoot)) return `${show(m.to)} is inside a symlink`;
  if (m.files.length === 0) return `${show(m.from)} has no files`;
  const taken = (p: string) => exists(p) || planned.some((x) => x.to === p || x.links.includes(p));
  if (taken(m.to)) return `${show(m.to)} already exists`;
  for (const l of m.links) {
    if (l !== m.from && taken(l)) return `${show(l)} already exists`;
    if (throughLink(path.dirname(l), writeRoot)) return `${show(l)} is inside a symlink`;
    if (l !== m.from && ignoredByGitignore(project.root, l))
      return `${show(l)} would be ignored by .gitignore`;
  }
  if (m.files.some((f) => project.isIgnored(path.join(m.from, f))))
    return `${show(m.from)} holds files ignored by .gitignore`;
  // The diff lists m.files, but the rename moves whatever is on disk: they must be the same set,
  // with no symlinks (a relative one would point elsewhere after the move) or special files.
  const onDisk = plainFiles(m.from);
  if (onDisk === null) return `${show(m.from)} holds symlinks or special files; move it yourself`;
  const listed = new Set(m.files);
  if (onDisk.length !== listed.size || onDisk.some((f) => !listed.has(f)))
    return `${show(m.from)} holds files the diff can't show (ignored folders); move it yourself`;
  const ignoredThere = m.files.find((f) => ignoredByGitignore(project.root, path.join(m.to, f)));
  if (ignoredThere !== undefined)
    return `${show(path.join(m.to, ignoredThere))} would be ignored by .gitignore`;
  return null;
}

/** Regular files under `dir` (POSIX, relative, sorted), or null if it holds anything else. */
function plainFiles(dir: string): string[] | null {
  const out: string[] = [];
  const visit = (d: string): boolean => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const e of entries) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!visit(abs)) return false;
      } else if (e.isFile()) out.push(toPosix(path.relative(dir, abs)));
      else return false;
    }
    return true;
  };
  return visit(dir) ? out.sort(comparePaths) : null;
}

function repairImport(
  f: Finding,
  analysis: Analysis,
  overlay: Overlay,
  suggestions: Suggestion[],
): Candidate | null {
  const target = /^import @(\S+): file not found$/.exec(f.message)?.[1];
  if (!target || f.line === undefined) return null;
  const base = path.posix.basename(target);
  const { project } = analysis;
  const candidates = project.tree.files
    .map((r) => path.join(project.root, r))
    .filter((abs) => path.basename(abs) === base && abs !== f.file && !project.isIgnored(abs));
  const only = candidates.length === 1 ? candidates[0] : undefined;
  if (!only) {
    const list = candidates.map((c) => rel(project, c)).join(", ");
    suggestions.push({
      file: f.file,
      line: f.line,
      text:
        candidates.length === 0
          ? `${plain(f, project)}; create it or remove the import`
          : `${plain(f, project)}; did you mean ${list}?`,
    });
    return null;
  }
  const text = overlay.read(f.file);
  if (text === null) return null;
  const fixed = toPosix(path.relative(path.dirname(f.file), only));
  const lines = text.split("\n");
  const line = lines[f.line - 1];
  if (line === undefined || !line.includes(`@${target}`)) return null;
  lines[f.line - 1] = line.replace(`@${target}`, `@${fixed}`);
  return {
    id: "repair-import",
    title: `Point @${target} in ${rel(project, f.file)} at ${fixed}`,
    edits: [[f.file, lines.join("\n")]],
  };
}

/** Absolute paths a file imports (relative to the file). */
function importTargets(text: string, file: string): string[] {
  return findImports(text, "at-path").map((i) => path.resolve(path.dirname(file), i.target));
}

/** True for a file that only imports others (`@AGENTS.md`), with no content of its own. */
function isImportOnly(text: string | null): boolean {
  if (text === null) return false;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((l) => /^@\S+$/.test(l));
}

function globHint(f: Finding, analysis: Analysis): string {
  const glob = /"([^"]+)"/.exec(f.message)?.[1] ?? "";
  const parts = (glob.split(/[*?{[]/)[0] ?? "").split("/").filter(Boolean);
  const dirs = new Set(analysis.project.tree.dirs);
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
    return `Existing directories: ${children.map((d) => `./${d}/`).join(", ")}`;
  return base ? `Closest existing directory: ./${base}/` : "Check the path.";
}

/** A finding's message with path references as root-relative paths. */
function plain(f: Finding, project: Project): string {
  return resolveRefs(f.message, (abs) => rel(project, abs));
}

/** Root-relative display path: `./x`, `../x`, or `~/x` for home. */
export function rel(project: Project, file: string): string {
  if (project.realHome && isInside(file, project.realHome) && !isInside(file, project.root)) {
    return `~/${toPosix(path.relative(project.realHome, file))}`;
  }
  const r = toPosix(path.relative(project.root, file));
  return r.startsWith("..") ? r : `./${r}`;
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
