import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/main.ts";
import { materialize, parseFixture } from "./harness.ts";

async function run(name: string, args: string[]) {
  const fixture = parseFixture(readFileSync(`test/fixtures/${name}.txt`, "utf8"));
  const m = materialize(fixture);
  let out = "";
  let err = "";
  try {
    const code = await main(
      [path.join(m.project, fixture.launch), "--no-color", ...args],
      { out: (t) => (out += t), err: (t) => (err += t) },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: {},
        confirm: async () => false,
      },
    );
    return { code, out, err, home: m.home, dir: m.dir };
  } finally {
    m.cleanup();
  }
}

describe("--ci", () => {
  it("exits 1 when there is an error", async () => {
    const r = await run("basic", ["--ci"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("1 problem at error or worse");
  });

  it("exits 0 with only warnings, 1 with --fail-on warning, 0 with never", async () => {
    expect((await run("duplicates", ["--ci"])).code).toBe(0);
    expect((await run("duplicates", ["--ci", "--fail-on", "warning"])).code).toBe(1);
    expect((await run("basic", ["--ci", "--fail-on", "never"])).code).toBe(0);
  });

  it("leaves out home unless --home is given", async () => {
    expect((await run("home", ["--ci"])).out).not.toContain("~/");
    expect((await run("home", ["--ci", "--home"])).out).toContain("~/.claude/CLAUDE.md");
  });

  it("the default mode always exits 0", async () => {
    expect((await run("basic", [])).code).toBe(0);
  });

  it("rejects fix in CI and bad option values", async () => {
    expect((await run("basic", ["--format", "xml"])).code).toBe(2);
    expect((await run("basic", ["--ci", "--fail-on", "sometimes"])).code).toBe(2);
    expect((await run("basic", ["--fail-on", "warning"])).err).toContain("only applies with --ci");
    expect((await run("basic", ["--json", "--format", "sarif"])).code).toBe(2);
    expect((await run("basic", ["--ci", "--fail-on", ""])).code).toBe(1);
  });

  it("reads fix or badge after -- as a directory name", async () => {
    const fixture = parseFixture("-- badge/AGENTS.md --\n- Rules.\n");
    const m = materialize(fixture);
    let out = "";
    try {
      const code = await main(
        ["--ci", "--no-color", "--", "badge"],
        { out: (t) => (out += t), err: () => {} },
        {
          cwd: m.project,
          home: m.home,
          isTTY: false,
          stdinTTY: false,
          vars: {},
          confirm: async () => false,
        },
      );
      expect(code).toBe(0);
      expect(out).toContain("heedcheck — badge");
    } finally {
      m.cleanup();
    }
  });

  it("refuses fix with --ci", async () => {
    const fixture = parseFixture(readFileSync("test/fixtures/basic.txt", "utf8"));
    const m = materialize(fixture);
    let err = "";
    try {
      const code = await main(
        ["fix", m.project, "--ci"],
        { out: () => {}, err: (t) => (err += t) },
        {
          cwd: m.project,
          home: m.home,
          isTTY: false,
          stdinTTY: false,
          vars: {},
          confirm: async () => true,
        },
      );
      expect(code).toBe(2);
      expect(err).toContain("fix doesn't run with --ci");
    } finally {
      m.cleanup();
    }
  });

  it("--output creates missing directories and reports write errors with exit 2", async () => {
    const fixture = parseFixture(readFileSync("test/fixtures/basic.txt", "utf8"));
    const m = materialize(fixture);
    try {
      const io = { out: () => {}, err: () => {} };
      const env = {
        cwd: m.dir,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: {},
        confirm: async () => false,
      };
      expect(
        await main([m.project, "--format", "sarif", "--output", "results/x.sarif"], io, env),
      ).toBe(0);
      expect(JSON.parse(readFileSync(path.join(m.dir, "results/x.sarif"), "utf8")).version).toBe(
        "2.1.0",
      );
      let err = "";
      expect(
        await main([m.project, "--output", "."], { out: () => {}, err: (t) => (err += t) }, env),
      ).toBe(2);
      expect(err).toContain("cannot write .");
    } finally {
      m.cleanup();
    }
  });
});

describe("--format sarif", () => {
  it("writes SARIF 2.1.0 with repository-relative paths", async () => {
    const r = await run("basic", ["--format", "sarif"]);
    const sarif = JSON.parse(r.out);
    expect(sarif.version).toBe("2.1.0");
    const results = sarif.runs[0].results;
    expect(results.length).toBeGreaterThan(0);
    const broken = results.find((x: { ruleId: string }) => x.ruleId === "broken-import");
    expect(broken.level).toBe("error");
    expect(broken.locations[0].physicalLocation.artifactLocation.uri).toBe("CLAUDE.md");
    expect(broken.locations[0].physicalLocation.region.startLine).toBe(3);
    for (const x of results) {
      expect(x.locations[0].physicalLocation.artifactLocation.uri).not.toMatch(/^(\.\/|\/|~)/);
    }
  });

  it("uses repository-relative, encoded URIs when path is a subdirectory", async () => {
    const fixture = parseFixture(
      "-- CLAUDE.md --\n@missing-root.md\n-- packages/app/CLAUDE.md --\n@missing-app.md\n-- packages/app/.cursor/rules/my rule#1.mdc --\n---\nglobs: nothing/**\n---\n- x\n",
    );
    const m = materialize(fixture);
    let out = "";
    try {
      await main(
        [path.join(m.project, "packages/app"), "--format", "sarif", "--no-home"],
        { out: (t) => (out += t), err: () => {} },
        {
          cwd: m.project,
          home: m.home,
          isTTY: false,
          stdinTTY: false,
          vars: {},
          confirm: async () => false,
        },
      );
    } finally {
      m.cleanup();
    }
    const results = JSON.parse(out).runs[0].results as {
      ruleId: string;
      message: { text: string };
      locations: { physicalLocation: { artifactLocation: { uri: string } } }[];
    }[];
    const uris = results.map(
      (r) => `${r.ruleId} ${r.locations[0]?.physicalLocation.artifactLocation.uri}`,
    );
    expect(uris).toContain("broken-import CLAUDE.md");
    expect(uris).toContain("broken-import packages/app/CLAUDE.md");
    expect(uris).toContain("dead-glob packages/app/.cursor/rules/my%20rule%231.mdc");
    expect(uris.some((u) => u.endsWith(" ."))).toBe(false);
    const rules = JSON.parse(out).runs[0].tool.driver.rules.map((r: { id: string }) => r.id);
    expect(rules).toEqual([...new Set(results.map((r) => r.ruleId))].sort());
  });

  it("never contains absolute paths, in JSON or SARIF", async () => {
    for (const args of [["--json"], ["--format", "sarif"], ["--json", "--ci", "--home"]]) {
      const r = await run("conflicts-levels", args);
      expect(r.out).not.toContain(r.home);
      expect(r.out).not.toContain(r.dir);
    }
  });
});

describe("badge", () => {
  it("counts agents that get project instructions", async () => {
    const fixture = parseFixture(readFileSync("test/fixtures/duplicates.txt", "utf8"));
    const m = materialize(fixture);
    let out = "";
    await main(
      ["badge", m.project, "--no-home"],
      { out: (t) => (out += t), err: () => {} },
      {
        cwd: m.project,
        home: m.home,
        isTTY: false,
        stdinTTY: false,
        vars: {},
        confirm: async () => false,
      },
    );
    m.cleanup();
    expect(out).toContain("5%2F6%20agents-yellow");
  });
});
