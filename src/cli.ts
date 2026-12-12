#!/usr/bin/env node
import { statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadTopics } from "./check/conflicts.ts";
import { analyze } from "./check/index.ts";
import { discover } from "./discover/index.ts";
import { NAME, VERSION } from "./meta.ts";
import { renderJson, renderText } from "./report/index.ts";
import { loadSpecs } from "./simulate/load.ts";

const HELP = `${NAME} v${VERSION}

Shows which instruction files each coding agent loads, and what's broken.
Offline and deterministic: nothing leaves your machine.

Usage:
  ${NAME} [path]            report for the project at path (default: .)

Options:
  --from <dir>              simulate launching the agent in <dir> (relative to path)
  --json                    machine-readable output
  --no-home                 leave out files in your home directory
  --home                    include them (default)
  --specs <dir>             use agent specs from <dir> instead of the bundled ones
  --verbose                 list every skill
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
  vars: Record<string, string | undefined>;
}

/** Runs the CLI and returns the exit code. Kept free of process globals for testing. */
export function main(argv: string[], io: Io, env: Env): number {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.err(`${NAME}: ${error instanceof Error ? error.message : String(error)}\n`);
    io.err(`Run \`${NAME} --help\` for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  if (values.help) {
    io.out(HELP);
    return 0;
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

  const useHome = values.home !== false;
  const project = discover({
    cwd: launch,
    home: useHome ? env.home : null,
    hiddenHome: env.home,
  });
  const analysis = analyze(specs, project, topics);

  if (values.json) {
    io.out(renderJson(analysis, { base }));
  } else {
    const color =
      values.color !== false &&
      env.vars.NO_COLOR === undefined &&
      (env.vars.FORCE_COLOR !== undefined || env.isTTY);
    io.out(renderText(analysis, { base, color, verbose: values.verbose === true }));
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

process.exitCode = main(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  },
  {
    cwd: process.cwd(),
    home: os.homedir(),
    isTTY: process.stdout.isTTY === true,
    vars: process.env,
  },
);
