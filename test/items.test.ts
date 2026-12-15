import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeServer, jsoncOf } from "../src/simulate/items.ts";
import { analyzeFixture, fixFixture, materialize, parseFixture, runFixture } from "./harness.ts";

describe("config files", () => {
  it("reads JSON with comments and trailing commas, leaving strings alone", () => {
    const data = jsoncOf(`{
      // a comment
      "mcpServers": { "a": { "url": "https://x.test/a//b", "args": ["/* not a comment */",], }, },
      /* block */
    }`);
    expect(data).toEqual({
      mcpServers: { a: { url: "https://x.test/a//b", args: ["/* not a comment */"] } },
    });
  });

  it("describes a server by what it runs, never by its env or headers", () => {
    const run = describeServer({ command: "npx", args: ["-y", "srv"], env: { TOKEN: "s3cret" } });
    expect(run).toEqual({ label: "npx -y srv", compare: 'run ["npx","-y","srv"]' });
    const http = describeServer({
      url: "https://h.test/mcp",
      headers: { Authorization: "Bearer x" },
    });
    expect(http).toEqual({ label: "https://h.test/mcp", compare: "url https://h.test/mcp" });
  });

  it("broken JSON or TOML yields no items and no crash", () => {
    const fixture = parseFixture(
      "agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .mcp.json --\n{ not json\n-- .codex/config.toml --\n[mcp_servers.x\ncommand = 1\n",
    );
    const m = materialize(fixture);
    try {
      const analysis = analyzeFixture(fixture, m);
      expect(analysis.allAgents.flatMap((a) => a.items)).toEqual([]);
    } finally {
      m.cleanup();
    }
  });

  it("no secret from env or headers reaches the text, JSON or fix output", () => {
    const fixture = parseFixture(readFileSync("test/fixtures/items-gaps.txt", "utf8"));
    const m = materialize(fixture);
    try {
      const { text, json } = runFixture(fixture, m);
      const fixed = fixFixture(fixture, m).text;
      for (const out of [text, json, fixed]) {
        expect(out).not.toMatch(/ghp_|lin_secret|Bearer|secretvalue|othersecret/);
      }
    } finally {
      m.cleanup();
    }
  });
});

describe("Codex review fixes (M9)", () => {
  const run = (text: string) => {
    const fixture = parseFixture(text);
    const m = materialize(fixture);
    return { fixture, m };
  };

  it("keeps commas inside JSON strings", () => {
    expect(jsoncOf('{ "a": ["x,}", "y,]",], }')).toEqual({ a: ["x,}", "y,]"] });
  });

  it("writes the home folder as ~ in a hook command", () => {
    const { fixture, m } = run(
      "agents: codex\n-- AGENTS.md --\n- Rules.\n-- .claude/settings.json --\nHOOK\n",
    );
    try {
      const settings = JSON.stringify({
        hooks: {
          PostToolUse: [{ hooks: [{ type: "command", command: `${m.home}/bin/check --all` }] }],
        },
      });
      writeFileSync(path.join(m.project, ".claude/settings.json"), settings);
      const { text, json } = runFixture(fixture, m);
      expect(text).toContain("~/bin/check --all");
      expect(text + json).not.toContain(m.home);
    } finally {
      m.cleanup();
    }
  });

  it("Copilot CLI reads .github/mcp.json only when the folder has no .mcp.json", () => {
    const { fixture, m } = run(`agents: copilot
home: false
-- AGENTS.md --
- Rules.
-- .mcp.json --
{ "mcpServers": { "a": { "command": "a-mcp" } } }
-- .github/mcp.json --
{ "mcpServers": { "b": { "command": "b-mcp" } } }
`);
    try {
      const copilot = analyzeFixture(fixture, m).allAgents.find((a) => a.id === "copilot-cli");
      expect(copilot?.items.filter((i) => i.kind === "mcp").map((i) => i.name)).toEqual(["a"]);
    } finally {
      m.cleanup();
    }
  });

  it("a Codex subagent whose TOML doesn't parse is not a subagent", () => {
    const { fixture, m } = run(`agents: codex
home: false
-- AGENTS.md --
- Rules.
-- .codex/agents/reviewer.toml --
name = "reviewer
-- .claude/agents/reviewer.md --
---
name: reviewer
description: Reviews
---
Review it.
`);
    try {
      const analysis = analyzeFixture(fixture, m);
      const gap = analysis.itemGaps.find((g) => g.kind === "agent");
      expect(gap?.missing.map((c) => c.name)).toEqual(["reviewer"]);
    } finally {
      m.cleanup();
    }
  });

  it("a file a rule imports is not a rule of its own", () => {
    const { fixture, m } = run(`agents: copilot
home: false
-- AGENTS.md --
- Rules.
-- shared.md --
- Shared conventions for every agent.
-- .claude/rules/style.md --
@../../shared.md
-- .github/copilot-instructions.md --
@shared.md
`);
    try {
      const analysis = analyzeFixture(fixture, m);
      const gap = analysis.itemGaps.find((g) => g.kind === "rule");
      expect(gap?.missing.map((c) => c.name)).not.toContain("shared");
    } finally {
      m.cleanup();
    }
  });
});
