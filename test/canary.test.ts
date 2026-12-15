import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { canaryWord, quoteForCmd, wilson, wordsIn } from "../src/canary/index.ts";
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

async function run(args: string[], specs: string, home?: string) {
  m = materialize(parseFixture(FIXTURE));
  let out = "";
  let err = "";
  const code = await main(
    ["test", m.project, "--no-home", "--specs", specs, "--yes", "--runs", "2", ...args],
    { out: (t) => (out += t), err: (t) => (err += t) },
    {
      cwd: m.project,
      home: home ?? m.home,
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
    expect([...wordsIn("_HC12AB3F_ **HC00FF00**")]).toEqual(["HC12AB3F", "HC00FF00"]);
    expect([...wordsIn("XHC12AB3F HC12AB3F0")]).toEqual([]);
  });
  it("quotes arguments for cmd.exe", () => {
    expect(quoteForCmd("a b")).toBe('^"a b^"');
    expect(quoteForCmd("a & 100%")).toBe('^"a ^& 100^%^"');
    expect(() => quoteForCmd('a" & calc & "b')).toThrow(/not safe/);
    expect(() => quoteForCmd("a\nb")).toThrow(/not safe/);
  });
  it("computes a Wilson interval", () => {
    const w = wilson(3, 3);
    expect(w.high).toBe(1);
    expect(w.low).toBeCloseTo(0.4385, 3);
  });
});

describe("heedcheck test", () => {
  let specs: string;
  const made: string[] = [];
  beforeAll(() => {
    specs = fakeSpecs(["node", FAKE, "{prompt}"]);
    made.push(path.dirname(specs));
  });
  afterAll(() => {
    for (const d of made) rmSync(d, { recursive: true, force: true });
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
    const missing = fakeSpecs(["definitely-not-installed-heedcheck", "{prompt}"]);
    made.push(path.dirname(missing));
    const r = await run([], missing);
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
    expect(r.out).toContain("Fake Agent 2 load + 2 obey; 4 invocation(s) in total (--budget 4)");
  });

  it("never exceeds --budget, skipping agents that don't fit", async () => {
    const two = path.join(path.dirname(specs), "agents2");
    mkdirSync(two, { recursive: true });
    const yaml = readFileSync(path.join(specs, "fake.yaml"), "utf8");
    writeFileSync(path.join(two, "fake.yaml"), yaml);
    writeFileSync(
      path.join(two, "fake2.yaml"),
      yaml.replace("id: fake", "id: fake2").replace("name: Fake Agent", "name: Fake Two"),
    );
    const r = await run(["--budget", "2"], two);
    expect(r.out).toContain("1 load + 1 obey; 2 invocation(s) in total (--budget 2)");
    expect(r.out).toContain("Fake Two: skipped (over --budget)");
  });

  it("reports a mismatch when the agent misses a start file", async () => {
    process.env.FAKE_FILES = "none.md";
    const r = await run([], specs);
    expect(r.code).toBe(1);
    expect(r.out).toContain("✖ ./AGENTS.md  seen 0/2 · expected at start · SPEC MISMATCH");
  });

  it("doesn't count failed runs as measurements, and shows the agent's error", async () => {
    process.env.FAKE_EXIT = "3";
    process.env.FAKE_STDERR = `Error: config at ${os.homedir()}/.fake/config.toml invalid`;
    const r = await run([], specs, os.homedir());
    delete process.env.FAKE_EXIT;
    delete process.env.FAKE_STDERR;
    expect(r.code).toBe(1);
    expect(r.out).toContain("loading not measured (every load run failed)");
    expect(r.out).toContain("obedience not measured");
    expect(r.out).toContain("agent said: Error: config at ~/.fake/config.toml invalid");
    expect(r.out).not.toContain(os.homedir());
  });

  it("--json prints only valid JSON on stdout", async () => {
    const r = await run(["--json"], specs);
    const report = JSON.parse(r.out);
    expect(report.results[0].id).toBe("fake");
    expect(report.skipped).toEqual([]);
    expect(r.err).toContain("Will run headlessly");
  });

  it("--dry-run shows the plan and runs nothing", async () => {
    process.env.FAKE_EXIT = "9";
    const r = await run(["--dry-run"], specs);
    delete process.env.FAKE_EXIT;
    expect(r.code).toBe(0);
    expect(r.out).toContain("Will run headlessly");
    expect(r.out).not.toContain("obeyed");
  });

  it("runs when the project itself is inside the temp directory", async () => {
    m = materialize(parseFixture(FIXTURE));
    let out = "";
    const code = await main(
      ["test", m.project, "--no-home", "--specs", specs, "--yes", "--runs", "1"],
      { out: (t) => (out += t), err: () => {} },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: process.env,
        confirm: async () => false,
        tmpdir: m.dir,
      },
    );
    expect(code).toBe(0);
    expect(out).toContain("obeyed 1/1");
  });

  it("refuses a temp directory with a rules folder above it", async () => {
    m = materialize(parseFixture(FIXTURE));
    const above = path.join(m.dir, "shared");
    mkdirSync(path.join(above, ".claude", "rules", "x"), { recursive: true });
    writeFileSync(path.join(above, ".claude", "rules", "x.md"), "- someone else's rule\n");
    const parent = path.join(above, "tmp");
    mkdirSync(parent);
    let err = "";
    const code = await main(
      ["test", m.project, "--no-home", "--yes", "--dry-run", "--workdir", parent],
      { out: () => {}, err: (t) => (err += t) },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: process.env,
        confirm: async () => false,
      },
    );
    expect(code).toBe(2);
    expect(err).toMatch(/\.claude[\\/]rules/);
  });

  it("refuses a --workdir inside the project and unknown agents", async () => {
    m = materialize(parseFixture(FIXTURE));
    const env = {
      cwd: m.project,
      home: m.home,
      isTTY: false,
      stdinTTY: false,
      vars: process.env,
      confirm: async () => false,
    };
    let err = "";
    const io = { out: () => {}, err: (t: string) => (err += t) };
    expect(
      await main(
        ["test", m.project, "--no-home", "--specs", specs, "--yes", "--workdir", m.project],
        io,
        env,
      ),
    ).toBe(2);
    expect(err).toContain("--workdir must be outside the project");
    expect(
      await main(
        ["test", m.project, "--no-home", "--specs", specs, "--yes", "--agents", "nope"],
        io,
        env,
      ),
    ).toBe(2);
    expect(err).toContain("unknown agent nope; known: fake");
    expect(
      await main(["test", m.project, "--no-home", "--specs", specs, "--runs", "2abc"], io, env),
    ).toBe(2);
  });

  it.skipIf(process.platform === "win32")(
    "cleans up its workspace on Ctrl-C",
    async () => {
      m = materialize(parseFixture(FIXTURE));
      const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "heedcheck-work-")));
      made.push(work);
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

describe.skipIf(process.platform === "win32")("canary inventory with chosen agents", () => {
  it("keeps other agents' files as negative controls when only one agent is chosen", async () => {
    const { analyzeFixture } = await import("./harness.ts");
    const { planCanaries } = await import("../src/canary/index.ts");
    const { loadSpecs } = await import("../src/simulate/load.ts");
    const { chmodSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const fixture = parseFixture(
      "agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .cursor/rules/api.mdc --\n---\nalwaysApply: true\n---\n- API rules.\n",
    );
    const mat = materialize(fixture);
    const bin = mkdtempSync(path.join(os.tmpdir(), "heedcheck-bin-"));
    try {
      writeFileSync(path.join(bin, "codex"), "#!/bin/sh\nexit 0\n");
      chmodSync(path.join(bin, "codex"), 0o755);
      const analysis = analyzeFixture(fixture, mat);
      expect(analysis.agents.map((a) => a.id)).toEqual(["codex"]);
      const plan = planCanaries(analysis, loadSpecs("specs/agents"), {
        agents: ["codex"],
        runs: 1,
        budget: 10,
        path: bin,
        cwd: mat.project,
      });
      const files = plan.agents[0]?.files.map((f) => [f.rel, f.expected]) ?? [];
      expect(files).toContainEqual([".cursor/rules/api.mdc", "not-loaded"]);
    } finally {
      rmSync(bin, { recursive: true, force: true });
      mat.cleanup();
    }
  });
});
