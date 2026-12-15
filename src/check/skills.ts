import path from "node:path";
import { comparePaths, isInside, toPosix } from "../core/paths.ts";
import { ref } from "../core/refs.ts";
import type { Finding } from "../core/types.ts";
import type { Project } from "../discover/index.ts";
import type { AgentReport } from "./index.ts";

/** One skill folder that some agent sees. */
export interface SkillCopy {
  name: string;
  /** Absolute path of the skill folder. */
  dir: string;
  /** Absolute path of its SKILL.md. */
  file: string;
  /** Ids of the agents that see this folder, in report order. */
  seenBy: string[];
  /** True for a folder outside the project (user-level skills). */
  user: boolean;
}

export interface SkillDiff {
  name: string;
  /** The copy the chosen agent sees. */
  mine: SkillCopy;
  /** The copy it differs from. */
  other: SkillCopy;
  /** POSIX paths, relative to the skill folder, of files that differ or exist on one side only. */
  files: string[];
}

export interface SkillGaps {
  /** The chosen agent's id. */
  agent: string;
  /** How many skill names any agent sees (0: nothing to compare). */
  skills: number;
  /** Skills other agents see that this agent sees under no folder. One copy per name. */
  missing: SkillCopy[];
  /** Skills this agent sees whose folder differs from another copy with the same name. */
  differs: SkillDiff[];
}

/**
 * Every skill folder any agent sees, keyed by folder. Folders that are the same directory on
 * disk (a symlinked twin) count once, under the path that sorts first.
 */
export function skillCatalog(agents: AgentReport[], project: Project): SkillCopy[] {
  const byDir = new Map<string, SkillCopy>();
  for (const a of agents) {
    for (const f of a.conditional) {
      if (a.kinds.get(f.file) !== "skill" || f.skill === undefined) continue;
      const dir = path.dirname(f.file);
      // A SKILL.md inside another skill (a template, an example) is part of that skill.
      if (f.group !== undefined && insideAnotherSkill(project, dir, f.group)) continue;
      const copy = byDir.get(dir) ?? {
        name: f.skill,
        dir,
        file: f.file,
        seenBy: [],
        user: !isInside(dir, project.root),
      };
      if (!copy.seenBy.includes(a.id)) copy.seenBy.push(a.id);
      byDir.set(dir, copy);
    }
  }
  const copies = [...byDir.values()].sort((x, y) => comparePaths(toPosix(x.dir), toPosix(y.dir)));
  const byReal = new Map<string, SkillCopy>();
  for (const c of copies) {
    // One folder reached under two names (a link named differently, no `name:`) is two skills.
    const real = `${project.realpath(c.dir)}\0${c.name}`;
    const twin = byReal.get(real);
    if (twin) {
      for (const id of c.seenBy) if (!twin.seenBy.includes(id)) twin.seenBy.push(id);
    } else byReal.set(real, c);
  }
  const order = new Map(agents.map((a, i) => [a.id, i]));
  const out = [...byReal.values()];
  for (const c of out) c.seenBy.sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0));
  return out;
}

/** True if a folder between `dir` and its skills folder `group` holds a SKILL.md. */
function insideAnotherSkill(project: Project, dir: string, group: string): boolean {
  for (let d = path.dirname(dir); d !== group && isInside(d, group); d = path.dirname(d)) {
    if (project.read(path.join(d, "SKILL.md")) !== null) return true;
  }
  return false;
}

/** Files of a skill folder (through it, when it is a symlink), relative and POSIX, sorted. */
function folderFiles(project: Project, dir: string): string[] {
  const target = project.linkTarget(dir);
  const real = target ?? dir;
  return project
    .filesIn(real, true, target !== null)
    .map((f) => toPosix(path.relative(real, f)))
    .sort(comparePaths);
}

/** Relative paths that differ between two skill folders; empty when they are identical. */
export function compareFolders(project: Project, a: string, b: string): string[] {
  if (project.realpath(a) === project.realpath(b)) return [];
  const left = folderFiles(project, a);
  const right = folderFiles(project, b);
  const all = [...new Set([...left, ...right])].sort(comparePaths);
  const inLeft = new Set(left);
  const inRight = new Set(right);
  return all.filter((rel) => {
    if (!inLeft.has(rel) || !inRight.has(rel)) return true;
    const x = project.bytes(path.join(a, rel));
    const y = project.bytes(path.join(b, rel));
    return x === null || y === null || !x.equals(y);
  });
}

/** What one chosen agent misses or sees differently, against every other agent's skills. */
export function skillGaps(agent: AgentReport, catalog: SkillCopy[], project: Project): SkillGaps {
  const names = [...new Set(catalog.map((c) => c.name))].sort(comparePaths);
  const missing: SkillCopy[] = [];
  const differs: SkillDiff[] = [];
  for (const name of names) {
    const copies = catalog.filter((c) => c.name === name);
    const mine = copies.filter((c) => c.seenBy.includes(agent.id));
    const others = copies.filter((c) => !c.seenBy.includes(agent.id));
    if (mine.length === 0) {
      // Prefer a project copy: it is the one a fix would share.
      const shown = others.find((c) => !c.user) ?? others[0];
      if (shown) missing.push(shown);
      continue;
    }
    const first = mine[0] as SkillCopy;
    // Two different folders with one name that this agent sees both of.
    for (const m of mine.slice(1)) {
      const files = compareFolders(project, first.dir, m.dir);
      if (files.length > 0) differs.push({ name, mine: first, other: m, files });
    }
    for (const o of others) {
      if (mine.some((m) => compareFolders(project, m.dir, o.dir).length === 0)) continue;
      differs.push({
        name,
        mine: first,
        other: o,
        files: compareFolders(project, first.dir, o.dir),
      });
    }
  }
  return { agent: agent.id, skills: names.length, missing, differs };
}

const MAX_FILES = 5;

/** A short list of differing files: "SKILL.md, scripts/run.sh and 3 more". */
export function fileList(files: string[]): string {
  const shown = files.slice(0, MAX_FILES).join(", ");
  return files.length > MAX_FILES ? `${shown} and ${files.length - MAX_FILES} more` : shown;
}

/** Findings for the gaps: `skill-missing` and `skill-differs`, both warnings. */
export function gapFindings(gaps: SkillGaps[], agents: AgentReport[]): Finding[] {
  const names = new Map(agents.map((a) => [a.id, a.name]));
  const who = (ids: string[]) => ids.map((id) => names.get(id) ?? id).join(", ");
  const out: Finding[] = [];
  for (const g of gaps) {
    for (const c of g.missing) {
      out.push({
        check: "skill-missing",
        severity: "warning",
        agents: [g.agent],
        file: c.file,
        message: `skill "${c.name}" is in no folder this agent reads; seen by ${who(c.seenBy)}`,
      });
    }
    for (const d of g.differs) {
      out.push({
        check: "skill-differs",
        severity: "warning",
        agents: [g.agent],
        file: d.mine.file,
        message: `skill "${d.name}" differs from ${ref(d.other.file)}: ${fileList(d.files)}`,
      });
    }
  }
  return out;
}
