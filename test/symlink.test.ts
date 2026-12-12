import { symlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planFixes } from "../src/fix/index.ts";
import { analyzeFixture, materialize, parseFixture } from "./harness.ts";

describe.skipIf(process.platform === "win32")("symlinked instruction files", () => {
  it("CLAUDE.md → AGENTS.md is one file, not a skipped AGENTS.md", () => {
    const fixture = parseFixture("-- AGENTS.md --\n- Shared rules.\n");
    const m = materialize(fixture);
    try {
      symlinkSync("AGENTS.md", path.join(m.project, "CLAUDE.md"));
      const analysis = analyzeFixture(fixture, m);
      const claude = analysis.agents.find((a) => a.id === "claude-code");
      const agents = claude?.skipped.find((s) => s.file.endsWith("AGENTS.md"));
      expect(agents?.reason).toMatch(/^same file as .*CLAUDE\.md.* \(symlink\)$/);
      expect(planFixes(analysis).fixes.map((f) => f.id)).not.toContain("import-agents-md");
    } finally {
      m.cleanup();
    }
  });
});
