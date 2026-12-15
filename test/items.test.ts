import { readFileSync } from "node:fs";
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
