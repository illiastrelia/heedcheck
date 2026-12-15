---
name: heedcheck
description: Check which instruction files (CLAUDE.md, AGENTS.md, GEMINI.md, Cursor rules, Copilot instructions, skills) each coding agent actually loads in this project, and find broken imports, shadowed files and conflicting rules. Use when instructions seem to be ignored, or after creating or editing any agent instruction file.
---

# heedcheck

heedcheck simulates how each coding agent loads instruction files, offline and without sending
anything anywhere, and reports what each agent actually receives.

## When to use

- The user says an agent ignored an instruction, or you notice you're missing context you were
  told about.
- You or the user created, moved, renamed or edited an instruction file or a skill.

## Steps

1. Run `npx heedcheck` in the directory the agent is launched from. In a monorepo package, use
   `npx heedcheck --from <package-dir>` to simulate launching there.
2. Read the report. Per agent it lists the files loaded at start (✓), files loaded only on demand,
   files that are not loaded (✗) with the reason, and problems (⚠) such as broken imports, globs
   that match nothing, and rules that conflict.
3. Explain the relevant findings to the user in plain words, especially any file they expected to
   be loaded that isn't.
4. If there are fixable findings, propose `npx heedcheck fix`. It prints a diff and asks before
   changing anything. Don't pass `--yes` unless the user asks you to.

If you know which agent you are (Claude Code, Codex CLI, Gemini CLI, Cursor, Copilot CLI, Grok
CLI), add `--agents <name>` (`claude`, `codex`, `gemini`, `cursor`, `copilot`, `grok`) unless the
project has a `.heedcheck.json`: the report then covers only that agent and lists the skills other
agents get that you don't ("Skills … doesn't get"), and the same for rules, subagents, MCP
servers and hooks, which explains tools or conventions you were told about but can't find.

For machine-readable output use `npx heedcheck --json`. In CI, `npx heedcheck --ci` exits 1 on
errors (`--fail-on warning` to be stricter) and leaves your home directory out.
