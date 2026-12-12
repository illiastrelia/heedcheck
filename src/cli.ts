#!/usr/bin/env node
import os from "node:os";
import { createInterface } from "node:readline/promises";
import { main } from "./main.ts";

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

// `heedcheck | head` closes stdout or stderr early; that's not an error. process.exit still runs
// the 'exit' handlers below, so `heedcheck test` cleans up.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
    throw error;
  });
}

process.exitCode = await main(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  },
  {
    cwd: process.cwd(),
    home: os.homedir(),
    isTTY: process.stdout.isTTY === true,
    stdinTTY: process.stdin.isTTY === true,
    vars: process.env,
    confirm,
    tmpdir: os.tmpdir(),
    onInterrupt: (cleanup) => {
      // cleanup is synchronous, so it also runs from 'exit' (uncaught errors, EPIPE, process.exit).
      process.once("exit", cleanup);
      const codes = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
      for (const [signal, code] of Object.entries(codes)) {
        process.once(signal, () => {
          cleanup();
          process.exit(code);
        });
      }
    },
  },
);
