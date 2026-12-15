import path from "node:path";
import { comparePaths, isInside } from "../core/paths.ts";
import { ref, resolveRefs } from "../core/refs.ts";
import type { FileKind, Finding, Severity, SkippedFile } from "../core/types.ts";
import type { Project } from "../discover/index.ts";
import { type Simulation, simulate } from "../simulate/index.ts";
import type { Spec } from "../simulate/spec.ts";
import { conflictFindings, type Topic } from "./conflicts.ts";
import {
  ITEM_KINDS,
  type ItemGaps,
  type ItemSupport,
  itemCatalog,
  itemFindings,
  itemGaps,
  itemSupport,
  ruleItems,
} from "./gaps.ts";
import { gapFindings, type SkillGaps, skillCatalog, skillGaps } from "./skills.ts";

export interface AgentReport extends Simulation {
  /** Kind of each loaded file, by absolute path. */
  kinds: Map<string, FileKind>;
  /** Project skill folders the agent reads (relative to the launch directory), in spec order. */
  skillDirs: string[];
  /** Those of `skillDirs` it also reads in every directory up to the project root. */
  skillDirsUpToRoot: string[];
  /** True if the agent is documented to follow a skill folder that is a symlink. */
  followsSkillLinks: boolean;
  /** Which rules, subagents, MCP servers and hooks it supports, and where they would go. */
  support: ItemSupport;
}

export interface AnalyzeOptions {
  /**
   * Spec ids of the agents the user works with. The report, the findings and the summary are
   * narrowed to them, and their skill gaps are computed. Absent: every agent, no gaps.
   */
  agents?: string[];
}

export interface Analysis {
  project: Project;
  /** The agents shown: the chosen ones when there is a choice, otherwise all. */
  agents: AgentReport[];
  /** Every simulated agent, chosen or not. */
  allAgents: AgentReport[];
  /** The chosen agents' ids, or null when there is no choice. */
  selected: string[] | null;
  /** For each chosen agent: skills it misses or sees differently. Empty without a choice. */
  skillGaps: SkillGaps[];
  /** For each chosen agent and kind: rules, subagents, MCP servers and hooks it misses. */
  itemGaps: ItemGaps[];
  /** Instruction files in the project that no agent loads from this launch directory. */
  unreachable: string[];
  findings: Finding[];
  summary: Record<Severity, number>;
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Runs every spec and the cross-agent checks. Deterministic for a given project. */
export function analyze(
  specs: Spec[],
  project: Project,
  topics: Topic[] = [],
  opts: AnalyzeOptions = {},
): Analysis {
  const wantItems = opts.agents !== undefined && opts.agents.length > 0;
  const agents: AgentReport[] = sortAgents(specs).map((spec) => {
    const sim = simulate(spec, project, { items: wantItems });
    const kinds = new Map<string, FileKind>();
    const kindOf = ruleKinds(spec);
    for (const f of [...sim.start, ...sim.conditional])
      kinds.set(f.file, kindOf.get(f.rule) ?? "instructions");
    const projectSkills = spec.rules.filter(
      (r): r is Extract<typeof r, { behaviour: "skills" }> =>
        r.behaviour === "skills" && r.base !== "home",
    );
    const skillDirs = [...new Set(projectSkills.flatMap((r) => r.dirs))];
    const skillDirsUpToRoot = [
      ...new Set(projectSkills.filter((r) => r.base === "root-to-launch").flatMap((r) => r.dirs)),
    ];
    const followsSkillLinks =
      projectSkills.length > 0 && projectSkills.every((r) => r.symlinkedFolders !== undefined);
    return {
      ...sim,
      kinds,
      skillDirs,
      skillDirsUpToRoot,
      followsSkillLinks,
      support: itemSupport(spec),
    };
  });

  const findings: Finding[] = agents.flatMap((a) => a.findings);
  sameFiles(agents, project);
  coverage(agents, project, findings);
  emptyFiles(agents, project, findings);
  duplicates(agents, project, findings);
  findings.push(...conflictFindings(agents, project, topics));

  const selected = opts.agents && opts.agents.length > 0 ? [...opts.agents] : null;
  const chosen = selected ? agents.filter((a) => selected.includes(a.id)) : agents;
  const gaps: SkillGaps[] = [];
  if (selected) {
    const catalog = skillCatalog(agents, project);
    for (const a of chosen) gaps.push(skillGaps(a, catalog, project));
    findings.push(...gapFindings(gaps, agents));
  }
  const otherGaps: ItemGaps[] = [];
  if (selected) {
    for (const kind of ITEM_KINDS) {
      const items = (a: AgentReport) => (kind === "rule" ? ruleItems(a, project) : a.items);
      const catalog = itemCatalog(kind, agents, items, project);
      for (const a of chosen) otherGaps.push(itemGaps(a, kind, a.support, catalog));
    }
    // Agent by agent, in report order: the kinds of one agent together.
    const order = new Map(chosen.map((a, i) => [a.id, i]));
    otherGaps.sort((x, y) => (order.get(x.agent) ?? 0) - (order.get(y.agent) ?? 0));
    findings.push(...itemFindings(otherGaps, agents));
  }

  const unreachable = findUnreachable(specs, agents, project);
  let merged = mergeFindings(findings, project);
  if (selected) {
    // Keep project-wide findings and those about a chosen agent, naming only chosen agents.
    merged = merged
      .filter((f) => f.agents.length === 0 || f.agents.some((id) => selected.includes(id)))
      .map((f) => ({ ...f, agents: f.agents.filter((id) => selected.includes(id)) }));
  }
  const summary: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const f of merged) summary[f.severity]++;
  return {
    project,
    agents: chosen,
    allAgents: agents,
    selected,
    skillGaps: gaps,
    itemGaps: otherGaps,
    unreachable,
    findings: merged,
    summary,
  };
}

/** Grouped by vendor, then by name. */
function sortAgents(specs: Spec[]): Spec[] {
  return [...specs].sort((a, b) =>
    a.vendor === b.vendor ? comparePaths(a.name, b.name) : comparePaths(a.vendor, b.vendor),
  );
}

function ruleKinds(spec: Spec): Map<string, FileKind> {
  const out = new Map<string, FileKind>();
  for (const r of spec.rules) {
    if (r.behaviour === "rules-dir") out.set(r.id, "rule");
    else if (r.behaviour === "skills") out.set(r.id, "skill");
    else out.set(r.id, "instructions");
  }
  return out;
}

const projectFile = (project: Project, file: string) => isInside(file, project.root);

/**
 * A skipped file that is a symlink to (or the target of) a file the agent loads isn't missing:
 * the agent gets its content. CLAUDE.md → AGENTS.md symlinks are a common way to share one file.
 */
function sameFiles(agents: AgentReport[], project: Project): void {
  for (const a of agents) {
    // Only the start set: a twin of a conditionally loaded file is still not loaded at start.
    const loaded = new Map<string, string>();
    for (const f of a.start) loaded.set(project.realpath(f.file), f.file);
    a.skipped = a.skipped.map((s) => {
      const twin = loaded.get(project.realpath(s.file));
      return twin && twin !== s.file
        ? { file: s.file, reason: `same file as ${ref(twin)} (symlink)` }
        : s;
    });
  }
}

/**
 * Instruction files that some agent loads at start but another doesn't read at all, and agents
 * that get no project instructions while others do.
 */
function coverage(agents: AgentReport[], project: Project, findings: Finding[]): void {
  const loadedBy = new Map<string, string[]>();
  for (const a of agents) {
    for (const f of a.start) {
      if (!projectFile(project, f.file) || f.importedFrom || a.kinds.get(f.file) !== "instructions")
        continue;
      loadedBy.set(f.file, [...(loadedBy.get(f.file) ?? []), a.name]);
    }
  }
  const shared = [...loadedBy.keys()].sort(comparePaths);
  for (const a of agents) {
    const known = new Set([...a.start, ...a.conditional, ...a.skipped].map((f) => f.file));
    const twins = new Map(a.start.map((f) => [project.realpath(f.file), f.file]));
    for (const file of shared) {
      if (known.has(file)) continue;
      const twin = twins.get(project.realpath(file));
      a.skipped.push({
        file,
        reason: twin ? `same file as ${ref(twin)} (symlink)` : `not read by ${a.name}`,
      });
    }
  }
  const without = agents.filter((a) => !a.start.some((f) => projectFile(project, f.file)));
  if (without.length > 0 && shared.length > 0) {
    const top = [...loadedBy.entries()].sort(
      (x, y) => y[1].length - x[1].length || comparePaths(x[0], y[0]),
    )[0];
    const names = without.map((a) => a.name).join(", ");
    findings.push({
      check: "no-instructions",
      severity: "warning",
      agents: without.map((a) => a.id),
      file: project.root,
      message: `no project instructions reach ${names}${top ? `; others read ${ref(top[0])}` : ""}`,
    });
  }
}

/** Files whose names some spec knows, that no agent loads or explains. */
function findUnreachable(specs: Spec[], agents: AgentReport[], project: Project): string[] {
  const names = new Set<string>();
  const dirs: { dir: string; suffixes: string[] }[] = [];
  for (const spec of specs) {
    for (const r of spec.rules) {
      if (r.behaviour === "files" && r.base !== "home") {
        for (const n of r.names) names.add(r.dir ? `${r.dir}/${n}` : n);
      }
      if (r.behaviour === "on-demand-subdir") for (const n of r.names) names.add(n);
      if (r.behaviour === "rules-dir" && r.base !== "home") {
        dirs.push({ dir: r.dir, suffixes: [...r.suffixes, ...(r.ignoredSuffixes ?? [])] });
      }
    }
  }
  const known = new Set(
    agents.flatMap((a) => [...a.start, ...a.conditional, ...a.skipped].map((f) => f.file)),
  );
  const out: string[] = [];
  for (const rel of project.tree.files) {
    const matchesName = [...names].some((n) => rel === n || rel.endsWith(`/${n}`));
    const inRulesDir = dirs.some(
      (d) =>
        (rel.startsWith(`${d.dir}/`) || rel.includes(`/${d.dir}/`)) &&
        d.suffixes.some((s) => rel.endsWith(s)),
    );
    if (!matchesName && !inRulesDir) continue;
    const abs = path.join(project.root, rel);
    if (!known.has(abs)) out.push(abs);
  }
  return out.sort(comparePaths);
}

function emptyFiles(agents: AgentReport[], project: Project, findings: Finding[]): void {
  const empty = new Map<string, string[]>();
  for (const a of agents) {
    for (const s of a.skipped) {
      if (s.reason.startsWith("empty") && projectFile(project, s.file)) {
        empty.set(s.file, [...(empty.get(s.file) ?? []), a.id]);
      }
    }
  }
  const hiding = new Set(findings.filter((f) => f.check === "empty-shadowing").map((f) => f.file));
  for (const [file, ids] of empty) {
    if (hiding.has(file)) continue;
    findings.push({
      check: "empty-file",
      severity: "warning",
      agents: ids,
      file,
      message: "empty file",
    });
  }
}

function duplicates(agents: AgentReport[], project: Project, findings: Finding[]): void {
  const files = new Set<string>();
  for (const a of agents) {
    for (const f of [...a.start, ...a.conditional]) {
      if (projectFile(project, f.file) && a.kinds.get(f.file) !== "skill") files.add(f.file);
    }
  }
  const byContent = new Map<string, string[]>();
  // Symlinks to one file are one file, not copies.
  const seenReal = new Set<string>();
  for (const file of [...files].sort(comparePaths)) {
    const real = project.realpath(file);
    if (seenReal.has(real)) continue;
    seenReal.add(real);
    const text = (project.read(file) ?? "").replace(/\r\n/g, "\n").trim();
    if (text.length < 20) continue;
    byContent.set(text, [...(byContent.get(text) ?? []), file]);
  }
  for (const group of byContent.values()) {
    if (group.length < 2) continue;
    const [first, ...rest] = group;
    for (const file of rest) {
      findings.push({
        check: "duplicate-file",
        severity: "info",
        agents: [],
        file,
        message: `same content as ${ref(first ?? "")}; import one from the other to keep them in sync`,
      });
    }
  }
}

function mergeFindings(findings: Finding[], project: Project): Finding[] {
  // Sort on messages with references resolved against the root, so order doesn't depend on
  // where the project or home directory lives.
  const plain = (m: string) => resolveRefs(m, (abs) => path.relative(project.root, abs));
  const byKey = new Map<string, Finding>();
  for (const f of findings) {
    const key = [f.check, f.file, f.line ?? 0, f.message].join("\0");
    const existing = byKey.get(key);
    if (existing) existing.agents = [...new Set([...existing.agents, ...f.agents])];
    else byKey.set(key, { ...f, agents: [...f.agents] });
  }
  return [...byKey.values()].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      comparePaths(a.file, b.file) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      comparePaths(a.check, b.check) ||
      comparePaths(plain(a.message), plain(b.message)),
  );
}

export type { SkippedFile };
