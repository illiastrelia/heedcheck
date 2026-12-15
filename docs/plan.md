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

## M1 — Agent specs, researched and verified (done 2026-12-12)

**Goal:** for every launch agent, a spec whose every rule is backed by an official source, and a
schema that can express all of them.

- [x] Research each launch agent from official docs and changelogs (notes in `docs/research/`)
  - [x] instruction file names and scopes; precedence and shadowing; conditions
  - [x] import / include syntax; skills and rules discovery
  - [x] start versus on demand, with triggers
  - [x] product surfaces: Cursor is now Grok Build and its editor and terminal load different
        files, so it is split into `cursor` (Agents Window) and `grok-cli` (Terminal UI). Copilot
        is modelled as `copilot-cli`, its best-documented surface
- [x] Every rule has `source` and `checked`; `since:` where the docs give one
- [x] `specs/schema.json` v1 with a closed set of six behaviours: `files`, `on-demand-subdir`,
      `rules-dir`, `skills`, `import-syntax`, `size-limit`
- [x] Specs validated against the schema in CI (`test/specs.test.ts`, Ajv, dev dependency only)
- [x] Design open question 7 answered: skill directories are per agent and recorded in each spec
- [ ] One fixture repo per tricky rule: moved to M2, where golden output exists to pin them

**Done when:** every launch spec is `status: verified`, and schema validation runs in CI. ✓

---

## M2 — Static core (done 2026-12-12)

**Goal:** `heedcheck [path]` prints a correct, screenshot-sized report per agent.

- [x] Libraries: `yaml`, `picomatch`, `ignore` (zero transitive dependencies; bundled into
      `dist/cli.js` and kept in `devDependencies` since 0.1.1)
- [x] `discover`: walk cwd, parents up to the git root (or filesystem), and home; all injected;
      .gitignore-aware; `--no-home` hides home files from parent walks too
- [x] `parse`: frontmatter, code-aware Markdown scanning, `@path` imports
- [x] `simulate`: the six behaviours; per agent the start set, conditional group (with triggers)
      and not-loaded files (with reasons)
- [x] `--from <dir>`, `--home` / `--no-home`, `--specs <dir>`, `--verbose`, `--no-color`
- [x] Checks: broken / too-deep / unsupported imports, dead globs, missing `applyTo`, empty and
      duplicate files, empty overrides, truncation, file size, deprecated files, skills without
      descriptions, agents without project instructions, unreachable files, ≈ tokens
- [x] `report`: colored terminal tree and `--json`; POSIX paths; stable ordering
- [x] 17 golden fixtures (`test/fixtures/*.txt`), terminal and JSON, each run twice for
      determinism; one per tricky spec rule
- [x] Performance test: 10,000-file repo in ~125 ms
- [x] README check list

**Done when:**

- golden tests pass on all fixtures, on Linux, macOS and Windows; (CI)
- a medium repo runs in under 1 s; ✓
- the output fits a single screenshot for a typical repo. ✓

---

## M3 — Conflicts (done 2026-12-12)

**Goal:** catch contradictory instructions that an agent receives, and different instructions that
different agents receive.

- [x] First patterns: indentation, JavaScript package manager, Python package manager, test
      runner, string quotes, semicolons
- [x] Extensible pattern format: `specs/conflicts.yaml` + `specs/conflicts.schema.json`,
      documented in CONTRIBUTING
- [x] Conflict findings within one agent's start set (on-demand files are scoped overrides)
- [x] Cross-agent divergence warnings, reported separately
- [x] Fixtures `conflicts-positive`, `conflicts-more` and `conflicts-negative` (negation, fenced
      code, scoped files), covering every topic

**Done when:** each pattern has fixtures with both positive and negative cases. ✓

---

## M4 — `fix` (done 2026-12-12)

**Goal:** `heedcheck fix` repairs what it safely can, never without showing the change first.

- [x] Fix-provider planning on an in-memory overlay (`src/fix/index.ts`), so fixes compose
- [x] Providers: import AGENTS.md from CLAUDE.md; move a lone CLAUDE.md to AGENTS.md; create
      GEMINI.md importing it; replace copies with imports; repair a broken import (one match);
      migrate `.cursorrules`; delete an empty override
- [x] Suggestions (no edit): dead globs with nearby directories, missing `applyTo`, ambiguous
      or missing imports, imports too deep
- [x] Unified diff preview (`src/fix/diff.ts`, no dependency); confirmation; `--yes`;
      `--dry-run`; refuses without a terminal unless `--yes`
- [x] Re-run after writing and print before → after (problem counts, tokens per agent)
- [x] Never writes outside the project root, through a symlink, or into home (when home is a git
      repo, only inside the launch directory); checked when planning and again when writing
- [x] Each fix is re-simulated on top of the accepted ones and skipped if any agent would lose a
      loaded file or gain a structural problem; repairs run before moves and prepends
- [x] Keeps CRLF; writes nothing if a file changed during the prompt; diff verified with
      `git apply` on 200 generated pairs, including files without a final newline
- [x] `fix` is not part of `--ci` (M5 keeps `--ci` read-only)

**Done when:** every fix is idempotent and covered by a fixture test. ✓ (every golden fixture
has an `.expected.fix.txt`; applying the plan and planning again yields no fixes)

---

## M5 — CI and distribution (done 2026-12-12, publish pending approval)

**Goal:** heedcheck runs in other people's CI, and is installable with `npx`.

- [x] `--ci`: exit codes (0 ok, 1 problems, 2 usage), `--fail-on error|warning|info|never`, home
      excluded unless `--home`
- [x] `--format json|sarif`, `--output <file>`; SARIF 2.1.0 with repository-relative paths
- [x] GitHub Action (`action.yml`, composite, inputs passed through env)
- [x] `heedcheck badge` (shields.io "N/6 agents")
- [x] npm package ships `dist`, `specs`, `skills`; `private` removed; `prepack` builds,
      `prepublishOnly` runs every check; `npm publish --dry-run` passes (~105 kB). Provenance
      is left for a release workflow (M7), since a local publish can't produce it
- [ ] Publish to npm: **waiting for the user's approval** (and a version, see M7)
- [x] Dogfooding: `heedcheck fix` added this repo's `GEMINI.md`; CI fails on warnings here

**Done when:** the Action runs on this repo itself. ✓ (CI job "heedcheck on this repo (action)";
a second job checks on Linux, macOS and Windows that it fails on a broken project and still
writes SARIF)

---

## M6 — `heedcheck test` (canary compliance) (done 2026-12-12)

**Goal:** an optional command that checks, with the user's own agents, that instructions are both
loaded and obeyed.

- [x] Find installed agents on PATH; run only those with a documented headless command (Cursor's
      editor has none, so it's skipped)
- [x] Headless runner per agent from each spec's `headless.command`
- [x] Canaries: a unique `HC…` word per instruction file, an obey rule in the first loaded file;
      deterministic checks (exact words, reply prefix), no LLM judge
- [x] `--runs` per agent and probe, Wilson 95% interval for the obey rate
- [x] `--budget` caps total invocations (runs are reduced to fit); plan shown and confirmed first
- [x] Never edits the user's files: works on a temporary copy, deleted afterwards and on Ctrl-C
- [x] Spec-mismatch detection in both directions; exit 1 on a mismatch
- [x] Tests with a fake agent (`test/fake-agent.mjs`): pass, mismatch, not installed, budget,
      confirmation, files untouched, Ctrl-C cleanup
- [x] macOS and Linux first; Windows best-effort (cmd.exe quoting for `.cmd` shims, `taskkill`
      for the process tree; not run against real agents on Windows)
- [x] Run on a fixture with 2 real agents (approved by the user): Claude Code and Codex CLI
      loaded exactly what their specs predict and obeyed the canary rule 2/2
      ([docs/verification/2026-12-12.md](verification/2026-12-12.md))

**Done when:** it runs safely on a fixture for at least 2 agents, and files are restored even on
Ctrl-C. ✓ (Claude Code and Codex CLI; Ctrl-C cleanup tested)

---

## M7 — Launch (done 2026-12-13)

**Goal:** a release people can find, trust and try in one minute.

- [x] README with a demo SVG generated from a real run (`scripts/demo.ts`)
- [x] Survey of the 1,000 most-starred public repositories (`scripts/survey/`): 392 ship
      `AGENTS.md` or `CLAUDE.md`; every published number checked by hand. The survey found and
      fixed heedcheck bugs: package names reported as broken imports, a crash on YAML aliases in
      frontmatter (`globs: *.py`, which Cursor writes unquoted: now read leniently for Cursor and
      Copilot), symlinked twins reported as skipped files or copies, and gitignored local imports
      reported as errors
- [x] Analysis post (`docs/launch/analysis.md`), published in the repository and linked from the
      README; aggregate numbers only, no repository named
- [x] Show HN draft (`docs/launch/show-hn.md`), for the maintainer to post
- [x] `CHANGELOG.md`, version 0.1.0
- [x] Release workflow (`.github/workflows/publish.yml`): tag `v*`; checks and `npm pack` in a
      job without credentials; publish job with the `npm-release` environment (created: the
      maintainer is the required reviewer, only `v*` tags may deploy) and npm Trusted Publishing
      with provenance; actions pinned by SHA
- [x] Published `heedcheck@0.1.0` to npm (manual first release, approved by the maintainer),
      tagged `v0.1.0` with a GitHub release
- [ ] Maintainer configures the Trusted Publisher on npmjs.com for later releases: provider
      GitHub Actions, repository `illiastrelia/heedcheck`, workflow `publish.yml`, environment
      `npm-release` (all case-sensitive); then "Require two-factor authentication and disallow
      tokens"
- [x] Maintainer chose to publish the analysis in the repository
- [ ] Show HN: optional, for the maintainer to submit (`docs/launch/show-hn.md`, link filled in)

**Done when:** the user approves the post and the release.

---

## M8 — Your agents and their skill gaps (done 2026-12-15, released in 0.2.0)

**Goal:** tell heedcheck which agents you use, and see at a glance which skills they don't get:
skills that sit in another agent's folder (`.cursor/skills`, `.claude/skills`, …) and skills
whose copy differs from another agent's. Identical copies are not reported. `fix` makes the
missing ones visible.

Research (2026-12-15): Claude Code, Codex CLI, Gemini CLI and Copilot CLI document that a skill
folder may be a symlink; Cursor and Grok CLI say nothing, so links don't count for them
(`symlinkedFolders` in the specs, notes in `docs/research/`).

Decisions (maintainer, 2026-12-15): `fix` moves the skill and leaves a symlink; the choice of
agents is saved in `.heedcheck.json`; user-level skills get their own block; both new findings
are warnings.

### Choosing agents

- [x] `--agents <ids>` for the report, `fix`, `badge` and `--ci` (today: `test` only). Spec ids
      plus aliases: `claude` → `claude-code`, `chatgpt` / `openai` → `codex`, `gemini` →
      `gemini-cli`, `copilot` → `copilot-cli`, `grok` → `grok-cli`. Unknown names: usage error
      listing the valid ones
- [x] `.heedcheck.json` at the project root: `{ "agents": ["codex"] }`, strictly validated
      (unknown keys and agents are errors, not ignored; a byte-order mark is allowed). `--agents` overrides it.
      Read through `Project`, so tests stay hermetic (hard rule 5)
- [x] With a choice: only those agents are shown; findings are kept when they concern a chosen
      agent or the whole project; `--ci` exit codes follow. JSON gets `"selected": [...]`
- [x] Without a choice: today's output, unchanged byte for byte (golden files prove it)

### Skill gaps

- [x] Skill catalog: every skill folder in any skill directory of any spec (project; home when
      home is included), keyed by skill name (frontmatter `name`, else the folder name).
      Symlinked twins count once (same realpath)
- [x] For each chosen agent, every catalog name falls in one of three groups:
  - **missing**: the agent sees no skill of that name. Shown with where it lives and which
    agents do see it → finding `skill-missing` (warning)
  - **differs**: the agent sees a skill of that name, but another copy's folder differs. Shown
    with both paths and the names of the files that differ (added, removed, changed); never
    file contents → finding `skill-differs` (warning)
  - **identical**: the folders are byte-for-byte equal (or the same file through a symlink).
    Not shown
- [x] Also `skill-differs` when the chosen agent itself sees two different skills with one name
      (for example Cursor reading both `.cursor/skills/x` and `.claude/skills/x`)
- [x] Text report: a section per chosen agent, project skills first, then a "your user-level
      skills" block. The user-level block collapses to counts past ten rows unless `--verbose`
      (project rows are always listed):

      Skills Codex CLI doesn't get
        ✗ deploy   ./.claude/skills/deploy      seen by Claude Code, Cursor, Copilot CLI
        ✗ review   ./.cursor/skills/review      seen by Cursor
        ≠ lint     ./.agents/skills/lint ≠ ./.cursor/skills/lint   SKILL.md, scripts/run.sh differ

- [x] JSON: `skillGaps: [{ agent, missing: [...], differs: [...] }]` with POSIX, `~/` paths;
      SARIF: the two findings, with rule help
- [x] No new loading rules: the gaps come only from the existing, sourced specs (hard rule 3)

### `fix`

- [x] New provider `share-skill` for `skill-missing`: move the skill folder into a skills
      directory the chosen agents read (`.agents/skills` when it covers them all; otherwise the
      first project skills directory of each agent that still misses it) and leave a relative
      symlink at the old path, so agents that read it there keep it
- [x] Where a symlink can't be created (Windows without Developer Mode), copy instead and say so
      when applying (the plan can't know in advance); the copies then show up as
      `skill-differs` if they drift
- [x] Safety as for every fix: unified diff first (a moved folder is shown as a rename plus the
      symlink), confirmation or `--yes`, no writes through symlinks, outside the project or into
      gitignored paths; re-simulate and refuse a plan that hides a skill from an agent that saw it
- [x] `skill-differs` gets no automatic fix: which copy wins is the maintainer's call

### Tests and docs

- [x] Fixtures that trigger and must not trigger each finding: missing; identical copies (silent);
      symlinked twin (silent); differs (changed, added, removed file); one agent seeing two
      different copies; home skills block; aliases; `.heedcheck.json` and the flag overriding it;
      invalid config; unknown agent
- [x] Fix fixtures: move + symlink; the copy fallback; a folder with nested files; refusal when
      the target name is taken by a different skill
- [x] README (choosing agents, the gaps section), `skills/heedcheck/` skill, CHANGELOG
- [x] Independent review (`review-milestone`), then release 0.2.0 from Actions

**Done when:** in a repo with `.claude/skills/deploy`, `.cursor/skills/review` and differing
copies of `lint`, `heedcheck --agents codex` lists deploy and review as missing and lint as
different, stays silent about identical copies, and `heedcheck fix --agents codex` makes deploy
and review visible to Codex CLI without hiding them from Claude Code or Cursor.

---

## M9 — Rules, subagents, MCP servers and hooks in the gaps (done 2026-12-15, released in 0.2.0)

**Goal:** the "doesn't get" section covers everything an agent receives besides instructions,
not only skills: rules, subagents, MCP servers and hooks. For each chosen agent you see what
other agents get that it doesn't, and what it gets in a different version.

Decisions (maintainer, 2026-12-15): rules, subagents, MCP servers and hooks; slash commands are
left out (Claude Code merged them into skills, Codex CLI removed them, Copilot CLI and Grok CLI
read `.claude/commands` as skills). `fix` gives advice only for these kinds (formats differ:
JSON or TOML, different fields and event names). MCP servers compare by name, then command,
args and url; env values and tokens are never compared or printed. A kind an agent doesn't
support at all is listed with advice ("Codex CLI has no rules folder; put an always-on rule in
AGENTS.md").

Research (2026-12-15, official docs, changelogs and source; notes go to `docs/research/`):
each agent's project and user locations, format, how a name is derived, precedence, which other
agents' files it reads (Copilot CLI and Cursor read `.claude/agents`; Copilot CLI, Cursor and
Grok CLI read hooks from `.claude/settings.json`; Grok CLI reads `.mcp.json` and
`.cursor/mcp.json`; Copilot CLI reads `.mcp.json`), trust gates and symlinks. Anything only
"unknown" is not modelled.

### Specs and simulation

- [x] New behaviours, each with `source` and `checked` per rule (hard rule 3), in the schema:
  - `agents-dir`: subagent definitions (Markdown with frontmatter, or TOML for Codex CLI), with
    the name rule (frontmatter `name`, file stem, or Copilot's path-derived id), recursion and
    the bases each agent scans
  - `mcp-config`: MCP server files (`.mcp.json`, `.cursor/mcp.json`, `.gemini/settings.json`,
    `.codex/config.toml`, `.grok/config.toml`, `.github/mcp.json`, user files), the key that
    holds servers, and precedence (whole entry vs Codex's field-by-field merge)
  - `hooks-config`: hook files and keys (`.claude/settings*.json`, `.codex/hooks.json`,
    `.gemini/settings.json`, `.github/hooks/*.json`, `.cursor/hooks.json`, `.grok/hooks/*.json`)
- [x] Rules reuse the existing `rules-dir` behaviour (no new research)
- [x] Trust: project MCP servers and hooks load only after the user trusts or approves them in
      most agents; specs record it (`trust`), and the README says heedcheck can't see that state
      (the report doesn't guess it)
- [x] TOML parsing for Codex CLI and Grok CLI configs: `smol-toml` 1.9.1 (TOML 1.0, no
      dependencies, updated 2026-10; `@iarna/toml` unmaintained since 2023), bundled like the others

### Gaps

- [x] One catalog per kind, keyed by name: skills (M8), rules (file name), subagents (agent
      name), MCP servers (server name), hooks (the hook files an agent reads, and per event the
      commands they run)
- [x] missing (`✗`), differs (`≠`), identical (silent), as for skills. Comparison per kind:
      rules and subagents by file content when the format matches; MCP by command, args and url
      (normalised across JSON and TOML; env and header values never compared or printed); hooks
      by the commands they run
- [x] "not supported" rows: a kind the agent has no mechanism for, with advice
- [x] Findings `rule-missing`, `agent-missing`, `mcp-missing`, `hook-missing`, `rule-differs`,
      `agent-differs`, `mcp-differs` (warnings, like the skill ones); SARIF rules; JSON `gaps` per agent and kind (`skillGaps`
      kept for compatibility)
- [x] Text report: one section per chosen agent, grouped by kind, empty kinds hidden; user-level
      items in their own block, collapsed past ten unless `--verbose`

### `fix`

- [x] Advice only for the new kinds, under "Needs a person": where the item would go for the
      chosen agent and in what form (file path, key, field names)

### Tests and docs

- [x] Fixtures per kind: missing, differs, identical (silent), read from another agent's folder
      (Copilot CLI reading `.claude/agents`), not supported, user-level block; JSON and TOML MCP
      configs; secrets in env never appear in output
- [x] README, `docs/design.md`, `docs/research/*`, CHANGELOG, the `heedcheck` skill
- [x] Independent review (`review-milestone`), then release 0.2.0 (M8 + M9) from Actions

**Done when:** in a repo with a Cursor rule, a Claude Code subagent, an MCP server in
`.mcp.json` and a hook in `.claude/settings.json`, `heedcheck --agents codex` lists each one
Codex CLI doesn't get (with advice where Codex CLI has no such mechanism), stays silent about
items Codex CLI gets in the same version, and never prints an env value or token.

---

## Later

- More agents through spec files alone (OpenCode, Aider, Windsurf, …)
- Monorepo matrix across every package
- `--deep` semantic conflicts (explicitly opt-in, LLM-assisted)
- A repobench-style benchmark reusing the M6 runner
