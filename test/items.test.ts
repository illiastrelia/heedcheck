import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { jsoncOf, maskSecrets, serverKey } from "../src/simulate/items.ts";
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

  it("compares a server by what it runs, never by its env or headers", () => {
    expect(serverKey({ command: "npx", args: ["-y", "srv"], env: { TOKEN: "s3cret" } })).toBe(
      'run ["npx","-y","srv"]',
    );
    expect(serverKey({ url: "https://h.test/mcp", headers: { Authorization: "Bearer x" } })).toBe(
      "url https://h.test/mcp",
    );
  });

  it("masks credentials in hook commands", () => {
    expect(maskSecrets("curl -s -H 'Authorization: Bearer abc.def' https://x.test/h?key=1")).toBe(
      "curl -s -H 'Authorization: Bearer ***' https://x.test/h?***",
    );
    expect(maskSecrets("deploy --token=abc123 --api-key xyz --verbose")).toBe(
      "deploy --token=*** --api-key *** --verbose",
    );
    expect(maskSecrets("GITHUB_TOKEN=ghp_1 npm run x")).toBe("GITHUB_TOKEN=*** npm run x");
    expect(maskSecrets("git push https://user:pw@host.test/r.git")).toBe(
      "git push https://***@host.test/r.git",
    );
    expect(maskSecrets("pnpm lint --fix")).toBe("pnpm lint --fix");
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

describe("M9 review fixes", () => {
  const analyze = (text: string) => {
    const fixture = parseFixture(text);
    const m = materialize(fixture);
    try {
      return analyzeFixture(fixture, m);
    } finally {
      m.cleanup();
    }
  };
  const gap = (a: ReturnType<typeof analyzeFixture>, kind: string) =>
    a.itemGaps.find((g) => g.kind === kind);

  it("Claude Code skips a subagent file without name and description", () => {
    const a = analyze(
      "agents: codex\nhome: false\n-- AGENTS.md --\n- R.\n-- .claude/agents/README.md --\nHow to write subagents.\n",
    );
    expect(a.allAgents.find((x) => x.id === "claude-code")?.items).toEqual([]);
    // Cursor and Copilot CLI name subagents after the file and require no keys: they count it.
    expect(gap(a, "agent")?.missing.map((c) => c.seenBy)).toEqual([["cursor", "copilot-cli"]]);
  });

  it("Cursor still names a subagent after its file", () => {
    const a = analyze(
      "agents: codex\nhome: false\n-- AGENTS.md --\n- R.\n-- .cursor/agents/helper.md --\nHelp.\n",
    );
    expect(gap(a, "agent")?.missing.map((c) => c.name)).toEqual(["helper"]);
  });

  it("Copilot CLI: a user agent wins over a project one with the same id", () => {
    const fixture = parseFixture(
      "agents: copilot\n-- AGENTS.md --\n- R.\n-- .claude/agents/x.md --\n---\nname: x\ndescription: d\n---\nBody A\n-- ~/.copilot/agents/x.md --\n---\nname: x\ndescription: d\n---\nBody B\n",
    );
    const m = materialize(fixture);
    try {
      const a = analyzeFixture(fixture, m);
      const copilot = a.allAgents.find((x) => x.id === "copilot-cli");
      expect(copilot?.items.find((i) => i.name === "x")?.compare).toBe("Body B");
      expect(gap(a, "agent")?.differs.map((d) => d.name)).toEqual(["x"]);
    } finally {
      m.cleanup();
    }
  });

  it("one file read under two names is not missing for an agent that reads it", () => {
    const text = `home: false
-- AGENTS.md --
- R.
-- .claude/agents/code-review.md --
---
name: reviewer
description: Reviews
---
Review.
`;
    const copilot = analyze(`agents: copilot\n${text}`);
    expect(gap(copilot, "agent")?.missing).toEqual([]);
    const claude = analyze(`agents: claude\n${text}`);
    expect(gap(claude, "agent")?.missing).toEqual([]);
    const codex = analyze(`agents: codex\n${text}`);
    expect(gap(codex, "agent")?.missing.length).toBe(1);
  });

  it("rules with one file name in two folders stay apart", () => {
    const rule = "---\nalwaysApply: true\n---\n- Style.\n";
    const a = analyze(
      `agents: codex\nhome: false\n-- AGENTS.md --\n- R.\n-- .cursor/rules/a/style.mdc --\n${rule}-- .cursor/rules/b/style.mdc --\n${rule}`,
    );
    expect(gap(a, "rule")?.missing.map((c) => c.name)).toEqual(["a/style", "b/style"]);
  });

  it("a hook on two events is listed per event", () => {
    const a = analyze(
      'agents: codex\nhome: false\n-- AGENTS.md --\n- R.\n-- .claude/settings.json --\n{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "pnpm lint" }] }], "PostToolUse": [{ "hooks": [{ "type": "command", "command": "pnpm lint" }] }] } }\n',
    );
    const claude = a.allAgents.find((x) => x.id === "claude-code");
    expect(claude?.items.map((i) => i.label).sort()).toEqual(["PostToolUse", "Stop"]);
  });

  it("an unreadable config is reported, and items are only read with --agents", () => {
    const text = "-- AGENTS.md --\n- R.\n-- .mcp.json --\n{ broken\n";
    const chosen = analyze(`agents: claude\nhome: false\n${text}`);
    expect(chosen.findings.map((f) => f.check)).toContain("unreadable-config");
    const all = analyze(`home: false\n${text}`);
    expect(all.allAgents.every((x) => x.items.length === 0)).toBe(true);
    expect(all.findings.map((f) => f.check)).not.toContain("unreadable-config");
  });

  it("no secret reaches any output: hook tokens, args, URL queries, SARIF", async () => {
    const { renderSarif } = await import("../src/report/sarif.ts");
    const fixture = parseFixture(`agents: codex
home: false
-- AGENTS.md --
- R.
-- .mcp.json --
{ "mcpServers": { "a": { "command": "srv", "args": ["--token", "ARGSECRET1"] }, "b": { "url": "https://h.test/mcp?key=URLSECRET2" } } }
-- .claude/settings.json --
{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "curl -H 'Authorization: Bearer HOOKSECRET3' https://x.test/h" }] }] } }
`);
    const m = materialize(fixture);
    try {
      const { text, json, analysis } = runFixture(fixture, m);
      const sarif = renderSarif(analysis, { base: m.project });
      const fixed = fixFixture(fixture, m).text;
      for (const out of [text, json, sarif, fixed]) {
        expect(out).not.toMatch(/ARGSECRET1|URLSECRET2|HOOKSECRET3/);
      }
      expect(text).toContain("Bearer ***");
    } finally {
      m.cleanup();
    }
  });
});
