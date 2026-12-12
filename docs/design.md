# heedcheck design

Status: decided for v0.1, except the [open questions](#open-questions). Last updated 2026-12-12 (M0).

Every statement in this document about how a specific agent loads files is **unverified** until
M1 replaces it with a sourced rule in `specs/agents/`. Where an agent's behaviour is used as an
example below, it illustrates the kind of rule heedcheck models, not a confirmed fact.

## 1. Intent and why

Developers configure coding agents with instruction files: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`,
Cursor rules (`.cursor/rules/*.mdc`), `.github/copilot-instructions.md`, and skills (`SKILL.md`).
Each agent has its own rules, which change over time, for which files it loads, from where, in
what order, and what overrides what. When an agent ignores an instruction, the developer can't
tell whether:

- the file was never loaded,
- another file shadowed it,
- an import inside it is broken, or
- the agent loaded it and didn't obey.

Tools like ruler and rulesync *sync* rule files across agents. Nothing *verifies* that they work.

heedcheck answers two questions for every agent, in one command:

1. **Is each agent actually getting my instructions?** Static, offline, free.
2. **Does it obey them?** Optional; runs the user's own agents.

Then `heedcheck fix` repairs what it can and shows a before/after result.

The project's goal is open-source traction: stars, community, and adoption in public repos. So it
has to be useful on the first run, look good in a screenshot, and work in CI.

## 2. Goals, non-goals, anti-goals

**Goals**

- One command that shows, per agent, which instruction files load and which don't, and why.
- Useful on the first run with zero configuration.
- Output that fits one screenshot for a typical repo.
- A CI mode and GitHub Action that keep instruction files healthy.
- A spec format simple enough that adding or fixing an agent is a typical first contribution.

**Non-goals**

- Syncing rule files between agents. ruler and rulesync do that; heedcheck may suggest them.
- Being an AI agent.
- Hosting anything.
- Token-cost dashboards.

**Anti-goals** (failure even if it "works")

- Sending users' files to any model or server without an explicit command.
- Non-deterministic output in the default and CI modes.
- Slow startup.
- A `fix` that edits files without showing a diff and getting confirmation.

## 3. The decided design

### 3.1 Core: deterministic static analysis, no AI

The core does not ask an AI to read the repo. It **simulates each agent's loading algorithm** in
five stages, each in its own folder under `src/`:

1. **Discover** (`src/discover/`). Walk the launch directory, its parents up to the git root, and
   the user's home config directories (for example `~/.claude/`, `~/.codex/`, `~/.gemini/`; the
   exact set comes from the specs). Collect every file whose name some spec knows. `home` and
   `cwd` are injected parameters, so tests are hermetic.
2. **Parse** (`src/parse/`). Read Markdown structure, YAML frontmatter (Cursor `globs` /
   `alwaysApply` / `description`, skill `name` / `description`, Copilot `applyTo`, …) and imports
   (for example Claude Code's `@path` syntax). Check that each import target exists.
3. **Simulate** (`src/simulate/`). For each agent, apply its loading spec. The result, per agent:
   the ordered **start set**, the **conditional group** with a trigger per file, and the files that
   are shadowed, ignored or unreachable, each with a reason.
4. **Check** (`src/check/`). Produce findings:
   - broken imports;
   - globs that match no files;
   - empty or duplicate files;
   - files one agent reads and another ignores;
   - approximate token size of each agent's load set (local tokenizer, labelled "≈");
   - simple pattern-detectable conflicts between rules (indentation, package manager, test
     command, …) from a small extensible rule list.
5. **Report** (`src/report/`). A colored terminal tree (default) or `--json`.

`fix` (`src/fix/`) sits after the pipeline: it maps findings to fix providers, shows a unified
diff, writes only after confirmation, and re-runs the pipeline to print before → after.

### 3.2 What "loads" means

- `[path]` is the directory the agent is launched in (default: the current directory).
- Per agent, the report shows:
  - the **start set**: the files loaded at session start, in order;
  - the **conditional** group: files that load only on demand, each with its trigger. Examples
    of the kind of trigger: nested instruction files when the agent works in a subdirectory,
    Cursor `globs` and Copilot `applyTo` rules, and skills selected by their description.
- **Unreachable** means the file is in neither group.
- **Monorepos:** `--from packages/api` simulates launching there. A matrix across every package is
  a later feature.
- The M7 headline numbers ("X% of repos …") use the start set only.

### 3.3 What one "agent" is

- One spec per **product surface** that reads files differently, grouped under its vendor in the
  report.
- v0.1 launch set:
  - Claude Code
  - Codex CLI
  - Gemini CLI
  - Cursor: project files only. User rules stored in app settings are out of scope.
  - GitHub Copilot: repository files, as documented.
- If M1 finds that one product's surfaces differ in a way that matters, the product gets a second
  spec.
- Specs describe current behaviour. An optional `since:` per rule records when it changed.
- v0.1 does not detect installed agent versions.
- More agents (OpenCode, Aider, Windsurf, …) are added later by a new spec file alone whenever
  they reuse existing behaviours. **That is the test of the spec format.**

### 3.4 Determinism and privacy

- Home-directory files are input in the default mode, shown with a `~` prefix in a separate
  "user-level" block.
- `--ci` leaves out home directories by default; `--home` includes them. `--no-home` also works for
  local runs.
- JSON and SARIF output never contain absolute home paths (always `~/…`), and never contain file
  contents beyond the excerpt of the offending line.
- Same input, same output: stable sort orders, no clocks, no randomness, no network.

### 3.5 Conflicts

- A **conflict** is reported only within one agent's load set (start set plus conditional group),
  under that agent.
- When different agents receive different instructions, that is a separate **cross-agent
  divergence** warning.

### 3.6 Operating systems

- The static core (M0–M5) supports macOS, Linux and Windows. All output and golden files use POSIX
  paths. CI runs on all three.
- `heedcheck test` (M6) targets macOS and Linux first; Windows is best-effort.

### 3.7 Commands

- `heedcheck [path]`: the static report. Offline, free, same output for the same input. Exits 0.
- `heedcheck fix`: proposes fixes as a unified diff, applies them only after confirmation
  (`--yes` skips the prompt), then re-runs and prints before → after. Example fixes:
  - add `@AGENTS.md` to `CLAUDE.md` so both agents share one source;
  - repair a broken import path;
  - flag a glob that matches nothing, with suggested matches.
- `heedcheck --ci`: the same analysis, non-zero exit on errors (configurable thresholds),
  `--json` / SARIF output. A GitHub Action wraps it.
- `heedcheck test` (M6, optional): canary compliance tests.
  - Temporarily adds a canary rule (for example "start every reply with the word BANANA"), runs
    each installed agent headlessly with the user's own subscription or keys, and checks the output
    **deterministically** (string or file check, no LLM judge).
  - Runs N times and reports a pass rate; `--budget` caps spend; files are always restored.
  - Also detects wrong specs: the simulation says a file loads, but the agent doesn't see it.
- `--deep` (future, explicitly opt-in): LLM-assisted detection of semantic conflicts ("minimal
  comments" vs "document every function").

Illustrative default output (the loading rules shown are placeholders until M1):

```
heedcheck — ./my-project

Claude Code                                   ≈3.2k tokens
  ✓ ~/.claude/CLAUDE.md
  ✓ ./CLAUDE.md
  ✗ ./AGENTS.md          not loaded: CLAUDE.md present
  ⚠ ./CLAUDE.md:14       import @docs/style.md — file not found
Codex                                         ≈1.8k tokens
  ✓ ./AGENTS.md
Cursor
  ⚠ .cursor/rules/api.mdc  glob "src/api/**" matches no files
Divergence: Claude Code is told "tabs" (CLAUDE.md), Codex "2 spaces" (AGENTS.md)

3 problems · 1 warning · run `heedcheck fix`
```

### 3.8 Stack

- TypeScript on Node.js, ESM, distributed through npm so `npx heedcheck` works.
- Minimum Node.js 22.18 (needed for `npm run dev`, which runs `src/` directly with Node's type
  stripping). CI tests Node 22 and 26 (the current LTS) on Linux, macOS and Windows.
- Tooling chosen in M0 after checking current versions (2026-12-12):
  - TypeScript 7.0 for type checking only (`tsc --noEmit`);
  - esbuild for a single bundled `dist/cli.js`;
  - Vitest 5 for tests, with fixture repos under `test/fixtures/<scenario>/` and golden files;
  - Biome 2 for lint and format. typescript-eslint did not support TypeScript 7 at the time
    (peer range `<6.1.0`), and Biome is one fast binary with no TypeScript dependency.
- M0 has **zero runtime dependencies** (argument parsing uses `node:util` `parseArgs`). The
  suggested runtime libraries are chosen in M1–M2 after checking their current docs: a YAML
  parser, a frontmatter parser, a Markdown parser (mdast/remark family), a glob matcher, a small
  terminal color library and an approximate tokenizer. Each must justify its startup cost.

## 4. The spec format

Specs live in `specs/agents/<agent>.yaml`, are versioned with the code, and are validated against
`specs/schema.json`. They are both the accuracy mechanism and the contributor on-ramp: community
PRs update them when agents change.

- Specs are **declarative YAML** that reference a **closed set of named behaviours built into
  core**, for example:
  - `walk-parents`: look for a file name in each parent directory up to the git root;
  - `on-demand-subdir`: a file in a subdirectory loads when the agent works there;
  - `glob-scoped`: a rule applies when a file matching its globs is in play;
  - `description-selected`: the agent picks the file by its description;
  - `import-syntax: <regex>`: how imports are written inside a file;
  - `skip-if-sibling-exists: <file>`: a file is ignored when another is present.
- An agent that reuses existing behaviours needs only a spec. A genuinely new behaviour needs a
  small core addition in `src/simulate/` plus the spec.
- **Every rule cites its source**: a `source` URL (official docs or changelog) and a `checked`
  date. A spec is `status: verified` only when every rule is sourced.
- An optional `since:` per rule records when the behaviour changed.
- v0.1 ships bundled specs only. `--specs <dir>` overrides them for local testing. There is no
  remote spec loading.

The M0 `schema.json` is a **placeholder**: a top-level `id`, `name`, `vendor`, `status`, `docs`,
`research` (open questions for M1) and `rules`, where each rule has `behaviour`, `params`, `start`,
`source`, `checked` and optional `since`. **M1 may redesign it freely.** The five M0 spec files are
stubs with `status: unverified`, no rules, and a list of research questions.

## 5. Open questions

1. **Exact loading rules per agent.** All of them are unverified until M1: file names, scopes,
   precedence, conditions, import syntax, skill and rule discovery, start versus on-demand, and
   whether product surfaces differ.
2. **Which conflict patterns ship first** in M3. Candidates: indentation, package manager, test
   command, language, quote style. Each needs positive and negative fixtures, and the patterns must
   have a very low false-positive rate to keep the first-run impression good.
3. **Tokenizer choice and accuracy labelling.** One approximate tokenizer for all agents, or one
   per model family? How large may it be given the startup requirement? The "≈" label stays
   either way; is a ±range more honest?
4. **SARIF vs JSON-only for v0.1.** SARIF gives GitHub code-scanning annotations but adds surface
   area; JSON alone may be enough for the first release.
5. **The `test` cost model.** How to estimate spend before running, how `--budget` maps to agents
   that bill per token versus per subscription, how many runs N give a useful pass-rate interval,
   and how to make restoration safe even on a crash or Ctrl-C.
6. **Fixtures that are themselves instruction files.** `test/fixtures/` contains real
   `CLAUDE.md` / `AGENTS.md` files, which agents developing this repo may load. M0 labels them as
   test data and tells agents to ignore them (AGENTS.md). Should fixtures instead be stored under
   neutral names and materialised into a temp dir at test time?
7. **Where repo-development skills live for non-Claude agents.** They are in `.claude/skills/`
   with standard frontmatter and AGENTS.md points to them by path. Whether other agents discover
   skills from another directory is part of M1 research.
8. **Runtime library choices** (YAML, frontmatter, Markdown, glob, color, tokenizer), to be made in
   M1–M2 against the startup budget.

## 6. Approaches considered

| Approach | Verdict | Why |
| --- | --- | --- |
| **Static simulation of each agent's loading rules** | **Chosen** | Free, deterministic, works offline and in CI, sends nothing anywhere, and the specs double as documentation and a contributor on-ramp. Its weakness, specs drifting from reality, is covered by sourced rules and by `heedcheck test`. |
| An AI agent that reads the repo and judges it | Rejected | Costs money per run, gives different answers each time, can't gate CI, and sends users' files to a model. It also can't know loading rules any better than the docs it was trained on. |
| A regex-only linter over instruction files | Rejected | Can find typos and broken links, but can't model precedence, scopes, shadowing or on-demand loading, which are the questions users actually have. |
