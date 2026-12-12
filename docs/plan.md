# heedcheck project plan

Work one milestone per session, in order. Each milestone below is meant to be picked up from this
file alone, together with [design.md](design.md) and [AGENTS.md](../AGENTS.md). Tick tasks as they
land; when a milestone is done, note the date next to its title.

Ground rules for every milestone:

- The default and `--ci` modes stay deterministic and offline.
- Check a library's current docs and version before adding it.
- Ask the user before any outward action: creating the GitHub repo, pushing, publishing to npm,
  posting anywhere.

---

## M0 — Bootstrap (done 2026-12-12)

**Goal:** a repository that builds, tests and documents itself, with a running "hello" CLI and no
features.

- [x] Check the name: `agentlint` is taken on npm and GitHub; the user chose `heedcheck`
- [x] Public repository: https://github.com/illiastrelia/heedcheck (created 2026-12-12)
- [x] Skeleton: `src/` pipeline modules, `specs/`, `test/`, `skills/`, `docs/`
- [x] Tooling: TypeScript 7 typecheck, Biome lint, Vitest, esbuild bundle
- [x] `package.json` scripts: `build`, `dev`, `test`, `typecheck`, `lint`
- [x] CI workflow: Linux, macOS, Windows × Node 22, 26
- [x] Placeholder `specs/schema.json` and five `status: unverified` spec stubs
- [x] One fixture repo (`test/fixtures/basic`) and a CLI smoke test
- [x] `AGENTS.md`, `CLAUDE.md` (`@AGENTS.md`), README, CONTRIBUTING, LICENSE
- [x] Skills: `add-agent-spec`, `verify-agent-behavior`, `add-check`, user-facing `heedcheck`
- [x] `docs/design.md`, `docs/plan.md`

**Done when:**

- `build`, `typecheck`, `lint` and `test` all pass locally, and `npx .` prints the version. ✓
- GitHub CI runs on the public repository. ✓

---

## M1 — Agent specs, researched and verified

**Goal:** for every launch agent, a spec whose every rule is backed by an official source, and a
schema that can express all of them.

- [ ] For each of Claude Code, Codex CLI, Gemini CLI, Cursor (project files only) and GitHub
      Copilot, collect from official docs and changelogs:
  - [ ] instruction file names and the scopes each is read from (home, parents, project, subdirs)
  - [ ] precedence and shadowing; conditions such as "reads X only when …"
  - [ ] import / include syntax
  - [ ] how skills and rules are discovered and selected
  - [ ] what loads at session start versus on demand, and each on-demand trigger
  - [ ] which product surfaces of the same agent differ (split the spec if it matters)
- [ ] Answer every item in each spec's `research:` list
- [ ] Every rule gets `source` (URL) and `checked` (date); `since:` where the docs give one
- [ ] Finalise `specs/schema.json`, redesigning the M0 placeholder as needed, including the closed
      list of named behaviours
- [ ] Validate all specs against the schema in CI (choose and justify a validator / YAML parser)
- [ ] One fixture repo per tricky rule under `test/fixtures/`
- [ ] Resolve design open question 7 (where non-Claude agents discover skills) and update
      AGENTS.md if needed
- [ ] Update `docs/design.md`: move answered open questions into the design

**Done when:** every launch spec is `status: verified`, and schema validation runs in CI.

---

## M2 — Static core

**Goal:** `heedcheck [path]` prints a correct, screenshot-sized report per agent.

- [ ] Choose runtime libraries after checking current docs: YAML, frontmatter, Markdown
      (mdast/remark family), glob, terminal colors, approximate tokenizer; measure startup cost
- [ ] `discover`: walk `cwd`, parents up to the git root, and `home`; both injected
- [ ] `parse`: Markdown structure, frontmatter, imports; resolve import targets
- [ ] `simulate`: implement the named behaviours; per agent produce the start set, conditional
      group (with triggers) and unreachable files (with reasons)
- [ ] `--from <dir>` to simulate launching in a monorepo package
- [ ] `--home` / `--no-home`; user-level files shown in a separate block with `~/`
- [ ] `--specs <dir>` override for local spec testing
- [ ] Checks: load set per agent, shadowed and ignored files, broken imports, dead globs, empty and
      duplicate files, cross-agent coverage gaps, approximate tokens (≈)
- [ ] `report`: colored terminal tree and `--json`; POSIX paths on every OS; stable ordering
- [ ] Golden tests for every fixture, terminal and JSON, including `test/fixtures/basic`
- [ ] A medium-sized benchmark fixture and a timing check
- [ ] README check list updated per shipped check

**Done when:**

- golden tests pass on all fixtures, on Linux, macOS and Windows;
- a medium repo runs in under 1 s;
- the output fits a single screenshot for a typical repo.

---

## M3 — Conflicts

**Goal:** catch contradictory instructions that an agent receives, and different instructions that
different agents receive.

- [ ] Pick the first patterns (design open question 2): indentation, package manager, test command,
      language and style
- [ ] A small, extensible pattern-rule format (documented in CONTRIBUTING)
- [ ] Conflict findings within one agent's load set (start set plus conditional group)
- [ ] Cross-agent divergence warnings, reported separately
- [ ] Fixtures with positive and negative cases for each pattern

**Done when:** each pattern has fixtures with both positive and negative cases.

---

## M4 — `fix`

**Goal:** `heedcheck fix` repairs what it safely can, never without showing the change first.

- [ ] Fix-provider interface per finding type
- [ ] Providers: add `@AGENTS.md` to `CLAUDE.md` (or the verified equivalent); repair a broken
      import path; flag a dead glob with suggested matches
- [ ] Unified diff preview; interactive confirmation; `--yes` to skip it
- [ ] Re-run the report after writing and print a before → after summary
- [ ] Never write in `--ci` mode

**Done when:** every fix is idempotent and covered by a fixture test.

---

## M5 — CI and distribution

**Goal:** heedcheck runs in other people's CI, and is installable with `npx`.

- [ ] `--ci`: exit codes, configurable thresholds, home directories excluded by default
- [ ] `--json` stable schema; optional SARIF output (design open question 4)
- [ ] GitHub Action wrapping `--ci`
- [ ] README badge ("AGENTS.md ✓ N agents")
- [ ] Ship `skills/heedcheck/SKILL.md` and `specs/` in the npm package; remove `"private": true`
- [ ] `npm publish --dry-run` and review the package contents
- [ ] Publish only after the user approves (and after the user has created the GitHub repo)

**Done when:** the Action runs on this repo itself.

---

## M6 — `heedcheck test` (canary compliance)

**Goal:** an optional command that checks, with the user's own agents, that instructions are both
loaded and obeyed.

- [ ] Detect which launch agents are installed; run only those
- [ ] Headless runner per agent, using each agent's documented non-interactive mode
- [ ] Canary rules with deterministic checks (string or file), no LLM judge
- [ ] N runs per agent with a pass-rate interval
- [ ] Cost estimate up front and `--budget` cap (design open question 5)
- [ ] Guaranteed file restoration, including on Ctrl-C and crashes
- [ ] Spec-mismatch detection: simulation says a file loads but the agent didn't see it
- [ ] macOS and Linux first; Windows best-effort

**Done when:** it runs safely on a fixture for at least 2 agents, and files are restored even on
Ctrl-C.

---

## M7 — Launch

**Goal:** a release people can find, trust and try in one minute.

- [ ] README with a demo GIF or SVG recording
- [ ] Run heedcheck on a sample of popular public repos that ship AGENTS.md or CLAUDE.md
- [ ] Analysis post ("X% of … never load …") using start-set numbers, verified numbers only
- [ ] Show HN draft, for the user to post
- [ ] Release notes

**Done when:** the user approves the post and the release.

---

## Later

- More agents through spec files alone (OpenCode, Aider, Windsurf, …)
- Monorepo matrix across every package
- `--deep` semantic conflicts (explicitly opt-in, LLM-assisted)
- A repobench-style benchmark reusing the M6 runner
