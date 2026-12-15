import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadTopics } from "../src/check/conflicts.ts";
import { analyze } from "../src/check/index.ts";
import { applyFixes, FixWriteError, planFixes } from "../src/fix/index.ts";
import { painter, renderPlan } from "../src/fix/render.ts";
import { loadSpecs } from "../src/simulate/load.ts";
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
      // Not a copy either.
      expect(analysis.findings.some((f) => f.check === "duplicate-file")).toBe(false);
    } finally {
      m.cleanup();
    }
  });

  it("GEMINI.md → AGENTS.md: Gemini CLI gets AGENTS.md's content", () => {
    const fixture = parseFixture("-- AGENTS.md --\n- Shared rules.\n");
    const m = materialize(fixture);
    try {
      symlinkSync("AGENTS.md", path.join(m.project, "GEMINI.md"));
      const analysis = analyzeFixture(fixture, m);
      const gemini = analysis.agents.find((a) => a.id === "gemini-cli");
      const agents = gemini?.skipped.find((s) => s.file.endsWith("AGENTS.md"));
      expect(agents?.reason).toMatch(/^same file as .*GEMINI\.md.* \(symlink\)$/);
      expect(analysis.findings.some((f) => f.check === "no-instructions")).toBe(false);
    } finally {
      m.cleanup();
    }
  });
});

describe.skipIf(process.platform === "win32")("symlinked skill folders", () => {
  const SKILL = "---\nname: deploy\ndescription: Deploy the app\n---\nRun it.\n";
  const linked = (agents: string) =>
    parseFixture(
      `agents: ${agents}\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .agents/skills/deploy/SKILL.md --\n${SKILL}-- .agents/skills/deploy/run.sh --\necho deploy\n`,
    );
  const link = (m: { project: string }) => {
    symlinkSync("../../.agents/skills/deploy", path.join(m.project, ".claude/skills/deploy"));
  };
  const seen = (analysis: ReturnType<typeof analyzeFixture>, id: string) =>
    (analysis.allAgents.find((a) => a.id === id)?.conditional ?? [])
      .filter((f) => f.skill !== undefined)
      .map((f) => path.relative(analysis.project.root, f.file));

  it("agents documented to follow them see the skill through the link", () => {
    const fixture = linked("claude");
    const m = materialize(fixture);
    try {
      mkdirSync(path.join(m.project, ".claude/skills"), { recursive: true });
      link(m);
      const analysis = analyzeFixture(fixture, m);
      expect(seen(analysis, "claude-code")).toEqual([".claude/skills/deploy/SKILL.md"]);
      // Claude Code's copy and Codex CLI's are one folder: no gap, no difference.
      expect(analysis.skillGaps[0]?.missing).toEqual([]);
      expect(analysis.skillGaps[0]?.differs).toEqual([]);
      // Cursor reads .claude/skills too, but nothing says it follows links: only its own copy.
      expect(seen(analysis, "cursor")).toEqual([".agents/skills/deploy/SKILL.md"]);
    } finally {
      m.cleanup();
    }
  });

  it("a link to a different folder with the same name is compared through the link", () => {
    const fixture = parseFixture(
      `agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .agents/skills/deploy/SKILL.md --\n${SKILL}-- shared/deploy/SKILL.md --\n${SKILL.replace("Run it.", "Run it twice.")}`,
    );
    const m = materialize(fixture);
    try {
      mkdirSync(path.join(m.project, ".claude/skills"), { recursive: true });
      symlinkSync("../../shared/deploy", path.join(m.project, ".claude/skills/deploy"));
      const analysis = analyzeFixture(fixture, m);
      const d = analysis.skillGaps[0]?.differs ?? [];
      expect(d.map((x) => [x.name, x.files])).toEqual([["deploy", ["SKILL.md"]]]);
    } finally {
      m.cleanup();
    }
  });
});

describe.skipIf(process.platform === "win32")("fix shares a missing skill", () => {
  const TEXT = `agents: codex
home: false
-- AGENTS.md --
- Rules.
-- .claude/skills/deploy/SKILL.md --
---
name: deploy
description: Deploy the app
---
Run it.
-- .claude/skills/deploy/scripts/run.sh --
echo deploy
`;

  it("moves the folder, links the old place, and git apply does the same", () => {
    const fixture = parseFixture(TEXT);
    const viaFix = materialize(fixture);
    const viaGit = materialize(fixture);
    try {
      const before = analyzeFixture(fixture, viaFix);
      const reanalyze = (p: Parameters<typeof analyze>[1]) =>
        analyze(loadSpecs("specs/agents"), p, loadTopics("specs/agents"), { agents: ["codex"] });
      const plan = planFixes(before, reanalyze);
      expect(plan.fixes.map((f) => f.id)).toEqual(["share-skill"]);
      const patch = renderPlan(plan, before, painter(false));
      applyFixes(plan);

      const diff = patch.slice(
        patch.indexOf("diff --git"),
        patch.indexOf("\nBefore") === -1 ? undefined : patch.indexOf("\nBefore"),
      );
      writeFileSync(path.join(viaGit.dir, "p.diff"), diff);
      const r = spawnSync("git", ["apply", path.join(viaGit.dir, "p.diff")], {
        cwd: viaGit.project,
        encoding: "utf8",
      });
      expect(r.status, r.stderr).toBe(0);

      for (const m of [viaFix, viaGit]) {
        const link = path.join(m.project, ".claude/skills/deploy");
        expect(lstatSync(link).isSymbolicLink()).toBe(true);
        expect(readlinkSync(link)).toBe("../../.agents/skills/deploy");
        expect(
          readFileSync(path.join(m.project, ".agents/skills/deploy/scripts/run.sh"), "utf8"),
        ).toBe("echo deploy\n");
      }
      // Afterwards every agent still has the skill and Codex CLI has nothing left to miss.
      const after = analyzeFixture(fixture, viaFix);
      expect(after.skillGaps[0]?.missing).toEqual([]);
      for (const id of ["claude-code", "cursor", "copilot-cli", "codex"]) {
        const names = after.allAgents.find((x) => x.id === id)?.conditional.map((f) => f.skill);
        expect(names, id).toContain("deploy");
      }
      expect(planFixes(after, reanalyze).fixes).toEqual([]);
    } finally {
      viaFix.cleanup();
      viaGit.cleanup();
    }
  });

  it("doesn't move a skill away from an agent that may not follow links", () => {
    // Grok CLI reads only .grok/skills; nothing says it follows a symlinked skill folder.
    const fixture = parseFixture(`agents: codex
home: false
-- AGENTS.md --
- Rules.
-- .grok/skills/deploy/SKILL.md --
---
name: deploy
description: Deploy the app
---
Run it.
`);
    const m = materialize(fixture);
    try {
      const before = analyzeFixture(fixture, m);
      const plan = planFixes(before, (p) =>
        analyze(loadSpecs("specs/agents"), p, loadTopics("specs/agents"), { agents: ["codex"] }),
      );
      expect(plan.fixes).toEqual([]);
      expect(plan.suggestions.map((s) => s.text).join("\n")).toContain(
        "not moved: Grok CLI would lose it",
      );
    } finally {
      m.cleanup();
    }
  });

  it("refuses to move onto an existing folder", () => {
    const fixture = parseFixture(`${TEXT}-- .agents/skills/deploy/notes.md --\nnot a skill\n`);
    const m = materialize(fixture);
    try {
      const plan = planFixes(analyzeFixture(fixture, m), (p) =>
        analyze(loadSpecs("specs/agents"), p, loadTopics("specs/agents"), { agents: ["codex"] }),
      );
      expect(plan.fixes).toEqual([]);
      expect(plan.suggestions.map((s) => s.text).join("\n")).toContain("already exists");
    } finally {
      m.cleanup();
    }
  });
});

describe.skipIf(process.platform === "win32")("share-skill edge cases", () => {
  const CURSOR_SKILL = `-- AGENTS.md --
- Rules.
-- .cursor/skills/deploy/SKILL.md --
---
name: deploy
description: Deploy the app
---
Run it.
`;
  const plan = (
    fixture: ReturnType<typeof parseFixture>,
    m: ReturnType<typeof materialize>,
    agents: string[],
  ) =>
    planFixes(analyzeFixture(fixture, m), (p) =>
      analyze(loadSpecs("specs/agents"), p, loadTopics("specs/agents"), { agents }),
    );

  it("doesn't leave a link in a gitignored folder", () => {
    const fixture = parseFixture(
      `agents: codex,claude\nhome: false\n-- .gitignore --\n.claude/\n${CURSOR_SKILL}`,
    );
    const m = materialize(fixture);
    try {
      const p = plan(fixture, m, ["codex", "claude-code"]);
      expect(p.fixes).toEqual([]);
      expect(p.suggestions.map((s) => s.text).join("\n")).toContain(
        "would be ignored by .gitignore",
      );
    } finally {
      m.cleanup();
    }
  });

  it("copies the folder where a symlink can't be made, and says so", () => {
    const text = `agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .claude/skills/deploy/SKILL.md --\n---\nname: deploy\ndescription: Deploy\n---\nRun it.\n`;
    const fixture = parseFixture(text);
    const m = materialize(fixture);
    try {
      const p = plan(fixture, m, ["codex"]);
      expect(p.fixes.map((f) => f.id)).toEqual(["share-skill"]);
      const notes: string[] = [];
      applyFixes(p, {
        onNote: (n) => notes.push(n),
        link: () => {
          throw new Error("EPERM: symlinks need Developer Mode");
        },
      });
      const copy = path.join(m.project, ".claude/skills/deploy");
      expect(lstatSync(copy).isDirectory()).toBe(true);
      expect(lstatSync(copy).isSymbolicLink()).toBe(false);
      expect(readFileSync(path.join(copy, "SKILL.md"), "utf8")).toContain("name: deploy");
      expect(notes).toEqual([
        "could not create a symlink at .claude/skills/deploy; copied the skill there instead (keep the copies in sync)",
      ]);
      // Both copies are identical, so nothing is missing or different afterwards.
      const after = analyzeFixture(fixture, m);
      expect(after.skillGaps[0]).toMatchObject({ missing: [], differs: [] });
    } finally {
      m.cleanup();
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "an unwritable folder fails cleanly and changes nothing",
    () => {
      const text = `agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .claude/skills/deploy/SKILL.md --\n---\nname: deploy\ndescription: Deploy\n---\nRun it.\n`;
      const fixture = parseFixture(text);
      const m = materialize(fixture);
      const skills = path.join(m.project, ".claude/skills");
      try {
        const p = plan(fixture, m, ["codex"]);
        chmodSync(skills, 0o555);
        let error: unknown;
        try {
          applyFixes(p);
        } catch (e) {
          error = e;
        }
        expect(error).toBeInstanceOf(FixWriteError);
        expect((error as FixWriteError).reason).toBe("is not writable");
        expect(existsSync(path.join(m.project, ".agents"))).toBe(false);
        expect(existsSync(path.join(skills, "deploy/SKILL.md"))).toBe(true);
      } finally {
        chmodSync(skills, 0o755);
        m.cleanup();
      }
    },
  );

  it("a link into the home directory compares with its target even with home left out", () => {
    const skill = "---\nname: deploy\ndescription: Deploy\n---\nRun it.\n";
    const fixture = parseFixture(
      `agents: codex\nhome: false\ninside-home: true\n-- AGENTS.md --\n- Rules.\n-- .agents/skills/deploy/SKILL.md --\n${skill}-- ~/dotfiles/skills/deploy/SKILL.md --\n${skill}`,
    );
    const m = materialize(fixture);
    try {
      mkdirSync(path.join(m.project, ".claude/skills"), { recursive: true });
      symlinkSync(
        path.join(m.home, "dotfiles/skills/deploy"),
        path.join(m.project, ".claude/skills/deploy"),
      );
      const analysis = analyzeFixture(fixture, m);
      expect(analysis.project.home).toBeNull();
      expect(analysis.skillGaps[0]).toMatchObject({ missing: [], differs: [] });
    } finally {
      m.cleanup();
    }
  });
});

describe.skipIf(process.platform === "win32")(
  "share-skill refuses what the diff can't show",
  () => {
    const SKILL = "---\nname: deploy\ndescription: Deploy\n---\nRun it.\n";
    const base = `agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .claude/skills/deploy/SKILL.md --\n${SKILL}`;
    const notes = (text: string, setup?: (m: ReturnType<typeof materialize>) => void) => {
      const fixture = parseFixture(text);
      const m = materialize(fixture);
      try {
        setup?.(m);
        const plan = planFixes(analyzeFixture(fixture, m), (p) =>
          analyze(loadSpecs("specs/agents"), p, loadTopics("specs/agents"), { agents: ["codex"] }),
        );
        return { fixes: plan.fixes, text: plan.suggestions.map((s) => s.text).join("\n") };
      } finally {
        m.cleanup();
      }
    };

    it("a gitignored folder inside the skill", () => {
      const r = notes(
        `${base}-- .gitignore --\n.claude/skills/deploy/cache/\n-- .claude/skills/deploy/cache/x.bin --\nbinary\n`,
      );
      expect(r.fixes).toEqual([]);
      expect(r.text).toContain("holds files the diff can't show");
    });

    it("a symlink inside the skill", () => {
      const r = notes(`${base}-- .claude/common/run.sh --\necho run\n`, (m) => {
        symlinkSync("../../common/run.sh", path.join(m.project, ".claude/skills/deploy/run.sh"));
      });
      expect(r.fixes).toEqual([]);
      expect(r.text).toContain("holds symlinks or special files");
    });

    it("a file that would land in an ignored folder at the destination", () => {
      const r = notes(
        `${base}-- .gitignore --\n.agents/skills/**/scripts/\n-- .claude/skills/deploy/scripts/run.sh --\necho run\n`,
      );
      expect(r.fixes).toEqual([]);
      expect(r.text).toContain(
        ".agents/skills/deploy/scripts/run.sh would be ignored by .gitignore",
      );
    });
  },
);

describe.skipIf(process.platform === "win32")("one folder under two skill names", () => {
  it("a differently named link without `name:` is its own skill", () => {
    const fixture = parseFixture(
      "agents: codex\nhome: false\n-- AGENTS.md --\n- Rules.\n-- .claude/skills/release/SKILL.md --\n---\ndescription: Cut a release\n---\nTag it.\n",
    );
    const m = materialize(fixture);
    try {
      mkdirSync(path.join(m.project, ".agents/skills"), { recursive: true });
      symlinkSync("../../.claude/skills/release", path.join(m.project, ".agents/skills/deploy"));
      const analysis = analyzeFixture(fixture, m);
      // Codex CLI sees it as "deploy" only; Claude Code's "release" is still missing for Codex.
      expect(analysis.skillGaps[0]?.missing.map((c) => c.name)).toEqual(["release"]);
    } finally {
      m.cleanup();
    }
  });
});
