import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/main.ts";
import { materialize, parseFixture } from "./harness.ts";

const SKILLS = `
-- AGENTS.md --
- Use pnpm.
-- .claude/skills/deploy/SKILL.md --
---
name: deploy
description: Deploy the app
---
Run the deploy script.
`;

async function run(fixtureText: string, args: string[]) {
  const fixture = parseFixture(fixtureText);
  const m = materialize(fixture);
  let out = "";
  let err = "";
  try {
    const code = await main(
      [m.project, "--no-color", "--no-home", ...args],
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
    return { code, out, err };
  } finally {
    m.cleanup();
  }
}

describe("choosing agents", () => {
  it("--agents narrows the report and shows the skills the agent misses", async () => {
    const r = await run(SKILLS, ["--agents", "codex"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Codex CLI · OpenAI");
    expect(r.out).not.toContain("Claude Code · Anthropic");
    expect(r.out).toContain("Skills Codex CLI doesn't get");
    expect(r.out).toMatch(/✗ deploy +\.\/\.claude\/skills\/deploy/);
  });

  it("accepts everyday names and any case", async () => {
    for (const name of ["chatgpt", "OpenAI", "codex-cli"]) {
      const r = await run(SKILLS, ["--agents", name]);
      expect(r.code, name).toBe(0);
      expect(r.out, name).toContain("Skills Codex CLI doesn't get");
    }
    const two = await run(SKILLS, ["--agents", "claude, gemini"]);
    expect(two.out).toContain("Skills Claude Code doesn't get");
    expect(two.out).toContain("Skills Gemini CLI doesn't get");
  });

  it("rejects an unknown agent and lists the known ones", async () => {
    const r = await run(SKILLS, ["--agents", "codex,windsurf"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("--agents: unknown agent windsurf; known: claude-code, codex");
    expect(r.err).toContain("also: chatgpt");
  });

  it("reads the choice from .heedcheck.json, and --agents overrides it", async () => {
    const config = `${SKILLS}-- .heedcheck.json --\n{ "agents": ["cursor"] }\n`;
    const fromFile = await run(config, []);
    expect(fromFile.out).toContain("Skills Cursor doesn't get");
    expect(fromFile.out).not.toContain("Codex CLI");
    const overridden = await run(config, ["--agents", "codex"]);
    expect(overridden.out).toContain("Skills Codex CLI doesn't get");
    expect(overridden.out).not.toContain("Skills Cursor");
  });

  it("refuses a broken .heedcheck.json instead of ignoring it", async () => {
    const cases: [string, string][] = [
      ["{ agents: [] ", "is not valid JSON"],
      ['["codex"]', "must be a JSON object"],
      ['{ "agent": ["codex"] }', 'unknown key agent; only "agents"'],
      ['{ "agents": "codex" }', '"agents" must be a list'],
      ['{ "agents": ["codx"] }', ".heedcheck.json: unknown agent codx"],
      ['{ "agents": [] }', ".heedcheck.json: no agents given"],
      ['{ "$schema": 5, "agents": ["codex"] }', '"$schema" must be a string'],
    ];
    for (const [json, message] of cases) {
      const r = await run(`${SKILLS}-- .heedcheck.json --\n${json}\n`, []);
      expect(r.code, json).toBe(2);
      expect(r.err, json).toContain(message);
    }
  });

  it("accepts a .heedcheck.json saved with a byte-order mark", async () => {
    const r = await run(`${SKILLS}-- .heedcheck.json --\n\uFEFF{ "agents": ["codex"] }\n`, []);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Skills Codex CLI doesn't get");
  });

  it("a .heedcheck.json without agents changes nothing", async () => {
    const plain = await run(SKILLS, []);
    const empty = await run(`${SKILLS}-- .heedcheck.json --\n{}\n`, []);
    expect(empty.code).toBe(0);
    expect(empty.out).toBe(plain.out);
  });

  it("--ci exits by the chosen agents' findings only", async () => {
    // Gemini CLI gets no instructions (a warning about Gemini); deploy is missing for Codex.
    const gemini = await run(SKILLS, ["--ci", "--fail-on", "warning", "--agents", "gemini"]);
    expect(gemini.code).toBe(1);
    const claude = await run(SKILLS, ["--ci", "--fail-on", "warning", "--agents", "claude"]);
    expect(claude.code).toBe(0);
    const codex = await run(SKILLS, ["--ci", "--fail-on", "warning", "--agents", "codex"]);
    expect(codex.code).toBe(1);
    expect(codex.err).toContain("1 problem at warning or worse");
  });

  it("JSON carries the choice and the gaps; without a choice it doesn't", async () => {
    const chosen = JSON.parse((await run(SKILLS, ["--json", "--agents", "codex"])).out);
    expect(chosen.selected).toEqual(["codex"]);
    expect(chosen.agents.map((a: { id: string }) => a.id)).toEqual(["codex"]);
    expect(chosen.skillGaps).toEqual([
      {
        agent: "codex",
        missing: [
          {
            name: "deploy",
            path: "./.claude/skills/deploy",
            seenBy: ["claude-code", "cursor", "copilot-cli"],
          },
        ],
        differs: [],
      },
    ]);
    const all = JSON.parse((await run(SKILLS, ["--json"])).out);
    expect(all.selected).toBeUndefined();
    expect(all.skillGaps).toBeUndefined();
  });

  it("the paths in the gaps never leak the home directory", async () => {
    const text = `${SKILLS}-- ~/.cursor/skills/notes/SKILL.md --\n---\nname: notes\ndescription: Notes\n---\nx\n`;
    const fixture = parseFixture(text);
    const m = materialize(fixture);
    let out = "";
    try {
      await main(
        [m.project, "--json", "--agents", "codex"],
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
    expect(out).toContain('"path": "~/.cursor/skills/notes"');
    expect(out).not.toContain(m.home);
    expect(out).not.toContain(path.dirname(m.home));
  });
});
