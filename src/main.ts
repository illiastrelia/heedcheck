import { mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  foreignInstructions,
  nothingMeasured,
  planCanaries,
  renderResults,
  runCanaries,
  Session,
} from "./canary/index.ts";
import { loadTopics } from "./check/conflicts.ts";
import type { Analysis } from "./check/index.ts";
import { analyze } from "./check/index.ts";
import { isInside } from "./core/paths.ts";
import { discover, type Project } from "./discover/index.ts";
import { applyFixes, FixWriteError, planFixes } from "./fix/index.ts";
import { rel } from "./fix/plan.ts";
import { painter, renderBeforeAfter, renderPlan } from "./fix/render.ts";
import { NAME, VERSION } from "./meta.ts";
import { renderJson, renderText } from "./report/index.ts";
import { renderBadge, renderSarif } from "./report/sarif.ts";
import { loadSpecs } from "./simulate/load.ts";
import { CONFIG_FILE, parseConfig, resolveAgents, splitAgents } from "./simulate/select.ts";
import type { Spec } from "./simulate/spec.ts";

const HELP = `${NAME} v${VERSION}

Shows which instruction files each coding agent loads, and what's broken.
Offline and deterministic: nothing leaves your machine.

Usage:
  ${NAME} [path]            report for the project at path (default: .)
  ${NAME} fix [path]        show fixes as a diff, apply them after you confirm
  ${NAME} badge [path]      print a Markdown badge for your README
  ${NAME} test [path]       run installed agents headlessly with canary words (uses your quota)

Options:
  --from <dir>              simulate launching the agent in <dir> (relative to path)
  --json                    machine-readable output (same as --format json)
  --format <text|json|sarif>
  --output <file>           write the report to <file> instead of stdout
  --ci                      exit 1 on problems at --fail-on or worse; home left out
  --fail-on <error|warning|info|never>   default: error
  --agents <names>          only these agents, comma-separated (codex, claude, cursor, …);
                            shows the skills they miss. Default: "agents" in .heedcheck.json
  --runs <n>                test: runs per agent and probe (default 3)
  --budget <n>              test: most agent invocations in total (default 12)
  --timeout <seconds>       test: per run (default 180)
  --workdir <dir>           test: where temporary copies go (default: the system temp dir)
  --no-home                 leave out files in your home directory
  --home                    include them (default)
  --specs <dir>             use agent specs from <dir> instead of the bundled ones
  --verbose                 list every skill
  --yes                     fix, test: go ahead without asking
  --dry-run                 fix: show the diff, change nothing
  --no-color                disable colors (also NO_COLOR=1)
  -v, --version             print the version
  -h, --help                print this help
`;

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
}

export interface Env {
  /** PATH, for finding installed agents. */
  path?: string;
  /** Directory for temporary workspaces (`heedcheck test`); defaults to the system temp dir. */
  tmpdir?: string;
  /** Called with a cleanup function that must run on exit and on SIGINT/SIGTERM/SIGHUP. */
  onInterrupt?: (cleanup: () => void) => void;
  cwd: string;
  home: string;
  isTTY: boolean;
  /** True if stdin is a terminal, so `fix` can ask for confirmation. */
  stdinTTY: boolean;
  vars: Record<string, string | undefined>;
  /** Asks a yes/no question; resolves true only on an explicit yes. */
  confirm: (question: string) => Promise<boolean>;
}

/** Runs the CLI and returns the exit code. Kept free of process globals for testing. */
export async function main(argv: string[], io: Io, env: Env): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.err(`${NAME}: ${error instanceof Error ? error.message : String(error)}\n`);
    io.err(`Run \`${NAME} --help\` for usage.\n`);
    return 2;
  }
  const { values } = parsed;
  const first = parsed.positionals[0];
  // A subcommand must come before any `--`; after it, "fix", "badge" or "test" is a directory.
  const dashDash = argv.indexOf("--");
  const beforeDashDash = first !== undefined && (dashDash === -1 || argv.indexOf(first) < dashDash);
  const command =
    beforeDashDash && (first === "fix" || first === "badge" || first === "test") ? first : "report";
  const positionals = command === "report" ? parsed.positionals : parsed.positionals.slice(1);
  if (values.version) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  if (values.help) {
    io.out(HELP);
    return 0;
  }
  const usage = (message: string) => {
    io.err(`${NAME}: ${message}\n`);
    return 2;
  };
  if (values.json && values.format && values.format !== "json") {
    return usage("--json and --format disagree; use one");
  }
  // Empty values (an unset CI variable) mean the default.
  const format = values.json ? "json" : values.format || "text";
  if (!["text", "json", "sarif"].includes(format))
    return usage("--format must be text, json or sarif");
  const failOn = values["fail-on"] || "error";
  if (!["error", "warning", "info", "never"].includes(failOn)) {
    return usage("--fail-on must be error, warning, info or never");
  }
  if (values["fail-on"] && !values.ci) return usage("--fail-on only applies with --ci");
  if (values.ci && command === "fix") return usage("fix doesn't run with --ci; run it locally");
  const testOnly = ["runs", "budget", "timeout", "workdir"] as const;
  if (command !== "test" && testOnly.some((k) => values[k] !== undefined)) {
    return usage("--runs, --budget, --timeout and --workdir only apply to test");
  }
  if (command !== "report" && (values.output || values.format)) {
    return usage(`${command} doesn't support --output or --format`);
  }
  if (positionals.length > 1) {
    io.err(`${NAME}: expected at most one path, got ${positionals.length}\n`);
    return 2;
  }

  const base = path.resolve(env.cwd, positionals[0] ?? ".");
  const launch = path.resolve(base, values.from ?? ".");
  for (const [label, dir] of [
    ["path", base],
    ["--from", launch],
  ] as const) {
    if (!isDir(dir)) {
      io.err(`${NAME}: ${label} is not a directory: ${dir}\n`);
      return 2;
    }
  }

  let specs: ReturnType<typeof loadSpecs>;
  let topics: ReturnType<typeof loadTopics>;
  try {
    const specsDir = values.specs ? path.resolve(env.cwd, values.specs) : undefined;
    specs = loadSpecs(specsDir);
    topics = loadTopics(specsDir);
  } catch (error) {
    io.err(`${NAME}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  // In CI, home is out unless asked for: the result must not depend on the runner's home.
  // In CI and for the badge, home is out unless asked for: neither may depend on whose machine runs it.
  const useHome = values.ci || command === "badge" ? values.home === true : values.home !== false;
  const discoverProject = (): Project =>
    discover({ cwd: launch, home: useHome ? env.home : null, hiddenHome: env.home });
  const project = discoverProject();

  // The agents to work with: --agents, else "agents" in .heedcheck.json, else all of them.
  let selection: string[] | undefined;
  if (values.agents !== undefined) {
    const r = resolveAgents(splitAgents(values.agents), specs, "--agents");
    if ("error" in r) return usage(r.error);
    selection = r.ids;
  } else {
    const text = project.read(path.join(project.root, CONFIG_FILE));
    if (text !== null) {
      const config = parseConfig(text);
      if ("error" in config) return usage(config.error);
      if (config.agents !== undefined) {
        const r = resolveAgents(config.agents, specs, CONFIG_FILE);
        if ("error" in r) return usage(r.error);
        selection = r.ids;
      }
    }
  }
  const options = selection ? { agents: selection } : {};
  const run = (): ReturnType<typeof analyze> => analyze(specs, discoverProject(), topics, options);
  const analysis = analyze(specs, project, topics, options);
  const color =
    format === "text" &&
    values.output === undefined &&
    values.color !== false &&
    env.vars.NO_COLOR === undefined &&
    (env.vars.FORCE_COLOR !== undefined || env.isTTY);

  if (command === "fix") {
    const paint = painter(color);
    if (values.json) return usage("fix prints a diff; --json isn't supported here");
    const plan = planFixes(analysis, (p) => analyze(specs, p, topics, options));
    io.out(renderPlan(plan, analysis, paint));
    if (plan.fixes.length === 0 || values["dry-run"]) return 0;
    if (!values.yes) {
      if (!env.stdinTTY) {
        io.err(`${NAME}: not applying without confirmation; re-run with --yes to apply\n`);
        return 1;
      }
      const files = new Set(
        plan.fixes.flatMap((f) => [
          ...f.changes.map((c) => c.file),
          ...(f.moves ?? []).flatMap((m) => [
            ...m.files.map((x) => path.join(m.from, x)),
            ...m.links,
          ]),
        ]),
      ).size;
      const ok = await env.confirm(
        `Apply ${plan.fixes.length} fix${plan.fixes.length === 1 ? "" : "es"} to ${files} file${files === 1 ? "" : "s"}? [y/N] `,
      );
      if (!ok) {
        io.out("Nothing changed.\n");
        return 0;
      }
    }
    try {
      applyFixes(plan, { onNote: (note) => io.err(`${NAME}: ${note}\n`) });
    } catch (error) {
      if (!(error instanceof FixWriteError)) throw error;
      const show = (abs: string) => rel(analysis.project, abs);
      const written =
        error.written.length > 0
          ? `; already written: ${error.written.map(show).join(", ")}`
          : "; nothing was written";
      io.err(`${NAME}: ${show(error.file)}: ${error.reason}${written}\n`);
      return 1;
    }
    io.out(`\n${renderBeforeAfter(analysis, run(), paint)}`);
    return 0;
  }

  if (command === "test") {
    return runTestCommand(values, analysis, specs, selection, io, env);
  }

  if (command === "badge") {
    io.out(renderBadge(analysis));
    return 0;
  }

  const report =
    format === "json"
      ? renderJson(analysis, { base })
      : format === "sarif"
        ? renderSarif(analysis, { base })
        : renderText(analysis, { base, color, verbose: values.verbose === true });
  if (values.output) {
    const file = path.resolve(env.cwd, values.output);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, report);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return usage(`cannot write ${values.output}: ${reason}`);
    }
  } else {
    io.out(report);
  }

  if (!values.ci || failOn === "never") return 0;
  const rank = { error: 0, warning: 1, info: 2 } as const;
  const limit = rank[failOn as keyof typeof rank];
  const failing = analysis.findings.filter((f) => rank[f.severity] <= limit).length;
  if (failing > 0) {
    io.err(`${NAME}: ${failing} problem${failing === 1 ? "" : "s"} at ${failOn} or worse\n`);
    return 1;
  }
  return 0;
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    strict: true,
    options: {
      version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      from: { type: "string" },
      home: { type: "boolean" },
      specs: { type: "string" },
      verbose: { type: "boolean" },
      color: { type: "boolean" },
      yes: { type: "boolean", short: "y" },
      "dry-run": { type: "boolean" },
      format: { type: "string" },
      output: { type: "string" },
      ci: { type: "boolean" },
      "fail-on": { type: "string" },
      agents: { type: "string" },
      runs: { type: "string" },
      budget: { type: "string" },
      timeout: { type: "string" },
      workdir: { type: "string" },
    },
  });
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

async function runTestCommand(
  values: ReturnType<typeof parse>["values"],
  analysis: Analysis,
  specs: Spec[],
  selection: string[] | undefined,
  io: Io,
  env: Env,
): Promise<number> {
  const usage = (message: string) => {
    io.err(`${NAME}: ${message}\n`);
    return 2;
  };
  const num = (v: string | undefined, d: number, max: number) => {
    if (v === undefined) return d;
    if (!/^\d+$/.test(v)) return Number.NaN;
    const n = Number(v);
    return n >= 1 && n <= max ? n : Number.NaN;
  };
  const runs = num(values.runs, 3, 100);
  const budget = num(values.budget, 12, 10_000);
  const timeout = num(values.timeout, 180, 86_400);
  if (![runs, budget, timeout].every(Number.isInteger)) {
    return usage("--runs (1–100), --budget (1–10000) and --timeout (1–86400 s) take whole numbers");
  }
  const wanted = selection;

  // The temporary workspaces go outside the project, in a directory with no instruction files
  // above it (agents that walk parents would load those).
  const parent = path.resolve(env.cwd, values.workdir ?? env.tmpdir ?? os.tmpdir());
  if (!isDir(parent)) return usage(`--workdir is not a directory: ${parent}`);
  // Compare real paths (macOS /var is /private/var; symlinks can point into the project). A
  // project inside the temp directory is fine: the workspace is a sibling, not a child.
  if (isInside(realpathSync(parent), realpathSync(analysis.project.root))) {
    return usage("--workdir must be outside the project");
  }
  const selected = wanted ? specs.filter((s) => wanted.includes(s.id)) : specs;
  const names = [
    ...new Set(selected.flatMap((s) => s.rules.flatMap((r) => ("names" in r ? r.names : [])))),
  ];
  const dirs = [
    ...new Set(
      selected.flatMap((s) => s.rules.flatMap((r) => (r.behaviour === "rules-dir" ? [r.dir] : []))),
    ),
  ];
  const foreign = foreignInstructions(parent, names, dirs);
  if (foreign.length > 0) {
    return usage(
      `instruction files above the temporary directory would be loaded by agents: ${foreign.join(", ")}; pick another --workdir`,
    );
  }

  const plan = planCanaries(analysis, specs, {
    ...(wanted ? { agents: wanted } : {}),
    runs,
    budget,
    path: env.path ?? env.vars.PATH ?? "",
    cwd: env.cwd,
  });
  // With --json, stdout carries only the JSON document; everything else goes to stderr.
  const say = values.json ? io.err : io.out;
  if (plan.agents.length === 0 && plan.skipped.some((x) => x.reason === "over --budget")) {
    for (const x of plan.skipped) io.err(`  ${x.name}: ${x.reason}\n`);
    return usage(`--budget ${budget} is too small to run any agent once`);
  }
  if (plan.agents.length === 0) {
    say("No installed agent with a documented headless mode to test.\n");
    for (const s of plan.skipped) say(`  ${s.name}: ${s.reason}\n`);
    if (values.json)
      io.out(
        `${JSON.stringify({ schema: 1, runs: 0, results: [], skipped: plan.skipped }, null, 2)}\n`,
      );
    return 0;
  }
  const probes = plan.agents
    .map(
      (a) =>
        `${a.spec.name} ${a.obeyIn ? `${plan.runs} load + ${plan.runs} obey` : `${plan.runs} load`}`,
    )
    .join(", ");
  say(
    `Will run headlessly: ${probes}; ${plan.invocations} invocation(s) in total (--budget ${budget}).\n` +
      "Your files are not modified: instruction files are copied to a temporary folder with canary words.\n" +
      "Each run uses your agent's subscription or API key and may cost money. Agents may also keep\n" +
      "their own session records about the temporary folder in your home directory.\n",
  );
  for (const s of plan.skipped) say(`  ${s.name}: skipped (${s.reason})\n`);
  if (values["dry-run"]) {
    if (values.json) {
      const agents = plan.agents.map((a) => ({ id: a.spec.id, name: a.spec.name }));
      const dry = {
        schema: 1,
        dryRun: true,
        runs: plan.runs,
        invocations: plan.invocations,
        agents,
        skipped: plan.skipped,
      };
      io.out(`${JSON.stringify(dry, null, 2)}\n`);
    }
    return 0;
  }
  if (!values.yes) {
    if (!env.stdinTTY)
      return usage("not running agents without confirmation; re-run with --yes") - 1;
    if (!(await env.confirm("Run them now? [y/N] "))) {
      say("Nothing run.\n");
      return 0;
    }
  }
  const session = new Session();
  env.onInterrupt?.(() => session.cleanup());
  try {
    const results = await runCanaries(analysis, plan, session, {
      timeoutMs: timeout * 1000,
      parent,
      home: env.home,
      onProgress: (t) => io.err(`${t}\n`),
    });
    io.out(
      values.json
        ? `${JSON.stringify({ schema: 1, runs: plan.runs, results, skipped: plan.skipped }, null, 2)}\n`
        : renderResults(results, plan),
    );
    if (results.some((r) => r.files.some((f) => f.mismatch))) return 1;
    if (nothingMeasured(results)) {
      io.err(`${NAME}: an agent failed every run, so nothing was measured\n`);
      return 1;
    }
    return 0;
  } finally {
    session.cleanup();
  }
}
