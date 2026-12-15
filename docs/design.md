# heedcheck design

Status: decided for v0.1, except the [open questions](#5-open-questions). Last updated 2026-12-12 (M2).

Agent behaviour is described by the sourced specs in `specs/agents/` and the research notes in
`docs/research/`, not by this document. Where an agent is used as an example below, the spec is
the authority.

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
5. **Report** (`src/report/`). A colored terminal tree (default), `--json`, or SARIF 2.1.0.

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
- v0.1 launch set (decided in M1, see `docs/research/`):
  - Claude Code
  - Codex CLI
  - Gemini CLI
  - Cursor: the Agents Window (editor), project files only. User rules in app settings are out of
    scope. Cursor became Grok Build in 2026, and its terminal UI reads nearly disjoint files, so it
    has its own spec:
  - Grok CLI (the Grok Build terminal UI)
  - GitHub Copilot CLI: the best-documented Copilot surface, and the one the VS Code Copilot
    harness shares. Copilot cloud agent and code review are candidates for later specs.
- When one product's surfaces differ in a way that matters, the product gets a second spec.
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

- A **conflict** is reported only within one agent's **start set**, between files at the **same
  directory level** (a file and its imports, and config folders such as `.claude/rules` or
  `.github`, count as the level of the folder that contains them). Decided in M3: nearer files
  override farther ones (root vs package, home vs project), and on-demand files override for their
  scope, so comparing across levels would mostly produce false alarms. Across levels, the
  nearest level is the agent's effective value, which is what divergence compares.
- Patterns are a small, extensible list in `specs/conflicts.yaml`: indentation, JavaScript and
  Python package managers, test runner, quotes, semicolons. Lines inside fenced code blocks or
  HTML comments, lines that name two values of one topic, and matches after a negation ("Use
  pnpm, not npm", "never run `npm install`") don't count.
- When different agents receive different instructions, that is a separate **cross-agent
  divergence** warning.

### 3.6 Operating systems

- The static core (M0–M5) supports macOS, Linux and Windows. All output and golden files use POSIX
  paths. CI runs on all three.
- `heedcheck test` (M6) targets macOS and Linux first; Windows is best-effort.

### 3.7 Commands

- `heedcheck [path]`: the static report. Offline, free, same output for the same input. Exits 0.
- `heedcheck fix`: proposes fixes as a unified diff, applies them only after confirmation
  (`--yes` skips the prompt; without a terminal and without `--yes` it refuses and exits 1;
  `--dry-run` only prints), then re-runs and prints before → after. Fix providers (M4):
  import `AGENTS.md` from `CLAUDE.md`; move a lone `CLAUDE.md` to `AGENTS.md` for Codex; create a
  `GEMINI.md` that imports the shared file; replace exact copies with imports; repair a broken
  import when exactly one file has that name; migrate `.cursorrules`; delete an empty override.
  Dead globs, missing `applyTo` and ambiguous imports are suggestions only. Fixes are planned on
  an in-memory overlay so they compose; each one is re-simulated (`withEdits`) and kept only if
  no agent loses a loaded file and no structural problem appears (conflicts it surfaces are
  shown as "new:"). They are idempotent (tested on every fixture) and never write outside the
  project, through symlinks, or into home.
  M8 adds `share-skill` for `skill-missing`: it moves the skill folder into a skills folder the
  chosen agents read (`.agents/skills` when it covers them; the project root when every such
  agent reads it from the root up, else the launch directory) and leaves relative symlinks where
  agents still need the skill, only for agents whose spec says they follow a symlinked skill
  folder. A fix carries file edits and folder moves (`Relocation`: from, to, links); `withEdits`
  simulates both, and the regression check covers every agent, chosen or not, by skill name. The
  plan is a git patch (`rename from/to`, `new file mode 120000`). Applying checks every folder is
  writable first; a symlink that can't be made becomes a copy, reported when applying; a failed
  move is undone. Differing copies and user-level skills are advice only.
- `--agents <names>` (M8): spec ids or aliases (`chatgpt`/`openai` → codex, `claude`, `gemini`,
  `copilot`, `grok`), else `agents` in `.heedcheck.json` at the project root (strictly validated:
  only `agents` and `$schema`). Every agent is still simulated; the report, findings, summary
  and `--ci` exit code are narrowed to the chosen ones (findings keep only chosen agent ids), and
  each chosen agent gets its skill gaps: a catalog of every skill folder any agent sees, by name
  (symlinked twins once, `SKILL.md` files inside another skill excluded), compared byte for byte.
  `skill-missing` and `skill-differs` are warnings; JSON adds `selected` and `skillGaps`. Without
  a choice nothing changes.
  M9 extends the gaps to rules (files from `rules-dir`, matched by stem, compared by body),
  subagents (`agents-dir`), MCP servers (`mcp-config`) and hooks (`hooks-config`): each spec
  rule yields `ConfigItem`s (kind, name, file, a compare key that never holds secrets, a label),
  first name wins in rule order and nearest folder first (for hooks: event and command).
  Subagent rules may list `requires` keys (Claude Code, Codex CLI, Gemini CLI: no `name` means
  no subagent); MCP rules may set `firstFileOnly` (Copilot CLI: `.mcp.json` hides
  `.github/mcp.json`). Rules are named by their path below the rules folder; a file an agent
  gets under another name is not missing. Items are read only when agents are chosen; parsed
  config files are cached per project view. Hook names mask credentials and the home folder. Gaps per kind are missing, differs or
  silent; a kind an agent lacks is reported with advice, and a kind a spec lists in
  `unmodelled` is "not checked". `fix` only advises for these kinds. JSON adds `gaps`.
- `heedcheck --ci`: the same analysis, exit 1 on problems at `--fail-on` (`error` by default;
  `warning`, `info`, `never`), home left out unless `--home`, `--format json|sarif`,
  `--output <file>`. Decided in M5: SARIF ships in v0.1, because code-scanning annotations on the
  offending line are the best CI experience and the renderer is small. SARIF leaves out findings
  about files outside the repository. `fix` refuses to run with `--ci`.
- GitHub Action (`action.yml`, composite): builds from its own checkout until heedcheck is on npm
  (`version: source`), otherwise runs `npx heedcheck@<version>`; optional SARIF file for
  `github/codeql-action/upload-sarif`. This repo runs it on itself in CI.
- `heedcheck badge`: a shields.io badge (count of agents that get project instructions). The URL
  is printed, never fetched.
- `heedcheck test` (M6, optional): canary compliance tests. Decided in M6: it **never edits the
  user's files**. It copies the instruction files (and what they import) into a temporary
  workspace with a `.git` marker, plants canaries in the copies, runs the agent there, and deletes
  the workspace afterwards and on SIGINT/SIGTERM (agents run in their own process group and are
  killed too). This removes the restore problem instead of solving it. Trade-off: files above the
  project root (parent directories) aren't copied, so they're not tested.
  - Each instruction-file copy gets a unique canary word; the first loaded file also gets an
    obey rule ("Start every reply with the exact word HCOBEY"). Each installed agent runs
    headlessly in its documented read-only or no-tools mode with the user's own subscription or
    keys, and replies are checked **deterministically** (exact words, reply prefix; no LLM judge).
  - Runs N times and reports, per file, how often the agent saw it (completed runs only) and an
    obey rate with a Wilson interval; `--budget` is a hard cap on invocations.
  - Detects wrong specs in both directions: a file the simulation says loads that the agent
    didn't see, and a file it says doesn't load that the agent did.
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
- Libraries (chosen in M1–M2, all with zero dependencies of their own): `yaml` (specs and
  frontmatter), `picomatch` (globs), `ignore` (.gitignore). esbuild bundles them into
  `dist/cli.js`, so they are `devDependencies` and the published package has no runtime
  dependencies; their notices go to `dist/THIRD_PARTY_LICENSES.txt`, and CI installs the packed
  tarball alone to prove it runs. Arguments use
  `node:util` `parseArgs`; colors are a few ANSI codes; Markdown is scanned with a small
  code-block-aware line scanner instead of a full mdast parser, because heedcheck only needs to
  skip code when finding imports. The bundle is one ~400 KB file that analyzes a 10,000-file repo
  in about 0.1 s.
- Tokens are estimated as one per four UTF-8 bytes and always labelled "≈". Agents use different
  tokenizers, so a real tokenizer would add megabytes for false precision.

## 4. The spec format

Specs live in `specs/agents/<agent>.yaml`, are versioned with the code, and are validated against
`specs/schema.json` by `test/specs.test.ts`. They are both the accuracy mechanism and the
contributor on-ramp: community PRs update them when agents change.

A spec is an ordered list of rules (rule order is load order). Each rule uses one of a closed set
of **six behaviours** built into `src/simulate/`:

| Behaviour | Models | Example |
| --- | --- | --- |
| `files` | named files in a set of directories (`base`), all of them or the first found | Codex: `AGENTS.override.md` else `AGENTS.md` in each directory from the git root to cwd |
| `on-demand-subdir` | named files below the launch directory, loaded when the agent works there | Claude Code: a subdirectory's `CLAUDE.md` |
| `rules-dir` | a directory of rule files with an activation mode: `always`, `paths-frontmatter`, `apply-to-frontmatter`, `cursor-mdc` | Cursor: `.cursor/rules/**/*.mdc` |
| `skills` | `<dir>/<name>/SKILL.md` folders: description at start, body on demand | Codex: `.agents/skills` from cwd up to the root |
| `import-syntax` | `@path` imports with depth and path limits | Claude Code: 4 hops, `~/` allowed |
| `size-limit` | per-file and combined limits | Codex: 32 KiB combined |

Bases: `home`, `project-root`, `launch`, `root-to-launch`, `filesystem-to-launch`. Modifiers:
`unless` (skip a rule if other rules loaded something, as Claude Code does with AGENTS.md),
`skipIfSiblings`, `firstNonEmpty`, `respectGitignore`, `deprecated`, and on `skills`,
`symlinkedFolders` (M8): the agent loads a skill whose folder is a symlink to a directory. It
carries its own `source` and `checked`; without it such folders are not followed. Discovery lists
directory symlinks (`WalkResult.links`) but never walks into them; only this modifier looks
inside.

M9 adds three item behaviours (no context files, so no tokens): `agents-dir` (subagent
definitions: folders, suffixes, the name rule `frontmatter` or `path`), `mcp-config` (files, JSON
or TOML, the key holding servers, `trust`) and `hooks-config` (files or folders of `*.json`, the
key, `trust`). A spec may list `unmodelled` kinds the agent has but whose format isn't
documented.

- An agent that reuses these needs only a spec. A genuinely new behaviour needs a small core
  addition plus a schema change.
- **Every rule cites its source**: a `source` URL (official docs, changelog or a source-code
  permalink) and a `checked` date. A spec is `status: verified` only when every rule is sourced.
- An optional `since:` per rule records when the behaviour changed.
- v0.1 ships bundled specs only. `--specs <dir>` overrides them for local testing. There is no
  remote spec loading.

## 5. Open questions

1. **The `test` cost model.** `--budget` caps the number of agent invocations, not money: agents
   bill per token or per subscription and don't report cost in headless mode. Is a token estimate
   (≈ start-set tokens × runs) worth printing?
2. **Undocumented details in the specs**, listed per agent under "Ambiguous" in
   `docs/research/`: for example Copilot's import depth and base directory, the order of
   `CLAUDE.md` and `.claude/CLAUDE.md` in one directory, and which files the Grok CLI reads from
   `~/.grok/`. `heedcheck test` (M6) is the tool for settling them.

Resolved:

- *Exact loading rules per agent*: M1, `specs/agents/` and `docs/research/`.
- *Tokenizer*: one token per four bytes, labelled "≈" (section 3.8).
- *Fixtures that are themselves instruction files*: fixtures are single `.txt` archives unpacked
  into a temp directory at test time, so agents working on this repo never load them.
- *Where non-Claude agents find skills*: per agent, in each spec's `skills` rules.
- *Runtime libraries*: section 3.8.
- *Which conflict patterns ship first*: section 3.5.
- *SARIF vs JSON-only*: both ship (section 3.7).
- *Restoring files after `test`*: nothing to restore; it works on a temporary copy (section 3.7).

## 6. Approaches considered

| Approach | Verdict | Why |
| --- | --- | --- |
| **Static simulation of each agent's loading rules** | **Chosen** | Free, deterministic, works offline and in CI, sends nothing anywhere, and the specs double as documentation and a contributor on-ramp. Its weakness, specs drifting from reality, is covered by sourced rules and by `heedcheck test`. |
| An AI agent that reads the repo and judges it | Rejected | Costs money per run, gives different answers each time, can't gate CI, and sends users' files to a model. It also can't know loading rules any better than the docs it was trained on. |
| A regex-only linter over instruction files | Rejected | Can find typos and broken links, but can't model precedence, scopes, shadowing or on-demand loading, which are the questions users actually have. |
