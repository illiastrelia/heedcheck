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
