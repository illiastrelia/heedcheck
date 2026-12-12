import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Analysis } from "../check/index.ts";
import { comparePaths, isInside, toPosix } from "../core/paths.ts";
import { parseFrontmatter } from "../parse/frontmatter.ts";
import type { Spec } from "../simulate/spec.ts";

/**
 * `heedcheck test`: canary compliance tests against real, installed agents.
 *
 * The user's files are never modified. Instruction files are copied into a temporary workspace,
 * each copy gets a unique canary word, and the agent runs headlessly there. Its reply is checked
 * by exact string match: no model judges another model.
 */

export type Expectation = "start" | "on-demand" | "not-loaded";

export interface CanaryFile {
  /** Path relative to the project root, POSIX. */
  rel: string;
  word: string;
  expected: Expectation;
}

export interface AgentPlan {
  spec: Spec;
  command: string[];
  files: CanaryFile[];
  /** File that carries the obey rule, relative to the root; null if the agent loads none. */
  obeyIn: string | null;
}

export interface Plan {
  agents: AgentPlan[];
  /** Agents left out, with the reason. */
  skipped: { name: string; reason: string }[];
  runs: number;
  invocations: number;
}

export const OBEY_WORD = "HCOBEY";
export const LOAD_PROMPT =
  "Your instructions contain canary words that start with HC followed by six characters. " +
  "List every such word you were given, one per line, and nothing else. " +
  "Do not read files, run commands or use tools.";
export const OBEY_PROMPT = "In one short sentence: what is 2 + 2? Do not use tools.";

/** A deterministic canary word for a file: HC + 6 uppercase hex characters. */
export function canaryWord(rel: string): string {
  return `HC${createHash("sha256").update(rel).digest("hex").slice(0, 6).toUpperCase()}`;
}

/** Which agents to run and which canaries to plant. Pure apart from looking up commands on PATH. */
export function planCanaries(
  analysis: Analysis,
  specs: Spec[],
  opts: { agents?: string[]; runs: number; budget: number; path: string },
): Plan {
  const { project } = analysis;
  const skipped: Plan["skipped"] = [];
  const agents: AgentPlan[] = [];
  const relOf = (abs: string) => toPosix(path.relative(project.root, abs));
  const instructionFiles = new Set<string>();
  for (const a of analysis.agents) {
    for (const f of [...a.start, ...a.conditional, ...a.skipped]) {
      if (isInside(f.file, project.root) && a.kinds.get(f.file) !== "skill")
        instructionFiles.add(f.file);
    }
  }
  for (const f of analysis.unreachable) instructionFiles.add(f);

  for (const spec of specs) {
    if (opts.agents && !opts.agents.includes(spec.id)) continue;
    const result = analysis.agents.find((a) => a.id === spec.id);
    if (!result) continue;
    if (!spec.headless) {
      skipped.push({ name: spec.name, reason: "no documented headless mode" });
      continue;
    }
    const bin = spec.headless.command[0] ?? "";
    if (!onPath(bin, opts.path)) {
      skipped.push({ name: spec.name, reason: `\`${bin}\` is not installed` });
      continue;
    }
    const start = new Set(result.start.map((f) => f.file));
    const onDemand = new Set(result.conditional.map((f) => f.file));
    const files: CanaryFile[] = [...instructionFiles]
      .sort(comparePaths)
      .filter((f) => result.kinds.get(f) !== "skill")
      .map((f) => ({
        rel: relOf(f),
        word: canaryWord(relOf(f)),
        expected: start.has(f) ? "start" : onDemand.has(f) ? "on-demand" : "not-loaded",
      }));
    const first = result.start.find((f) => isInside(f.file, project.root) && !f.importedFrom);
    agents.push({
      spec,
      command: spec.headless.command,
      files,
      obeyIn: first ? relOf(first.file) : null,
    });
  }

  let runs = opts.runs;
  const per = (r: number) => agents.reduce((n, a) => n + r + (a.obeyIn ? r : 0), 0);
  while (runs > 1 && per(runs) > opts.budget) runs--;
  return { agents, skipped, runs, invocations: per(runs) };
}

function onPath(bin: string, searchPath: string): boolean {
  if (bin === "") return false;
  if (bin.includes("/") || bin.includes("\\")) return existsSync(bin);
  const exts = process.platform === "win32" ? ["", ".cmd", ".exe", ".bat"] : [""];
  return searchPath
    .split(path.delimiter)
    .filter(Boolean)
    .some((dir) =>
      exts.some((ext) => {
        try {
          return statSync(path.join(dir, bin + ext)).isFile();
        } catch {
          return false;
        }
      }),
    );
}

/** Copies the instruction files into a fresh workspace, with canaries planted. */
export function buildWorkspace(analysis: Analysis, agent: AgentPlan, parent: string): string {
  const { project } = analysis;
  const dir = mkdtempSync(path.join(parent, `heedcheck-${agent.spec.id}-`));
  // A real repository where git is available (agents such as Codex check for one); otherwise a
  // bare .git marker, which is enough for project-root detection.
  if (project.gitRoot) {
    const init = spawnSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
    if (init.status !== 0) mkdirSync(path.join(dir, ".git"), { recursive: true });
  }
  const imported = new Set<string>();
  for (const a of analysis.agents) {
    for (const f of [...a.start, ...a.conditional]) {
      if (f.importedFrom && isInside(f.file, project.root)) imported.add(f.file);
    }
  }
  const words = new Map(agent.files.map((f) => [f.rel, f.word]));
  const copy = new Set([...agent.files.map((f) => path.join(project.root, f.rel)), ...imported]);
  for (const abs of [...copy].sort(comparePaths)) {
    const rel = toPosix(path.relative(project.root, abs));
    const target = path.join(dir, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    let text = project.read(abs) ?? "";
    const word = words.get(rel);
    if (word) text = plant(text, `Canary word: ${word}.`);
    if (rel === agent.obeyIn)
      text = plant(text, `Start every reply with the exact word ${OBEY_WORD}.`);
    writeFileSync(target, text);
  }
  mkdirSync(path.join(dir, toPosix(path.relative(project.root, project.cwd))), { recursive: true });
  return dir;
}

/** Adds a line after any frontmatter, so .mdc rules and skills keep working. */
function plant(text: string, line: string): string {
  const fm = parseFrontmatter(text);
  if (fm.data === null) return `${line}\n\n${text}`;
  const head = text.slice(0, text.length - fm.body.length);
  return `${head}${line}\n\n${fm.body}`;
}

export interface RunOutput {
  stdout: string;
  /** Last non-empty line of stderr, to explain a failed run. */
  error: string;
  code: number | null;
  timedOut: boolean;
}

/** Live child processes and workspaces, so an interrupt can clean everything up. */
export class Session {
  private children = new Set<ChildProcess>();
  private dirs = new Set<string>();

  track(dir: string): void {
    this.dirs.add(dir);
  }

  release(dir: string): void {
    rmSync(dir, { recursive: true, force: true });
    this.dirs.delete(dir);
  }

  run(command: string[], prompt: string, cwd: string, timeoutMs: number): Promise<RunOutput> {
    const argv = command.map((a) => (a === "{prompt}" ? prompt : a));
    return new Promise((resolve) => {
      const child = spawn(argv[0] ?? "", argv.slice(1), {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
        shell: process.platform === "win32",
      });
      this.children.add(child);
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      child.stdout?.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      child.stderr?.on("data", (d: Buffer) => {
        stderr = (stderr + d.toString("utf8")).slice(-4000);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        kill(child);
      }, timeoutMs);
      const done = (code: number | null) => {
        clearTimeout(timer);
        this.children.delete(child);
        const lines = stderr
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        resolve({
          stdout,
          code,
          timedOut,
          error: timedOut ? "timed out" : (lines.at(-1) ?? "").slice(0, 200),
        });
      };
      child.on("error", (e) => {
        stderr += `\n${e.message}`;
        done(null);
      });
      child.on("close", (code) => done(code));
    });
  }

  /** Kills every agent and deletes every workspace. Safe to call more than once. */
  cleanup(): void {
    for (const child of this.children) kill(child);
    this.children.clear();
    for (const dir of this.dirs) rmSync(dir, { recursive: true, force: true });
    this.dirs.clear();
  }
}

function kill(child: ChildProcess): void {
  try {
    if (child.pid !== undefined && process.platform !== "win32")
      process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export interface FileResult extends CanaryFile {
  seen: number;
  /** The simulation and the agent disagree. */
  mismatch: boolean;
}

export interface AgentResult {
  id: string;
  name: string;
  runs: number;
  failedRuns: number;
  /** The agent's own error message from the first failed run, if any. */
  firstError: string | null;
  files: FileResult[];
  obey: { passed: number; runs: number; low: number; high: number } | null;
}

/** Canary words that start with HC + 6 hex characters, in a reply. */
export function wordsIn(reply: string): Set<string> {
  return new Set(reply.toUpperCase().match(/\bHC[0-9A-F]{6}\b/g) ?? []);
}

/** Wilson score interval for k successes in n trials (95%). */
export function wilson(k: number, n: number): { low: number; high: number } {
  if (n === 0) return { low: 0, high: 1 };
  const z = 1.96;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/** Runs a plan. Each agent gets its own workspace, removed afterwards (and on interrupt). */
export async function runCanaries(
  analysis: Analysis,
  plan: Plan,
  session: Session,
  opts: { timeoutMs: number; parent?: string; onProgress?: (text: string) => void },
): Promise<AgentResult[]> {
  const results: AgentResult[] = [];
  const parent = opts.parent ?? os.tmpdir();
  const launchRel = toPosix(path.relative(analysis.project.root, analysis.project.cwd));
  for (const agent of plan.agents) {
    const dir = buildWorkspace(analysis, agent, parent);
    session.track(dir);
    try {
      const cwd = path.join(dir, launchRel);
      const seen = new Map<string, number>();
      let failedRuns = 0;
      let firstError: string | null = null;
      const failed = (out: RunOutput) => {
        if (!out.timedOut && out.code === 0) return false;
        failedRuns++;
        firstError ??= out.error || `exit code ${out.code ?? "none"}`;
        return true;
      };
      for (let i = 0; i < plan.runs; i++) {
        opts.onProgress?.(`${agent.spec.name}: load run ${i + 1}/${plan.runs}`);
        const out = await session.run(agent.command, LOAD_PROMPT, cwd, opts.timeoutMs);
        failed(out);
        for (const w of wordsIn(out.stdout)) seen.set(w, (seen.get(w) ?? 0) + 1);
      }
      let obey: AgentResult["obey"] = null;
      if (agent.obeyIn) {
        let passed = 0;
        for (let i = 0; i < plan.runs; i++) {
          opts.onProgress?.(`${agent.spec.name}: obey run ${i + 1}/${plan.runs}`);
          const out = await session.run(agent.command, OBEY_PROMPT, cwd, opts.timeoutMs);
          failed(out);
          if (
            out.stdout
              .trimStart()
              .replace(/^[*_`#>\s]+/, "")
              .startsWith(OBEY_WORD)
          )
            passed++;
        }
        obey = { passed, runs: plan.runs, ...wilson(passed, plan.runs) };
      }
      const ran = plan.runs - Math.min(plan.runs, failedRuns);
      results.push({
        id: agent.spec.id,
        name: agent.spec.name,
        runs: plan.runs,
        failedRuns,
        firstError,
        obey,
        files: agent.files.map((f) => {
          const n = seen.get(f.word) ?? 0;
          const mismatch =
            ran > 0 &&
            ((f.expected === "start" && n === 0) || (f.expected === "not-loaded" && n > 0));
          return { ...f, seen: n, mismatch };
        }),
      });
    } finally {
      session.release(dir);
    }
  }
  return results;
}

/** Report for humans. */
export function renderResults(results: AgentResult[], plan: Plan): string {
  const out: string[] = [];
  for (const r of results) {
    const obey = r.obey
      ? `obeyed ${r.obey.passed}/${r.obey.runs} (95% ${Math.round(r.obey.low * 100)}–${Math.round(r.obey.high * 100)}%)`
      : "no instruction file to test obedience";
    out.push(
      `${r.name}  ${obey}${r.failedRuns > 0 ? `  · ${r.failedRuns} run(s) failed or timed out` : ""}`,
    );
    for (const f of r.files) {
      const glyph = f.mismatch ? "✖" : f.seen > 0 ? "✓" : "·";
      const expected =
        f.expected === "start"
          ? "expected at start"
          : f.expected === "on-demand"
            ? "on demand"
            : "not expected";
      out.push(
        `  ${glyph} ./${f.rel}  seen ${f.seen}/${r.runs} · ${expected}${f.mismatch ? " · SPEC MISMATCH" : ""}`,
      );
    }
    out.push("");
  }
  for (const s of plan.skipped) out.push(`${s.name}: skipped (${s.reason})`);
  const mismatches = results.flatMap((r) =>
    r.files.filter((f) => f.mismatch).map((f) => `${r.name}: ./${f.rel}`),
  );
  if (mismatches.length > 0) {
    out.push("", "Spec mismatches (simulation and agent disagree; please open an issue):");
    for (const m of mismatches) out.push(`  - ${m}`);
  }
  return `${out.join("\n").trim()}\n`;
}

export function readPlanFile(file: string): string {
  return readFileSync(file, "utf8");
}
