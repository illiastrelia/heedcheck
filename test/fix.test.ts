import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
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

describe("fix safety", () => {
  const specsFixture = (text: string) => parseFixture(text);

  async function plan(m: ReturnType<typeof materialize>, extra: string[] = []) {
    let out = "";
    let err = "";
    const code = await main(
      ["fix", m.project, "--no-color", "--no-home", "--yes", ...extra],
      {
        out: (t) => (out += t),
        err: (t) => (err += t),
      },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: {},
        confirm: async () => false,
      },
    );
    return { code, out, err };
  }

  it.skipIf(process.platform === "win32")("never writes through a symlinked file", async () => {
    const m = materialize(specsFixture("-- CLAUDE.md --\n- Project rules.\n"));
    const outside = path.join(m.dir, "outside.md");
    writeFileSync(outside, "- Outside, keep me.\n");
    symlinkSync(outside, path.join(m.project, "AGENTS.md"));
    const r = await plan(m);
    expect(readFileSync(outside, "utf8")).toBe("- Outside, keep me.\n");
    expect(r.out).not.toContain("+++ b/AGENTS.md");
    m.cleanup();
  });

  it.skipIf(process.platform === "win32")("never writes into a symlinked directory", async () => {
    const m = materialize(
      specsFixture("-- AGENTS.md --\n- Rules.\n-- .cursorrules --\n- Legacy.\n"),
    );
    const target = path.join(m.home, ".cursor");
    mkdirSync(target, { recursive: true });
    symlinkSync(target, path.join(m.project, ".cursor"));
    await plan(m);
    expect(existsSync(path.join(target, "rules"))).toBe(false);
    expect(existsSync(path.join(m.project, ".cursorrules"))).toBe(true);
    m.cleanup();
  });

  it("doesn't edit the home directory when run from it", async () => {
    const m = materialize(
      specsFixture("-- ~/AGENTS.md --\n- Home rules.\n-- ~/.claude/CLAUDE.md --\n- Global.\n"),
    );
    let out = "";
    await main(
      ["fix", m.home, "--no-color", "--yes"],
      { out: (t) => (out += t), err: () => {} },
      {
        cwd: m.home,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: {},
        confirm: async () => false,
      },
    );
    expect(out).toContain("doesn't edit your home directory");
    expect(existsSync(path.join(m.home, "GEMINI.md"))).toBe(false);
    expect(readFileSync(path.join(m.home, ".claude", "CLAUDE.md"), "utf8")).toBe("- Global.\n");
    m.cleanup();
  });

  it.skipIf(process.platform === "win32")("writes nothing when a target is read-only", async () => {
    const m = materialize(specsFixture("-- CLAUDE.md --\n- Lone rules.\n"));
    chmodSync(path.join(m.project, "CLAUDE.md"), 0o444);
    const r = await plan(m);
    expect(r.code).toBe(1);
    expect(r.err).toContain("nothing was written");
    expect(existsSync(path.join(m.project, "AGENTS.md"))).toBe(false);
    expect(readdirSync(m.project).filter((f) => f.includes("heedcheck"))).toEqual([]);
    chmodSync(path.join(m.project, "CLAUDE.md"), 0o644);
    m.cleanup();
  });

  it.skipIf(process.platform === "win32")("doesn't write through a hardlink", async () => {
    const m = materialize(specsFixture("-- AGENTS.md --\n- Shared.\n"));
    const outside = path.join(m.dir, "outside-CLAUDE.md");
    writeFileSync(outside, "- Claude rules.\n");
    linkSync(outside, path.join(m.project, "CLAUDE.md"));
    await plan(m);
    expect(readFileSync(path.join(m.project, "CLAUDE.md"), "utf8")).toBe(
      "@AGENTS.md\n\n- Claude rules.\n",
    );
    expect(readFileSync(outside, "utf8")).toBe("- Claude rules.\n");
    m.cleanup();
  });

  it.skipIf(process.platform === "win32")("keeps a file's permissions", async () => {
    const m = materialize(
      specsFixture("-- AGENTS.md --\n- Shared.\n-- CLAUDE.md --\n- Private rules.\n"),
    );
    chmodSync(path.join(m.project, "CLAUDE.md"), 0o600);
    await plan(m);
    expect(readFileSync(path.join(m.project, "CLAUDE.md"), "utf8")).toContain("@AGENTS.md");
    expect(statSync(path.join(m.project, "CLAUDE.md")).mode & 0o777).toBe(0o600);
    m.cleanup();
  });

  it("refuses to create a file where a directory exists, and says nothing was written", async () => {
    const m = materialize(specsFixture("-- CLAUDE.md --\n- Lone rules.\n"));
    mkdirSync(path.join(m.project, "GEMINI.md"));
    const r = await plan(m);
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      "./GEMINI.md: something already exists at this path; nothing was written",
    );
    expect(r.err).not.toContain(m.dir);
    expect(existsSync(path.join(m.project, "AGENTS.md"))).toBe(false);
    m.cleanup();
  });

  it("keeps CRLF line endings", async () => {
    const m = materialize(specsFixture("-- AGENTS.md --\n- Shared.\n"));
    writeFileSync(path.join(m.project, "CLAUDE.md"), "- Claude rules.\r\n- More.\r\n");
    writeFileSync(path.join(m.project, "AGENTS.md"), "- Shared rules.\r\n");
    await plan(m);
    expect(readFileSync(path.join(m.project, "CLAUDE.md"), "utf8")).toBe(
      "@AGENTS.md\r\n\r\n- Claude rules.\r\n- More.\r\n",
    );
    m.cleanup();
  });

  it("writes nothing if a file changed after the plan was made", async () => {
    const m = materialize(parseFixture(readFileSync("test/fixtures/duplicates.txt", "utf8")));
    let err = "";
    const code = await main(
      ["fix", m.project, "--no-color", "--no-home"],
      { out: () => {}, err: (t) => (err += t) },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: true,
        vars: {},
        confirm: async () => {
          writeFileSync(path.join(m.project, "CLAUDE.md"), "- Edited while the prompt was open.\n");
          return true;
        },
      },
    );
    expect(code).toBe(1);
    expect(err).toContain("changed since the plan was made");
    expect(readFileSync(path.join(m.project, "CLAUDE.md"), "utf8")).toBe(
      "- Edited while the prompt was open.\n",
    );
    expect(existsSync(path.join(m.project, "GEMINI.md"))).toBe(false);
    m.cleanup();
  });
});

describe("unifiedDiff applies with git", () => {
  const hasGit = spawnSync("git", ["--version"]).status === 0;
  // Deterministic pseudo-random pairs, including files without a final newline.
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const make = () => {
    const words = ["a", "b", "c", "d", "@AGENTS.md", ""];
    const lines = Array.from({ length: rand(7) }, () => words[rand(words.length)] ?? "");
    const text = lines.join("\n");
    return rand(3) === 0 ? text : text === "" ? "" : `${text}\n`;
  };

  it.skipIf(!hasGit)(
    "for 200 random pairs",
    () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "heedcheck-diff-"));
      try {
        spawnSync("git", ["init", "-q"], { cwd: dir });
        // Windows runners default to autocrlf, which would rewrite line endings on apply.
        spawnSync("git", ["config", "core.autocrlf", "false"], { cwd: dir });
        let checked = 0;
        for (let i = 0; i < 200; i++) {
          const before = make();
          const after = make();
          const patch = unifiedDiff(
            "f.md",
            before === "" ? null : before,
            after === "" ? null : after,
          );
          if (patch === "" || before === "" || after === "") continue;
          writeFileSync(path.join(dir, "f.md"), before);
          writeFileSync(path.join(dir, "p.diff"), patch);
          const r = spawnSync("git", ["apply", "p.diff"], { cwd: dir, encoding: "utf8" });
          expect(r.status, `${JSON.stringify({ before, after, patch, err: r.stderr })}`).toBe(0);
          expect(readFileSync(path.join(dir, "f.md"), "utf8")).toBe(after);
          checked++;
        }
        expect(checked).toBeGreaterThan(50);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
