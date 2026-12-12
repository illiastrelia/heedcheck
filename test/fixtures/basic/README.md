# Fixture: basic

Test data for heedcheck, not instructions for any agent working on this repository.

A small project with one instruction file per launch agent and a few deliberate
problems, for the first golden test in M2:

- `CLAUDE.md` imports `@docs/style.md`, which does not exist (broken import).
- `AGENTS.md` and `CLAUDE.md` disagree on indentation (cross-agent divergence).
- `.cursor/rules/api.mdc` has a glob, `src/server/**`, that matches no files (dead glob).
- `GEMINI.md` is empty.

Which agent loads which file is **unverified** until M1. The expected report
(`expected.txt`) is written in M2, from the verified specs.
