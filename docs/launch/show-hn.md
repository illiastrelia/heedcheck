# Draft: Show HN post

> For the maintainer to edit and post. Not posted by any agent.

**Title:** Show HN: Heedcheck – see which of your CLAUDE.md/AGENTS.md files each coding agent loads

**URL:** https://github.com/illiastrelia/heedcheck

**Text:**

I kept seeing coding agents ignore instructions I was sure I'd written down, and I couldn't
tell whether the file was never loaded, was shadowed by another one, had a broken import, or was
loaded and ignored. Every agent has its own rules: Claude Code reads AGENTS.md only if there's no
CLAUDE.md, Codex reads AGENTS.md and not CLAUDE.md and stops at 32 KiB, Gemini CLI reads
GEMINI.md by default, Cursor's editor reads .mdc rules while its terminal UI reads .md ones.

heedcheck simulates those rules offline and shows, per agent, which files load at start, which
load on demand (and when), which don't load (and why), and what's broken: imports, globs that
match nothing, files over size limits, instructions that contradict each other. The rules are
YAML specs with a source URL and a "checked" date for every rule, so when an agent changes, the
fix is a small PR.

- `npx heedcheck` – the report (offline, deterministic, nothing leaves your machine)
- `npx heedcheck fix` – shows a diff for the safe fixes (e.g. make CLAUDE.md import AGENTS.md)
  and asks before writing
- `heedcheck --ci` / GitHub Action / SARIF – keeps it from breaking again
- `heedcheck test` – optional: runs your installed agents in a temp copy with canary words to
  check the simulation against reality (in a small smoke test it matched Claude Code and Codex)

I ran it on the 1,000 most-starred GitHub repos: of the 164 that have both CLAUDE.md and
AGENTS.md, 35 keep two different files, so Claude Code never loads the AGENTS.md. Write-up with
the method: https://github.com/illiastrelia/heedcheck/blob/main/docs/launch/analysis.md.

Supports Claude Code, Codex CLI, Gemini CLI, Cursor, Grok CLI and Copilot CLI so far. Adding an
agent is usually a YAML file. Feedback on the specs especially welcome: they're only as good as
the docs they cite.
