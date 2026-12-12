import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { unifiedDiff } from "../src/fix/diff.ts";
import { main } from "../src/main.ts";
import { materialize, parseFixture } from "./harness.ts";

describe("unifiedDiff", () => {
  it("shows an added line with context", () => {
    expect(unifiedDiff("CLAUDE.md", "a\nb\n", "@AGENTS.md\n\na\nb\n")).toBe(
      "--- a/CLAUDE.md\n+++ b/CLAUDE.md\n@@ -1,2 +1,4 @@\n+@AGENTS.md\n+\n a\n b\n",
    );
  });
  it("shows created and deleted files", () => {
    expect(unifiedDiff("GEMINI.md", null, "@AGENTS.md\n")).toBe(
      "--- /dev/null\n+++ b/GEMINI.md\n@@ -0,0 +1,1 @@\n+@AGENTS.md\n",
    );
    expect(unifiedDiff("X.md", "x\n", null)).toBe(
      "--- a/X.md\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x\n",
    );
  });
  it("is empty when nothing changes", () => {
    expect(unifiedDiff("A.md", "same\n", "same\n")).toBe("");
  });
});

describe("heedcheck fix (CLI)", () => {
  const fixture = parseFixture(readFileSync("test/fixtures/duplicates.txt", "utf8"));

  async function run(args: string[], opts: { tty: boolean; answer?: boolean }) {
    const m = materialize(fixture);
    let out = "";
    let err = "";
    let asked = false;
    const code = await main(
      ["fix", m.project, "--no-color", "--no-home", ...args],
      { out: (t) => (out += t), err: (t) => (err += t) },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: opts.tty,
        vars: {},
        confirm: async () => {
          asked = true;
          return opts.answer === true;
        },
      },
    );
    const claude = readFileSync(path.join(m.project, "CLAUDE.md"), "utf8");
    m.cleanup();
    return { code, out, err, asked, claude };
  }

  it("refuses to write without a terminal or --yes", async () => {
    const r = await run([], { tty: false });
    expect(r.code).toBe(1);
    expect(r.err).toContain("--yes");
    expect(r.out).toContain("+++ b/CLAUDE.md");
    expect(r.claude).not.toBe("@AGENTS.md\n");
  });

  it("changes nothing when the user says no", async () => {
    const r = await run([], { tty: true, answer: false });
    expect(r.asked).toBe(true);
    expect(r.out).toContain("Nothing changed.");
    expect(r.claude).not.toBe("@AGENTS.md\n");
  });

  it("applies after a yes and prints before → after", async () => {
    const r = await run([], { tty: true, answer: true });
    expect(r.claude).toBe("@AGENTS.md\n");
    expect(r.out).toContain("Before → after");
  });

  it("--dry-run shows the diff and changes nothing", async () => {
    const r = await run(["--dry-run", "--yes"], { tty: true, answer: true });
    expect(r.asked).toBe(false);
    expect(r.out).toContain("+++ b/CLAUDE.md");
    expect(r.claude).not.toBe("@AGENTS.md\n");
  });

  it("--yes applies without asking", async () => {
    const r = await run(["--yes"], { tty: false });
    expect(r.asked).toBe(false);
    expect(r.claude).toBe("@AGENTS.md\n");
  });
});
