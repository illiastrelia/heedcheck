# Contributing to heedcheck

Thanks for helping. Agents change how they load instruction files often, so the specs in
`specs/agents/` are where contributions matter most.

## Setup

```bash
npm install
npm run typecheck && npm run lint && npm test
npm run dev -- --help        # run the CLI from source
```

Node.js 22.18 or newer is required.

## Adding or updating an agent spec

Each agent product surface has one file, `specs/agents/<agent>.yaml`, validated against
`specs/schema.json`. A spec is a list of **rules**; each rule uses one named behaviour built into
core (for example `walk-parents`, `glob-scoped`, `skip-if-sibling-exists`).

1. **Find the source.** Use the agent's official documentation or changelog. Blog posts, issues and
   your own observations are not sources on their own (but an observation from the
   `verify-agent-behavior` skill is a good reason to open an issue).
2. **Cite it.** Every rule needs `source` (URL) and `checked` (the date you read it, `YYYY-MM-DD`).
   Add `since:` if the docs say when the behaviour changed.
3. **Prove it.** Add a fixture `test/fixtures/<scenario>.txt` (format in `test/harness.ts`) that exercises the rule, with a
   golden expected output.
4. **Status.** A spec is `status: verified` only when every rule has a source and a checked date.
5. **New behaviour?** If no existing behaviour can express the rule, the change needs a small core
   addition in `src/simulate/` plus the spec. Say so in the PR description.

Research notes per agent are in `docs/research/`. Agents working on this repo can follow `.claude/skills/add-agent-spec/SKILL.md`, which is the same
process step by step.

## Adding a check

Fixture first, then the golden output, then the implementation in `src/check/`, then a line in the
README check list. See `.claude/skills/add-check/SKILL.md`.

## Adding a conflict pattern

Conflict topics live in `specs/conflicts.yaml` (validated by `specs/conflicts.schema.json`).
Each topic has values, and each value has case-insensitive regular expressions matched against
single prose lines. Put the value word in a named group `(?<v>...)` so a negation right before
it ("not tabs", "never run `npm install`") cancels the match. Fenced code, HTML comments and
lines that name two values of one topic are ignored. Add a
positive case to `test/fixtures/conflicts-positive.txt` and a look-alike that must not match to
`test/fixtures/conflicts-negative.txt`. Prefer missing a conflict over a false alarm.

## Rules that PRs must keep

- The default and `--ci` modes stay deterministic and offline.
- No file contents are sent to any network service outside `test` and `--deep`.
- `fix` always shows a diff before writing.
- Output paths are POSIX-style on every OS; home paths are shown as `~/…`.

## Commits

[Conventional commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `spec:`,
`test:`, `chore:`, … Use `spec(<agent>):` for spec changes, for example `spec(codex): add nested
AGENTS.md rule`.
