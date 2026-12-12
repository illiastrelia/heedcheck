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

// `heedcheck | head` closes stdout early; that's not an error.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
  throw error;
});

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
    onInterrupt: (cleanup) => {
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.once(signal, () => {
          cleanup();
          process.exit(130);
        });
      }
    },
  },
);
