import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { comparePaths, isInside } from "../core/paths.ts";
import { ref } from "../core/refs.ts";
import type { Finding, LoadedFile } from "../core/types.ts";
import type { Project } from "../discover/index.ts";
import { parseFrontmatter } from "../parse/frontmatter.ts";
import { proseLines } from "../parse/markdown.ts";
import { bundledSpecsDir } from "../simulate/load.ts";
import type { AgentReport } from "./index.ts";

export interface Topic {
  id: string;
  label: string;
  values: { value: string; match: RegExp[] }[];
}

export interface Evidence {
  topic: string;
  value: string;
  file: string;
  line: number;
  excerpt: string;
}

interface RawTopics {
  topics?: { id?: unknown; label?: unknown; values?: { value?: unknown; match?: unknown }[] }[];
}

/**
 * Loads conflict patterns from `conflicts.yaml` next to the agent specs directory, falling back
 * to the bundled file when a `--specs` directory has none.
 */
export function loadTopics(specsDir?: string): Topic[] {
  const candidates = [
    ...(specsDir ? [path.join(path.dirname(specsDir), "conflicts.yaml")] : []),
    path.join(path.dirname(bundledSpecsDir()), "conflicts.yaml"),
  ];
  const file = candidates.find((f) => existsSync(f));
  if (!file) return [];
  return parseTopics(readFileSync(file, "utf8"), file);
}

export function parseTopics(text: string, file = "conflicts.yaml"): Topic[] {
  const data = parse(text) as RawTopics;
  if (!data || !Array.isArray(data.topics)) throw new Error(`${file}: expected a "topics" list`);
  return data.topics.map((t, i) => {
    if (typeof t.id !== "string" || typeof t.label !== "string" || !Array.isArray(t.values)) {
      throw new Error(`${file}: topic ${i + 1} needs id, label and values`);
    }
    return {
      id: t.id,
      label: t.label,
      values: t.values.map((v) => {
        if (typeof v.value !== "string" || !Array.isArray(v.match)) {
          throw new Error(`${file}: topic "${t.id}" has a value without value/match`);
        }
        return {
          value: v.value,
          match: v.match.map((m) => new RegExp(String(m), "dgi")),
        };
      }),
    };
  });
}

/**
 * A negation shortly before the value word: "not", "never use", "don't ever run", "instead of",
 * "migrated from". Up to two words may sit between it and the value.
 */
const NEGATION =
  /\b(?:not|never|no|don't|do not|doesn't|avoid|instead of|rather than|without|replace|replaced|replacing|switched from|moved from|migrated from|dropped|removed|retired|stop using|stopped using)\b(?:\s+[\w-]+){0,2}\s*$/i;

/** Markdown delimiters that can sit between a negation and a value: `code`, **bold**, "quotes". */
function plain(line: string): string {
  return line.replace(/[`*"“”()[\]]/g, " ");
}

/** Every topic value a file states, with the line it's on. */
export function scanFile(text: string, file: string, topics: Topic[]): Evidence[] {
  const fm = parseFrontmatter(text);
  const out: Evidence[] = [];
  let inComment = false;
  // Fenced code blocks are often examples, so only prose (with inline code) counts.
  for (const line of proseLines(fm.body, fm.bodyLine)) {
    // HTML comments are notes for maintainers, not instructions (agents strip them too).
    // Comment markers are found in `line.text`, where code spans are blanked, so a `<!--`
    // inside inline code doesn't count; it has the same length as the raw line.
    let raw = line.raw;
    let code = line.text;
    if (inComment) {
      const end = code.indexOf("-->");
      if (end === -1) continue;
      raw = " ".repeat(end + 3) + raw.slice(end + 3);
      code = " ".repeat(end + 3) + code.slice(end + 3);
      inComment = false;
    }
    for (let m = /<!--.*?-->/.exec(code); m !== null; m = /<!--.*?-->/.exec(code)) {
      const blank = " ".repeat(m[0].length);
      raw = raw.slice(0, m.index) + blank + raw.slice(m.index + m[0].length);
      code = code.slice(0, m.index) + blank + code.slice(m.index + m[0].length);
    }
    const open = code.indexOf("<!--");
    if (open !== -1) {
      raw = raw.slice(0, open);
      inComment = true;
    }
    const text = plain(raw);
    for (const topic of topics) {
      const found = topic.values.filter(({ match }) => matchesValue(text, match));
      // A line naming two values of one topic ("single quotes for strings, double for JSX") is
      // a scoped rule, not a preference, so it isn't evidence either way.
      if (found.length !== 1 || !found[0]) continue;
      out.push({
        topic: topic.id,
        value: found[0].value,
        file,
        line: line.n,
        excerpt: line.raw.trim().slice(0, 120),
      });
    }
  }
  return out;
}

function matchesValue(text: string, patterns: RegExp[]): boolean {
  for (const re of patterns) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      if (m[0] === "") re.lastIndex++;
      // Negation is checked right before the value word (named group `v`), not the match start.
      const at = m.indices?.groups?.v?.[0] ?? m.index;
      if (!NEGATION.test(text.slice(Math.max(0, at - 40), at))) return true;
    }
  }
  return false;
}

interface Level {
  /** Grouping key: files with the same key are at the same level. */
  key: string;
  /** Larger is nearer to the launch directory: project levels by depth, then parents, then home. */
  rank: number;
}

/**
 * The directory level an instruction comes from: the folder of the file (or of the file that
 * imports it), with hidden config folders such as `.claude/rules` or `.github` folded into the
 * folder that contains them. Only the part below the project root (or home) is folded, so a
 * project that itself lives in a hidden folder keeps its levels apart.
 */
function level(entry: LoadedFile, byFile: Map<string, LoadedFile>, project: Project): Level {
  let top = entry;
  for (let i = 0; i < 10 && top.importedFrom; i++) top = byFile.get(top.importedFrom) ?? top;
  const dir = path.dirname(top.file);
  const fold = (rel: string) => {
    const parts = rel === "" ? [] : rel.split(path.sep);
    const hidden = parts.findIndex((p) => p.startsWith("."));
    return hidden === -1 ? parts : parts.slice(0, hidden);
  };
  if (isInside(dir, project.root)) {
    const parts = fold(path.relative(project.root, dir));
    return { key: `project:${parts.join("/")}`, rank: 1_000_000 + parts.length };
  }
  if (project.home !== null && isInside(dir, project.home)) {
    return { key: `home:${fold(path.relative(project.home, dir)).join("/")}`, rank: 0 };
  }
  // A parent of the project (Claude Code walks up to the filesystem root): nearer is deeper.
  return { key: `parent:${dir}`, rank: 1 + dir.split(path.sep).length };
}

/**
 * Conflicts: one agent's start set states two values for a topic in files at the same directory
 * level (nearer files override farther ones, so different levels don't conflict). Divergence:
 * agents' start sets each state one value, and the values differ.
 */
export function conflictFindings(
  agents: AgentReport[],
  project: Project,
  topics: Topic[],
): Finding[] {
  if (topics.length === 0) return [];
  const cache = new Map<string, Evidence[]>();
  const evidenceFor = (file: string) => {
    if (!cache.has(file)) cache.set(file, scanFile(project.read(file) ?? "", file, topics));
    return cache.get(file) ?? [];
  };
  const earliest = (ev: Evidence[]) =>
    [...ev].sort((a, b) => comparePaths(a.file, b.file) || a.line - b.line)[0];
  const findings: Finding[] = [];
  /** topic → agent id → its single value, with canonical evidence. */
  const told = new Map<string, Map<string, Evidence>>();

  for (const agent of agents) {
    const byFile = new Map(agent.start.map((f) => [f.file, f]));
    const tagged = agent.start.flatMap((f) =>
      evidenceFor(f.file).map((e) => ({ e, lvl: level(f, byFile, project) })),
    );
    for (const topic of topics) {
      const mine = tagged.filter((t) => t.e.topic === topic.id);
      if (mine.length === 0) continue;
      const values = [...new Set(mine.map((t) => t.e.value))].sort(comparePaths);

      // Conflicting values at one level, not all from the same line.
      let conflict: Evidence[] | null = null;
      for (const key of [...new Set(mine.map((t) => t.lvl.key))].sort(comparePaths)) {
        const here = mine.filter((t) => t.lvl.key === key).map((t) => t.e);
        const hereValues = [...new Set(here.map((e) => e.value))].sort(comparePaths);
        if (hereValues.length < 2) continue;
        const lines = new Set(here.map((e) => `${e.file}\0${e.line}`));
        if (lines.size < 2) continue;
        conflict = hereValues
          .map((v) => earliest(here.filter((e) => e.value === v)))
          .filter((e): e is Evidence => e !== undefined)
          .sort((a, b) => comparePaths(a.file, b.file) || a.line - b.line);
        break;
      }
      if (conflict) {
        const at = conflict.at(-1);
        if (!at) continue;
        findings.push({
          check: "conflict",
          severity: "warning",
          agents: [agent.id],
          file: at.file,
          line: at.line,
          message: `${topic.label}: ${conflict.map((e) => `${e.value} (${ref(e.file)}:${e.line})`).join(" vs ")}`,
          excerpt: at.excerpt,
        });
        continue;
      }
      // One effective value: the nearest level wins when levels differ.
      if (values.length >= 1) {
        const nearest = [...mine].sort(
          (a, b) => b.lvl.rank - a.lvl.rank || comparePaths(a.e.file, b.e.file),
        )[0];
        if (!nearest) continue;
        const sameLevel = mine
          .filter((t) => t.lvl.key === nearest.lvl.key && t.e.value === nearest.e.value)
          .map((t) => t.e);
        const ev = earliest(sameLevel) ?? nearest.e;
        const byAgent = told.get(topic.id) ?? new Map<string, Evidence>();
        byAgent.set(agent.id, ev);
        told.set(topic.id, byAgent);
      }
    }
  }

  const names = new Map(agents.map((a) => [a.id, a.name]));
  for (const topic of topics) {
    const byAgent = told.get(topic.id);
    if (!byAgent) continue;
    const groups = new Map<string, { agents: string[]; ev: Evidence }>();
    for (const [id, ev] of byAgent) {
      const g = groups.get(ev.value) ?? { agents: [], ev };
      g.agents.push(id);
      if (comparePaths(ev.file, g.ev.file) < 0) g.ev = ev;
      groups.set(ev.value, g);
    }
    if (groups.size < 2) continue;
    const sorted = [...groups.entries()].sort((a, b) => comparePaths(a[0], b[0]));
    const parts = sorted.map(
      ([value, g]) =>
        `${g.agents.map((id) => names.get(id) ?? id).join(", ")}: ${value} (${ref(g.ev.file)})`,
    );
    findings.push({
      check: "divergence",
      severity: "warning",
      agents: [...byAgent.keys()],
      file: sorted[0]?.[1].ev.file ?? project.root,
      message: `agents are told different ${topic.label}: ${parts.join("; ")}`,
    });
  }
  return findings;
}
