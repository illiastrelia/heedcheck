import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadTopics } from "../src/check/conflicts.ts";
import { type Analysis, analyze } from "../src/check/index.ts";
import { discover } from "../src/discover/index.ts";
import { applyFixes, planFixes } from "../src/fix/index.ts";
import { painter, renderBeforeAfter, renderPlan } from "../src/fix/render.ts";
import { renderJson, renderText } from "../src/report/index.ts";
import { loadSpecs } from "../src/simulate/load.ts";
import { resolveAgents } from "../src/simulate/select.ts";

/**
 * A fixture is one text file, so the instruction files inside it are never loaded by agents that
 * work on this repository:
 *
 *   # comment lines and options come first
 *   launch: packages/api      (optional: directory the agent is launched in)
 *   git: false                (optional: no .git at the project root)
 *   home: false               (optional: run with --no-home)
 *   inside-home: true         (optional: the project lives at ~/code/project)
 *   project-dir: a/b          (optional: where the project lives under the temp dir)
 *   home-dir: a/b             (optional: where home lives under the temp dir)
 *   agents: codex,claude      (optional: run with --agents)
 *   -- CLAUDE.md --
 *   file content
 *   -- ~/.claude/CLAUDE.md --
 *   home file content
 *   -- big.md [bytes=40000] --
 *   (filled with generated text of that size)
 */
export interface Fixture {
  launch: string;
  git: boolean;
  home: boolean;
  insideHome: boolean;
  projectDir: string;
  homeDir: string;
  /** Spec ids for --agents, or null for every agent. */
  agents: string[] | null;
  files: { path: string; content: string }[];
}

export function parseFixture(text: string): Fixture {
  const fixture: Fixture = {
    launch: ".",
    git: true,
    home: true,
    insideHome: false,
    projectDir: "project",
    homeDir: "home",
    agents: null,
    files: [],
  };
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let current: { path: string; lines: string[]; bytes?: number } | null = null;
  const flush = () => {
    if (!current) return;
    let content = current.lines.join("\n");
    if (current.bytes !== undefined) content = filler(current.bytes);
    fixture.files.push({ path: current.path, content });
  };
  for (const line of lines) {
    const marker = /^-- (.+?)(?: \[bytes=(\d+)\])? --$/.exec(line);
    if (marker) {
      flush();
      current = { path: marker[1] ?? "", lines: [] };
      if (marker[2]) current.bytes = Number(marker[2]);
      continue;
    }
    if (current) {
      current.lines.push(line);
      continue;
    }
    const opt = /^(launch|git|home|inside-home|project-dir|home-dir|agents):\s*(.+)$/.exec(line);
    if (opt) {
      if (opt[1] === "launch") fixture.launch = opt[2] ?? ".";
      if (opt[1] === "git") fixture.git = opt[2] !== "false";
      if (opt[1] === "home") fixture.home = opt[2] !== "false";
      if (opt[1] === "inside-home") fixture.insideHome = opt[2] === "true";
      if (opt[1] === "project-dir") fixture.projectDir = opt[2] ?? "project";
      if (opt[1] === "home-dir") fixture.homeDir = opt[2] ?? "home";
      if (opt[1] === "agents") fixture.agents = (opt[2] ?? "").split(",").map((a) => a.trim());
    }
  }
  flush();
  // A section's content ends with the newline before the next marker; drop the extra blank line.
  for (const f of fixture.files) if (f.content.endsWith("\n")) f.content = f.content.slice(0, -1);
  for (const f of fixture.files)
    if (f.content !== "" && !f.content.endsWith("\n")) f.content += "\n";
  return fixture;
}

function filler(bytes: number): string {
  const line = "- Filler instruction line for size testing.\n";
  return line.repeat(Math.ceil(bytes / line.length)).slice(0, bytes);
}

export interface Materialized {
  dir: string;
  project: string;
  home: string;
  cleanup: () => void;
}

export function materialize(fixture: Fixture): Materialized {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "heedcheck-")));
  const home = path.join(dir, "home");
  const project = fixture.insideHome
    ? path.join(home, "code", "project")
    : path.join(dir, "project");
  mkdirSync(home);
  mkdirSync(project, { recursive: true });
  if (fixture.git) mkdirSync(path.join(project, ".git"));
  for (const f of fixture.files) {
    const abs = f.path.startsWith("~/")
      ? path.join(home, f.path.slice(2))
      : path.join(project, f.path);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, f.content);
  }
  mkdirSync(path.join(project, fixture.launch), { recursive: true });
  return { dir, project, home, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export interface FixtureRun {
  analysis: Analysis;
  text: string;
  json: string;
}

export function analyzeFixture(fixture: Fixture, m: Materialized): Analysis {
  const specs = loadSpecs("specs/agents");
  const project = discover({
    cwd: path.join(m.project, fixture.launch),
    home: fixture.home ? m.home : null,
    hiddenHome: m.home,
    ceiling: fixture.insideHome ? m.dir : m.project,
  });
  return analyze(specs, project, loadTopics("specs/agents"), agentOptions(fixture));
}

/** --agents for a fixture, aliases resolved as the CLI does. */
function agentOptions(fixture: Fixture) {
  if (!fixture.agents) return {};
  const r = resolveAgents(fixture.agents, loadSpecs("specs/agents"), "agents");
  if ("error" in r) throw new Error(r.error);
  return { agents: r.ids };
}

/** Plans fixes, renders them, applies them, and returns the plan, the summary and a second plan. */
export function fixFixture(fixture: Fixture, m: Materialized) {
  const before = analyzeFixture(fixture, m);
  const reanalyze = (p: Parameters<typeof analyze>[1]) =>
    analyze(loadSpecs("specs/agents"), p, loadTopics("specs/agents"), agentOptions(fixture));
  const plan = planFixes(before, reanalyze);
  const paint = painter(false);
  let text = renderPlan(plan, before, paint);
  applyFixes(plan);
  const after = analyzeFixture(fixture, m);
  if (plan.fixes.length > 0) text += `\n${renderBeforeAfter(before, after, paint)}`;
  return { before, after, plan, text, second: planFixes(after, reanalyze) };
}

export function runFixture(fixture: Fixture, m: Materialized): FixtureRun {
  const specs = loadSpecs("specs/agents");
  const project = discover({
    cwd: path.join(m.project, fixture.launch),
    home: fixture.home ? m.home : null,
    hiddenHome: m.home,
    ceiling: fixture.insideHome ? m.dir : m.project,
  });
  const analysis = analyze(specs, project, loadTopics("specs/agents"), agentOptions(fixture));
  const text = renderText(analysis, { base: m.project, color: false }).replace(
    /^heedcheck — .*/,
    "heedcheck — fixture",
  );
  return { analysis, text, json: renderJson(analysis, { base: m.project }) };
}
