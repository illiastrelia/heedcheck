import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { canaryWord, wilson, wordsIn } from "../src/canary/index.ts";
import { main } from "../src/main.ts";
import { type Materialized, materialize, parseFixture } from "./harness.ts";

const FAKE = path.resolve("test/fake-agent.mjs");

/** A specs dir with one agent ("fake") that reads AGENTS.md from the git root to cwd. */
function fakeSpecs(command: string[]): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "heedcheck-specs-")));
  mkdirSync(path.join(dir, "agents"));
  const yaml = `id: fake
name: Fake Agent
vendor: Test
surface: test double
status: verified
notes: docs/research/codex.md
docs: [https://example.com/fake]
headless:
  command: ${JSON.stringify(command)}
  source: https://example.com/fake
  checked: 2026-12-12
rules:
  - id: project
    behaviour: files
    base: root-to-launch
    names: [AGENTS.md]
    pick: all
    source: https://example.com/fake
    checked: 2026-12-12
  - id: claude
    behaviour: files
    base: root-to-launch
    names: [CLAUDE.md]
    pick: all
    unless: [project]
    source: https://example.com/fake
    checked: 2026-12-12
`;
  writeFileSync(path.join(dir, "agents", "fake.yaml"), yaml);
  return path.join(dir, "agents");
}

const FIXTURE = `-- AGENTS.md --
- Project rules.
-- CLAUDE.md --
- Claude rules.
`;

let m: Materialized;
afterEach(() => {
  m?.cleanup();
  delete process.env.FAKE_FILES;
});

async function run(args: string[], specs: string) {
  m = materialize(parseFixture(FIXTURE));
  let out = "";
  let err = "";
  const code = await main(
    ["test", m.project, "--no-home", "--specs", specs, "--yes", "--runs", "2", ...args],
    { out: (t) => (out += t), err: (t) => (err += t) },
    {
      cwd: m.project,
      home: m.home,
      isTTY: false,
      stdinTTY: false,
      vars: process.env,
      confirm: async () => false,
    },
  );
  return { code, out, err };
}

describe("canary helpers", () => {
  it("makes stable, distinct words", () => {
    expect(canaryWord("AGENTS.md")).toMatch(/^HC[0-9A-F]{6}$/);
    expect(canaryWord("AGENTS.md")).toBe(canaryWord("AGENTS.md"));
    expect(canaryWord("AGENTS.md")).not.toBe(canaryWord("CLAUDE.md"));
  });
  it("finds words in replies", () => {
    expect([...wordsIn("Here: hc12ab3f and HC00FF00.")]).toEqual(["HC12AB3F", "HC00FF00"]);
  });
  it("computes a Wilson interval", () => {
    const w = wilson(3, 3);
    expect(w.high).toBe(1);
    expect(w.low).toBeCloseTo(0.4385, 3);
  });
});

describe("heedcheck test", () => {
  let specs: string;
  beforeAll(() => {
    specs = fakeSpecs(["node", FAKE, "{prompt}"]);
  });

  it("passes when the agent loads what the spec says", async () => {
    const r = await run([], specs);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Fake Agent  obeyed 2/2");
    expect(r.out).toContain(`✓ ./AGENTS.md  seen 2/2 · expected at start`);
    expect(r.out).toContain(`· ./CLAUDE.md  seen 0/2 · not expected`);
  });

  it("reports a spec mismatch when the agent loads more", async () => {
    process.env.FAKE_FILES = "AGENTS.md,CLAUDE.md";
    const r = await run([], specs);
    expect(r.code).toBe(1);
    expect(r.out).toContain("✖ ./CLAUDE.md  seen 2/2 · not expected · SPEC MISMATCH");
  });

  it("never modifies the user's files", async () => {
    m = materialize(parseFixture(FIXTURE));
    const before = readFileSync(path.join(m.project, "AGENTS.md"), "utf8");
    await main(
      ["test", m.project, "--no-home", "--specs", specs, "--yes", "--runs", "1"],
      { out: () => {}, err: () => {} },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: process.env,
        confirm: async () => false,
      },
    );
    expect(readFileSync(path.join(m.project, "AGENTS.md"), "utf8")).toBe(before);
    expect(readdirSync(m.project).sort()).toEqual([".git", "AGENTS.md", "CLAUDE.md"]);
  });

  it("skips agents that aren't installed", async () => {
    const r = await run([], fakeSpecs(["definitely-not-installed-heedcheck", "{prompt}"]));
    expect(r.code).toBe(0);
    expect(r.out).toContain("is not installed");
  });

  it("refuses without --yes when it can't ask", async () => {
    m = materialize(parseFixture(FIXTURE));
    let err = "";
    const code = await main(
      ["test", m.project, "--no-home", "--specs", specs],
      { out: () => {}, err: (t) => (err += t) },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: process.env,
        confirm: async () => true,
      },
    );
    expect(code).toBe(1);
    expect(err).toContain("--yes");
  });

  it("caps invocations with --budget", async () => {
    const r = await run(["--runs", "5", "--budget", "4"], specs);
    expect(r.out).toContain("2 load + 2 obey run(s) each, 4 invocation(s)");
  });

  it.skipIf(process.platform === "win32")(
    "cleans up its workspace on Ctrl-C",
    async () => {
      m = materialize(parseFixture(FIXTURE));
      const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "heedcheck-work-")));
      const child = spawn(
        process.execPath,
        [
          "dist/cli.js",
          "test",
          m.project,
          "--no-home",
          "--specs",
          specs,
          "--yes",
          "--runs",
          "1",
          "--workdir",
          work,
        ],
        { env: { ...process.env, FAKE_SLEEP: "20000" }, stdio: "ignore" },
      );
      // Wait for the workspace to appear, then interrupt.
      for (let i = 0; i < 100 && readdirSync(work).length === 0; i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(readdirSync(work).length).toBe(1);
      child.kill("SIGINT");
      const code = await new Promise<number | null>((r) => child.on("close", r));
      expect(code).toBe(130);
      expect(readdirSync(work)).toEqual([]);
    },
    15000,
  );
});
