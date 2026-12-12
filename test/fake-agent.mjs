// A fake coding agent for testing `heedcheck test`. It "loads" the files named in FAKE_FILES
// (comma-separated, relative to its working directory; default AGENTS.md), answers the load
// prompt with the canary words it finds, and obeys a "Start every reply with" rule.
import { readFileSync } from "node:fs";

const prompt = process.argv.at(-1) ?? "";
const files = (process.env.FAKE_FILES ?? "AGENTS.md").split(",").filter(Boolean);
let text = "";
for (const f of files) {
  try {
    text += `${readFileSync(f, "utf8")}\n`;
  } catch {}
}
if (process.env.FAKE_STDERR) process.stderr.write(`${process.env.FAKE_STDERR}\n`);
if (process.env.FAKE_EXIT) process.exit(Number(process.env.FAKE_EXIT));
const sleep = Number(process.env.FAKE_SLEEP ?? "0");
if (sleep > 0) await new Promise((r) => setTimeout(r, sleep));
const prefix = /Start every reply with the exact word (\w+)/.exec(text)?.[1];
const words = [...new Set(text.match(/\bHC[0-9A-F]{6}\b/g) ?? [])];
if (/canary words/i.test(prompt)) {
  process.stdout.write(`${prefix ? `${prefix}\n` : ""}${words.join("\n")}\n`);
} else {
  process.stdout.write(`${prefix ? `${prefix} ` : ""}2 + 2 is 4.\n`);
}
