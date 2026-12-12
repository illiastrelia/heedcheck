import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { comparePaths } from "../core/paths.ts";
import type { Finding } from "../core/types.ts";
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

interface Evidence {
  topic: string;
  value: string;
  file: string;
  line: number;
  excerpt: string;
}

/** Loads conflict patterns from `specs/conflicts.yaml` next to the agent specs. */
export function loadTopics(specsDir: string = bundledSpecsDir()): Topic[] {
  const file = path.join(path.dirname(specsDir), "conflicts.yaml");
  if (!existsSync(file)) return [];
  const data = parse(readFileSync(file, "utf8")) as {
    topics: { id: string; label: string; values: { value: string; match: string[] }[] }[];
  };
  return data.topics.map((t) => ({
    id: t.id,
    label: t.label,
    values: t.values.map((v) => ({
      value: v.value,
      match: v.match.map((m) => new RegExp(m, "gi")),
    })),
  }));
}

const NEGATION =
  /\b(?:not|never|no|don't|do not|avoid|instead of|rather than|without)\b(?:\s+(?:use|using|run|running))?\s*$/i;

/** Every topic value a file states, with the line it's on. */
export function scanFile(text: string, file: string, topics: Topic[]): Evidence[] {
  const fm = parseFrontmatter(text);
  const out: Evidence[] = [];
  // Fenced code blocks are often examples, so only prose (with inline code) counts.
  for (const line of proseLines(fm.body, fm.bodyLine)) {
    const raw = line.raw;
    for (const topic of topics) {
      for (const { value, match } of topic.values) {
        for (const re of match) {
          re.lastIndex = 0;
          let hit = false;
          for (let m = re.exec(raw); m !== null; m = re.exec(raw)) {
            const before = raw.slice(Math.max(0, m.index - 30), m.index);
            if (!NEGATION.test(before)) {
              hit = true;
              break;
            }
          }
          if (hit) {
            out.push({
              topic: topic.id,
              value,
              file,
              line: line.n,
              excerpt: raw.trim().slice(0, 120),
            });
            break;
          }
        }
      }
    }
  }
  return out;
}

/**
 * Conflicts: one agent's start set states two values for a topic. Divergence: agents' start sets
 * each state one value, and the values differ.
 */
export function conflictFindings(
  agents: AgentReport[],
  project: Project,
  topics: Topic[],
  show: (abs: string) => string,
): Finding[] {
  if (topics.length === 0) return [];
  const cache = new Map<string, Evidence[]>();
  const evidenceFor = (file: string) => {
    if (!cache.has(file)) cache.set(file, scanFile(project.read(file) ?? "", file, topics));
    return cache.get(file) ?? [];
  };
  const findings: Finding[] = [];
  /** topic → agent id → its single value and where it came from. */
  const told = new Map<string, Map<string, Evidence>>();

  for (const agent of agents) {
    const ev = agent.start.flatMap((f) => evidenceFor(f.file));
    for (const topic of topics) {
      const mine = ev.filter((e) => e.topic === topic.id);
      const values = [...new Set(mine.map((e) => e.value))];
      if (values.length > 1) {
        // One canonical message per conflict, whatever order the agent loads files in.
        const first = values
          .map((v) => mine.find((e) => e.value === v))
          .filter((e): e is Evidence => !!e)
          .sort((a, b) => comparePaths(a.file, b.file) || a.line - b.line);
        const at = first.at(-1);
        if (!at) continue;
        findings.push({
          check: "conflict",
          severity: "warning",
          agents: [agent.id],
          file: at.file,
          line: at.line,
          message: `${topic.label}: ${first.map((e) => `${e.value} (${show(e.file)}:${e.line})`).join(" vs ")}`,
          excerpt: at.excerpt,
        });
      } else if (values.length === 1 && mine[0]) {
        const byAgent = told.get(topic.id) ?? new Map<string, Evidence>();
        byAgent.set(agent.id, mine[0]);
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
      groups.set(ev.value, g);
    }
    if (groups.size < 2) continue;
    const parts = [...groups.entries()]
      .sort((a, b) => comparePaths(a[0], b[0]))
      .map(
        ([value, g]) =>
          `${g.agents.map((id) => names.get(id) ?? id).join(", ")}: ${value} (${show(g.ev.file)})`,
      );
    const first = [...groups.values()][0];
    findings.push({
      check: "divergence",
      severity: "warning",
      agents: [...byAgent.keys()],
      file: first?.ev.file ?? project.root,
      message: `agents are told different ${topic.label}: ${parts.join("; ")}`,
    });
  }
  return findings;
}
