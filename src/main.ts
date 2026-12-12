import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadTopics } from "./check/conflicts.ts";
import { analyze } from "./check/index.ts";
import { discover, type Project } from "./discover/index.ts";
import { applyFixes, FixWriteError, planFixes } from "./fix/index.ts";
import { rel } from "./fix/plan.ts";
import { painter, renderBeforeAfter, renderPlan } from "./fix/render.ts";
import { NAME, VERSION } from "./meta.ts";
import { renderJson, renderText } from "./report/index.ts";
import { renderBadge, renderSarif } from "./report/sarif.ts";
import { loadSpecs } from "./simulate/load.ts";

const HELP = `${NAME} v${VERSION}

Shows which instruction files each coding agent loads, and what's broken.
Offline and deterministic: nothing leaves your machine.

Usage:
  ${NAME} [path]            report for the project at path (default: .)
  ${NAME} fix [path]        show fixes as a diff, apply them after you confirm
  ${NAME} badge [path]      print a Markdown badge for your README

Options:
  --from <dir>              simulate launching the agent in <dir> (relative to path)
  --json                    machine-readable output (same as --format json)
  --format <text|json|sarif>
  --output <file>           write the report to <file> instead of stdout
  --ci                      exit 1 on problems at --fail-on or worse; home left out
  --fail-on <error|warning|info|never>   default: error
  --no-home                 leave out files in your home directory
  --home                    include them (default)
  --specs <dir>             use agent specs from <dir> instead of the bundled ones
  --verbose                 list every skill
  --yes                     fix: apply without asking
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
  // A subcommand must come before any `--`; after it, "fix" or "badge" is a directory name.
  const dashDash = argv.indexOf("--");
  const beforeDashDash = first !== undefined && (dashDash === -1 || argv.indexOf(first) < dashDash);
  const command = beforeDashDash && (first === "fix" || first === "badge") ? first : "report";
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
  const run = (): ReturnType<typeof analyze> => {
    const project: Project = discover({
      cwd: launch,
      home: useHome ? env.home : null,
      hiddenHome: env.home,
    });
    return analyze(specs, project, topics);
  };
  const analysis = run();
  const color =
    format === "text" &&
    values.output === undefined &&
    values.color !== false &&
    env.vars.NO_COLOR === undefined &&
    (env.vars.FORCE_COLOR !== undefined || env.isTTY);

  if (command === "fix") {
    const paint = painter(color);
    if (values.json) return usage("fix prints a diff; --json isn't supported here");
    const plan = planFixes(analysis, (p) => analyze(specs, p, topics));
    io.out(renderPlan(plan, analysis, paint));
    if (plan.fixes.length === 0 || values["dry-run"]) return 0;
    if (!values.yes) {
      if (!env.stdinTTY) {
        io.err(`${NAME}: not applying without confirmation; re-run with --yes to apply\n`);
        return 1;
      }
      const files = new Set(plan.fixes.flatMap((f) => f.changes.map((c) => c.file))).size;
      const ok = await env.confirm(
        `Apply ${plan.fixes.length} fix${plan.fixes.length === 1 ? "" : "es"} to ${files} file${files === 1 ? "" : "s"}? [y/N] `,
      );
      if (!ok) {
        io.out("Nothing changed.\n");
        return 0;
      }
    }
    try {
      applyFixes(plan);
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
