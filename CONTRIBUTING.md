# Contributing to heedcheck

Thanks for helping. Agents change how they load instruction files often, so the specs in
`specs/agents/` are where contributions matter most.

## How to contribute

1. **Open or pick an issue.** Use the [issue forms](https://github.com/illiastrelia/heedcheck/issues/new/choose):
   bug report, **spec mismatch** (an agent loaded files differently from what heedcheck says),
   new agent request, or new conflict pattern. Questions and ideas go to
   [Discussions](https://github.com/illiastrelia/heedcheck/discussions); security problems go to
   [private reporting](SECURITY.md), never a public issue.
2. **Find something to work on.** Issues labelled
   [`good first issue`](https://github.com/illiastrelia/heedcheck/labels/good%20first%20issue) are
   small and self-contained; [`help wanted`](https://github.com/illiastrelia/heedcheck/labels/help%20wanted)
   ones need more context. Labels also say what an issue touches: `spec` and `agent:<name>`
   (`agent:claude-code`, `agent:codex`, `agent:gemini-cli`, `agent:cursor`, `agent:grok-cli`,
   `agent:copilot-cli`), `spec-mismatch`, `check`, `conflict-pattern`, `fix`, `bug`, `docs`.
3. **A good first contribution: settle an ambiguous rule.** Each `docs/research/<agent>.md` ends
   with an "Ambiguous" list (Grok CLI's notes are in `cursor.md`): places where the agent's docs are unclear and the spec had to pick a
   model. Find an official doc or changelog entry that settles one, then update the research note
   and the spec rule (`source` + `checked`) with a fixture that proves it. Checking a rule against
   a real installed agent (see `.claude/skills/verify-agent-behavior/SKILL.md`) is useful too:
   report what you saw with the spec mismatch form.
4. **Send a pull request** from a branch in your fork. `main` is protected: every change lands
   through a pull request with green CI and an approving review from the maintainer (the code
   owner in [CODEOWNERS](.github/CODEOWNERS)); pushing after the approval needs a new one. Fill
   in the checklist in the [PR template](.github/pull_request_template.md), and run the checks in
   [Setup](#setup) first.
   If you changed output on purpose, run `UPDATE_GOLDEN=1 npm test` and read the golden diff
   before committing it.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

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

## Releases

Maintainers publish releases from GitHub Actions; see [docs/releasing.md](docs/releasing.md).
