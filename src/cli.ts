#!/usr/bin/env node
import { parseArgs } from "node:util";
import { NAME, VERSION } from "./meta.ts";

const HELP = `${NAME} v${VERSION}

Check that every coding agent actually loads your instruction files.

Usage:
  ${NAME} [path]        static report (not yet implemented)
  ${NAME} fix           propose and apply fixes (not yet implemented)
  ${NAME} test          canary compliance tests (not yet implemented)

Options:
  -v, --version         print the version
  -h, --help            print this help
`;

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
}

/** Runs the CLI and returns the exit code. Kept free of process globals for testing. */
export function main(argv: string[], io: Io): number {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.err(`${NAME}: ${error instanceof Error ? error.message : String(error)}\n`);
    io.err(`Run \`${NAME} --help\` for usage.\n`);
    return 2;
  }

  if (parsed.values.version) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  if (parsed.values.help) {
    io.out(HELP);
    return 0;
  }

  io.out(`${NAME} v${VERSION} — not yet implemented\n`);
  return 0;
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" },
    },
  });
}

process.exitCode = main(process.argv.slice(2), {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
});
