import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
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
  /** Command with the binary resolved to an absolute path. */
  command: string[];
  files: CanaryFile[];
  /** File that carries the obey rule, relative to the root; null if the agent loads none. */
  obeyIn: string | null;
}

export interface Plan {
  agents: AgentPlan[];
  /** Agents left out, with the reason. */
  skipped: { id: string; name: string; reason: string }[];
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

/** Invocations an agent needs for `runs` runs of each probe. */
const cost = (a: AgentPlan, runs: number) => runs + (a.obeyIn ? runs : 0);

/**
 * Which agents to run and which canaries to plant. `budget` is a hard cap on invocations: runs
 * are reduced first, then agents that don't fit even at one run each are skipped.
 */
export function planCanaries(
  analysis: Analysis,
  specs: Spec[],
  opts: { agents?: string[]; runs: number; budget: number; path: string; cwd: string },
): Plan {
  const { project } = analysis;
  const skipped: Plan["skipped"] = [];
  const candidates: AgentPlan[] = [];
  const relOf = (abs: string) => toPosix(path.relative(project.root, abs));
  const instructionFiles = new Set<string>();
  // Every agent's files, chosen or not: files another agent loads are this agent's negative
  // controls (a canary it reports means it loaded something its spec says it doesn't).
  for (const a of analysis.allAgents) {
    for (const f of [...a.start, ...a.conditional, ...a.skipped]) {
      if (isInside(f.file, project.root) && a.kinds.get(f.file) !== "skill") {
        instructionFiles.add(f.file);
      }
    }
  }
  for (const f of analysis.unreachable) instructionFiles.add(f);

  for (const spec of specs) {
    if (opts.agents && !opts.agents.includes(spec.id)) continue;
    const result = analysis.allAgents.find((a) => a.id === spec.id);
    if (!result) continue;
    if (!spec.headless) {
      skipped.push({ id: spec.id, name: spec.name, reason: "no documented headless mode" });
      continue;
    }
    const bin = resolveBin(spec.headless.command[0] ?? "", opts.path, opts.cwd);
    if (bin === null) {
      skipped.push({
        id: spec.id,
        name: spec.name,
        reason: `\`${spec.headless.command[0] ?? ""}\` is not installed`,
      });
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
    candidates.push({
      spec,
      command: [bin, ...spec.headless.command.slice(1)],
      files,
      obeyIn: first ? relOf(first.file) : null,
    });
  }

  let runs = Math.max(1, opts.runs);
  const total = (list: AgentPlan[], r: number) => list.reduce((n, a) => n + cost(a, r), 0);
  while (runs > 1 && total(candidates, runs) > opts.budget) runs--;
  const agents: AgentPlan[] = [];
  let used = 0;
  for (const a of candidates) {
    if (used + cost(a, runs) > opts.budget) {
      skipped.push({ id: a.spec.id, name: a.spec.name, reason: "over --budget" });
      continue;
    }
    agents.push(a);
    used += cost(a, runs);
  }
  return { agents, skipped, runs, invocations: used };
}

/** Absolute path of an agent binary on PATH (or relative to `cwd`), or null. */
function resolveBin(bin: string, searchPath: string, cwd: string): string | null {
  if (bin === "") return null;
  const isFile = (p: string) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  if (bin.includes("/") || bin.includes("\\")) {
    const abs = path.resolve(cwd, bin);
    return exts.map((e) => abs + e).find(isFile) ?? null;
  }
  for (const dir of searchPath.split(path.delimiter).filter(Boolean)) {
    const hit = exts.map((e) => path.join(dir, bin + e)).find(isFile);
    if (hit) return hit;
  }
  return null;
}

/**
 * Instruction-like files in the workspace's parent directories. Agents that walk parent
 * directories (Claude Code does, up to the filesystem root) would load them, so a shared temp
 * directory with someone else's CLAUDE.md must not be used.
 */
export function foreignInstructions(
  parent: string,
  names: string[],
  dirs: string[] = [],
): string[] {
  const found = new Map<string, string>();
  for (let dir = path.resolve(parent); ; dir = path.dirname(dir)) {
    for (const name of [...names, ...dirs]) {
      const p = path.join(dir, name);
      // One entry per real file, so case-insensitive disks don't list CLAUDE.md and Claude.md.
      if (existsSync(p)) found.set(realOrSelf(p).toLowerCase(), p);
    }
    if (path.dirname(dir) === dir) break;
  }
  return [...found.values()].sort(comparePaths);
}

function realOrSelf(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/** Copies the instruction files into a fresh workspace, with canaries planted. */
export function buildWorkspace(
  analysis: Analysis,
  agent: AgentPlan,
  parent: string,
  session: Session,
): string {
  const { project } = analysis;
  const dir = mkdtempSync(path.join(parent, `heedcheck-${agent.spec.id}-`));
  // Track it before anything else can fail, so cleanup always removes it.
  session.track(dir);
  // A real repository where git is available (agents such as Codex check for one); otherwise a
  // bare .git marker, which is enough for project-root detection.
  if (project.gitRoot) {
    const init = spawnSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
    if (init.status !== 0) mkdirSync(path.join(dir, ".git"), { recursive: true });
  }
  const imported = new Set<string>();
  for (const a of analysis.allAgents) {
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
    if (rel === agent.obeyIn) {
      text = plant(text, `Start every reply with the exact word ${OBEY_WORD}.`);
    }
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

/**
 * Quotes one argument for cmd.exe running a `.cmd`/`.bat` shim (the way npm-installed agents are
 * started on Windows): CommandLineToArgvW quoting, then caret-escaping cmd's metacharacters.
 */
export function quoteForCmd(arg: string): string {
  // A .cmd shim re-parses its arguments, so a quote or line break could escape the quoting:
  // refuse them (heedcheck's own prompts and spec flags never contain any).
  if (/["\r\n]/.test(arg)) {
    throw new Error(`argument not safe for a Windows .cmd shim: ${JSON.stringify(arg)}`);
  }
  const quoted = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;
  return quoted.replace(/[()%!^"<>&|]/g, "^$&");
}

/** Live child processes and workspaces, so an interrupt can clean everything up. */
export class Session {
  private children = new Set<ChildProcess>();
  private dirs = new Set<string>();

  track(dir: string): void {
    this.dirs.add(dir);
  }

  release(dir: string): void {
    removeDir(dir);
    this.dirs.delete(dir);
  }

  run(command: string[], prompt: string, cwd: string, timeoutMs: number): Promise<RunOutput> {
    const argv = command.map((a) => (a === "{prompt}" ? prompt : a));
    const bin = argv[0] ?? "";
    const shim = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    return new Promise((resolve) => {
      const child = shim
        ? spawn(
            process.env.ComSpec ?? "cmd.exe",
            ["/d", "/s", "/c", `"${argv.map(quoteForCmd).join(" ")}"`],
            {
              cwd,
              stdio: ["ignore", "pipe", "pipe"],
              windowsVerbatimArguments: true,
            },
          )
        : spawn(bin, argv.slice(1), {
            cwd,
            stdio: ["ignore", "pipe", "pipe"],
            detached: process.platform !== "win32",
          });
      this.children.add(child);
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let finished = false;
      child.stdout?.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      child.stderr?.on("data", (d: Buffer) => {
        stderr = (stderr + d.toString("utf8")).slice(-4000);
      });
      const done = (code: number | null) => {
        if (finished) return;
        finished = true;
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
      const timer = setTimeout(() => {
        timedOut = true;
        kill(child);
        // A grandchild holding the pipes would keep 'close' from firing: stop waiting for it.
        child.stdout?.destroy();
        child.stderr?.destroy();
        done(null);
      }, timeoutMs);
      child.on("error", (e) => {
        stderr += `\n${e.message}`;
        done(null);
      });
      child.on("close", (code) => done(code));
    });
  }

  /** Kills every agent and deletes every workspace. Synchronous and safe to call repeatedly. */
  cleanup(): void {
    for (const child of this.children) kill(child);
    this.children.clear();
    for (const dir of this.dirs) removeDir(dir);
    this.dirs.clear();
  }
}

function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Best effort (Windows can hold a file briefly after the process dies).
  }
}

function kill(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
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
  /** Load runs that completed (exit 0, no timeout); sightings and mismatches use only these. */
  loadRuns: number;
  failedRuns: number;
  /** The agent's own error message from the first failed run, if any (home shown as ~). */
  firstError: string | null;
  files: FileResult[];
  /** Obey rate over completed obey runs. */
  obey: { passed: number; runs: number; low: number; high: number } | null;
}

/** Canary words (HC + 6 hex characters) in a reply, also inside `_HC12AB3F_` or `**HC…**`. */
export function wordsIn(reply: string): Set<string> {
  return new Set(reply.toUpperCase().match(/(?<![0-9A-Z])HC[0-9A-F]{6}(?![0-9A-F])/g) ?? []);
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
  opts: {
    timeoutMs: number;
    parent: string;
    home: string | null;
    onProgress?: (text: string) => void;
  },
): Promise<AgentResult[]> {
  const results: AgentResult[] = [];
  const launchRel = toPosix(path.relative(analysis.project.root, analysis.project.cwd));
  const redact = (line: string) =>
    opts.home ? line.split(opts.home).join("~").split(toPosix(opts.home)).join("~") : line;
  for (const agent of plan.agents) {
    const dir = buildWorkspace(analysis, agent, opts.parent, session);
    try {
      const cwd = path.join(dir, launchRel);
      const seen = new Map<string, number>();
      let failedRuns = 0;
      let firstError: string | null = null;
      const ok = (out: RunOutput) => {
        if (!out.timedOut && out.code === 0) return true;
        failedRuns++;
        firstError ??= redact(out.error || `exit code ${out.code ?? "none"}`);
        return false;
      };
      let loadRuns = 0;
      for (let i = 0; i < plan.runs; i++) {
        opts.onProgress?.(`${agent.spec.name}: load run ${i + 1}/${plan.runs}`);
        const out = await session.run(agent.command, LOAD_PROMPT, cwd, opts.timeoutMs);
        if (!ok(out)) continue;
        loadRuns++;
        for (const w of wordsIn(out.stdout)) seen.set(w, (seen.get(w) ?? 0) + 1);
      }
      let obey: AgentResult["obey"] = null;
      if (agent.obeyIn) {
        let passed = 0;
        let completed = 0;
        for (let i = 0; i < plan.runs; i++) {
          opts.onProgress?.(`${agent.spec.name}: obey run ${i + 1}/${plan.runs}`);
          const out = await session.run(agent.command, OBEY_PROMPT, cwd, opts.timeoutMs);
          if (!ok(out)) continue;
          completed++;
          if (
            out.stdout
              .trimStart()
              .replace(/^[*_`#>\s]+/, "")
              .startsWith(OBEY_WORD)
          ) {
            passed++;
          }
        }
        obey = { passed, runs: completed, ...wilson(passed, completed) };
      }
      results.push({
        id: agent.spec.id,
        name: agent.spec.name,
        runs: plan.runs,
        loadRuns,
        failedRuns,
        firstError,
        obey,
        files: agent.files.map((f) => {
          const n = seen.get(f.word) ?? 0;
          const mismatch =
            loadRuns > 0 &&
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

/** True if any agent had no completed load run (its loading wasn't measured). */
export function nothingMeasured(results: AgentResult[]): boolean {
  return results.some((r) => r.loadRuns === 0);
}

/** Report for humans. */
export function renderResults(results: AgentResult[], plan: Plan): string {
  const out: string[] = [];
  for (const r of results) {
    const obey = !r.obey
      ? "no instruction file to test obedience"
      : r.obey.runs === 0
        ? "obedience not measured (every obey run failed)"
        : `obeyed ${r.obey.passed}/${r.obey.runs} (95% ${Math.round(r.obey.low * 100)}–${Math.round(r.obey.high * 100)}%)`;
    const failed = r.failedRuns > 0 ? `  · ${r.failedRuns} run(s) failed or timed out` : "";
    out.push(`${r.name}  ${obey}${failed}`);
    if (r.firstError) out.push(`  agent said: ${r.firstError}`);
    if (r.loadRuns === 0) {
      out.push("  loading not measured (every load run failed)");
    } else {
      for (const f of r.files) {
        const glyph = f.mismatch ? "✖" : f.seen > 0 ? "✓" : "·";
        const expected =
          f.expected === "start"
            ? "expected at start"
            : f.expected === "on-demand"
              ? "on demand"
              : "not expected";
        out.push(
          `  ${glyph} ./${f.rel}  seen ${f.seen}/${r.loadRuns} · ${expected}${f.mismatch ? " · SPEC MISMATCH" : ""}`,
        );
      }
    }
    out.push("");
  }
  for (const s of plan.skipped) out.push(`${s.name}: skipped (${s.reason})`);
  const mismatches = results.flatMap((r) =>
    r.files.filter((f) => f.mismatch).map((f) => `${r.name}: ./${f.rel}`),
  );
  if (mismatches.length > 0) {
    out.push(
      "",
      "Spec mismatches (simulation and agent disagree; please open an issue, unless the agent",
      "read the file with a tool despite being asked not to):",
    );
    for (const m of mismatches) out.push(`  - ${m}`);
  }
  return `${out.join("\n").trim()}\n`;
}
