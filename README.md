# heedcheck

**Is each coding agent actually getting your instructions? And does it obey them?**

> **Status: 0.1.0, early.** Every loading rule cites the agent's official docs
> ([docs/research/](docs/research/)); when an agent changes, the specs need an update, and
> `heedcheck test` tells you if they're out of date. Design: [docs/design.md](docs/design.md).

You write `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Cursor rules, Copilot instructions and skills.
Every agent has its own rules for which of those files it loads, from where, in what order, and
what overrides what. When an agent ignores an instruction you can't tell whether the file was never
loaded, another file shadowed it, an import inside it is broken, or the agent read it and didn't obey.

heedcheck simulates each agent's loading rules offline and shows you, per agent, exactly which files
it reads. Then `heedcheck fix` repairs what it can and shows a before/after.

## Demo

![heedcheck report: per agent, the files it loads, the ones it skips and why, and the problems](docs/demo.svg)

A real run on [`test/fixtures/basic.txt`](test/fixtures/basic.txt) (regenerate with
`node scripts/demo.ts`). In this project Claude Code never sees `AGENTS.md`, Gemini CLI gets
nothing at all, a Cursor rule never applies, and two agents are told to indent differently.

## Install

Requires Node.js 22.18 or newer. From 0.1.1 heedcheck has no runtime dependencies: everything it
needs is bundled into one file.

**Run it once, without installing:**

```bash
npx heedcheck            # in the folder you launch your agents from
```

**Install it globally**, then run `heedcheck` anywhere:

```bash
npm install -g heedcheck
heedcheck                # report
heedcheck fix            # show and apply fixes
npm update -g heedcheck  # later, to update
```

**Add it to a project**, so everyone (and CI) uses the same version:

```bash
npm install --save-dev heedcheck
npx heedcheck --ci       # uses the project's copy
```

Don't use `sudo`: heedcheck never needs root, and `fix` writes only inside your project. If
`npm install -g` fails with `EACCES`, install Node.js with a version manager such as nvm, or set
an npm prefix in your home directory.

Nothing is sent anywhere: the report is computed from your files and the specs bundled in the
package.

## Commands

| Command | What it does | Status |
| --- | --- | --- |
| `heedcheck [path]` | Static report: per agent, the files loaded at start, the files loaded on demand, and the problems. Offline, free, deterministic. `--from <dir>` simulates launching in a subdirectory, `--no-home` leaves out `~`. | ✓ |
| `heedcheck fix [path]` | Proposes fixes as a unified diff, applies them after confirmation (`--yes` skips it, `--dry-run` only shows them), then prints before → after. | ✓ |
| `heedcheck --ci` | Same analysis, exits 1 on problems at `--fail-on` (`error`, `warning`, `info` or `never`; default `error`) or worse; home left out unless `--home`. | ✓ |
| `--format text\|json\|sarif`, `--output <file>` | Output format (SARIF for GitHub code scanning), written to a file instead of stdout. | ✓ |
| `--agents <names>` | Only the agents you use (`codex`, `claude`, `cursor`, `gemini`, `copilot`, `grok`; `chatgpt` means Codex). The report and `--ci` cover just those, and each gets a list of the skills it misses. Save the choice in `.heedcheck.json`. | ✓ |
| `heedcheck badge [path]` | Prints a README badge: how many agents get your project instructions. | ✓ |
| `heedcheck test` | Optional: runs your installed agents headlessly against canary words to check they really load (and obey) what the simulation says. Uses your subscription or API key; asks first. | ✓ |

Agents: Claude Code, Codex CLI, Gemini CLI, Cursor (Agents Window), Grok CLI (Cursor's terminal UI), GitHub Copilot CLI. Every loading rule cites its source: see [docs/research/](docs/research/).

## Checks

| Check | Severity | Finds |
| --- | --- | --- |
| load set | — | per agent: files loaded at start (✓), on demand (○, with the trigger), and not loaded (✗, with the reason) |
| `broken-import` | error | `@path` imports whose target doesn't exist |
| `local-import` | info | `@path` imports of a gitignored local file (`CLAUDE.local.md`), missing in clones and CI by design |
| `import-too-deep` | warning | imports past an agent's maximum depth (Claude Code 4, Gemini CLI 5) |
| `unsupported-import` | warning | imports an agent won't follow (`~/` or absolute paths, outside the project) |
| `dead-glob` | warning | Cursor `globs`, Claude `paths` or Copilot `applyTo` that match no files |
| `missing-apply-to` | warning | Copilot `*.instructions.md` without `applyTo`, which never apply |
| `no-instructions` | warning | agents that get no project instructions while others do |
| `empty-file`, `empty-shadowing` | warning | empty instruction files, including an empty override that hides a real file |
| `truncated` | warning | instructions past an agent's size limit (Codex CLI 32 KiB) |
| `file-too-large` | warning | files past an agent's size warning (Claude Code 40,000 characters) |
| `deprecated-file` | warning | legacy files such as `.cursorrules` |
| `invalid-frontmatter` | warning | rule frontmatter that isn't valid YAML (`globs: *.py` unquoted); Claude Code then loads the rule unconditionally |
| `skill-no-description` | warning | skills without a description, which can't be picked |
| `skill-missing` | warning | with `--agents`: a skill another agent gets (in `.cursor/skills`, `.claude/skills`, …) that sits in no folder your agent reads |
| `skill-differs` | warning | with `--agents`: a skill your agent gets whose folder differs from another agent's copy with the same name |
| `rule-missing`, `agent-missing`, `mcp-missing`, `hook-missing` | warning | with `--agents`: a rule, subagent, MCP server or hook other agents get that your agent doesn't |
| `rule-differs`, `agent-differs`, `mcp-differs` | warning | with `--agents`: one your agent gets that differs from another agent's with the same name (an MCP server running another command, arguments or URL) |
| `conflict` | warning | one agent is told two different things (indentation, package manager, test runner, quotes, semicolons) |
| `divergence` | warning | different agents are told different things on the same topic |
| `duplicate-file` | info | instruction files with identical content |
| unreachable | — | instruction files no agent loads from the launch directory |

Token counts are approximate (≈): one token per four bytes.

## Your agents and their skills

Each agent reads skills from its own folders: Codex CLI only from `.agents/skills`, Claude Code
only from `.claude/skills`, Cursor from `.agents/skills`, `.cursor/skills`, `.claude/skills` and
`.codex/skills`. A skill written for one agent is easily invisible to another. Tell heedcheck which agents you use:

```bash
heedcheck --agents codex          # or save it: echo '{ "agents": ["codex"] }' > .heedcheck.json
```

```
Skills Codex CLI doesn't get
  ✗ deploy  ./.claude/skills/deploy · seen by Claude Code, Cursor, Copilot CLI
  ✗ review  ./.cursor/skills/review · seen by Cursor
  ≠ lint    ./.agents/skills/lint ≠ ./.cursor/skills/lint: SKILL.md, scripts/run.sh
  your user-level skills
  ✗ notes   ~/.claude/skills/notes · seen by Claude Code, Cursor
```

The same comparison covers rules, subagents, MCP servers and hooks (one section each, left out
when no agent has any):

```
Rules Codex CLI doesn't get
  ✗ api  ./.cursor/rules/api.mdc · Codex CLI has no rules

Subagents Codex CLI doesn't get
  ✗ planner  ./.claude/agents/planner.md · seen by Claude Code, Cursor, Copilot CLI

MCP servers Codex CLI doesn't get
  ✗ linear    ./.mcp.json · seen by Claude Code, Grok CLI, Copilot CLI
  ≠ postgres  ./.codex/config.toml ≠ ./.mcp.json: command, arguments or URL differ

Hooks Codex CLI doesn't get
  ✗ pnpm lint --fix  ./.claude/settings.json · PostToolUse · seen by Claude Code, Cursor, Grok CLI, Copilot CLI
```

It knows which agents read other agents' files: Copilot CLI and Cursor read `.claude/agents`,
Copilot CLI, Cursor and Grok CLI run the hooks in `.claude/settings.json`, Grok CLI and Copilot
CLI read `.mcp.json`. MCP servers are compared by name, then by command and arguments or URL,
across JSON and TOML; environment variables and headers are never compared or printed. Where
your agent has no such thing (Codex CLI and Gemini CLI have no rules folder), the row says so,
and `fix` explains where an item would go for your agent; it changes nothing for these kinds.
Project MCP servers and hooks often wait until you trust the folder; heedcheck can't see that
state and doesn't guess it. Slash commands are left out: the agents now treat them as skills.
Hooks are matched by the command they run; credentials in a command (`Bearer …`, `--token …`,
`…_KEY=…`, URL queries) are shown as `***`, and hooks without a command (`type: "http"`) are
not compared. A config file that doesn't parse is reported (`unreadable-config`) instead of
silently counting as empty. These items are read only with `--agents`.

`✗`: no folder your agent reads has a skill with that name. `≠`: your agent has the skill, but
another agent's copy differs (the files that differ are named; their contents never are). Copies
that are byte-for-byte identical, or the same folder through a symlink, are not listed. Skills are
matched by name (`name:` in `SKILL.md`, else the folder name). `.heedcheck.json` takes only
`agents`; `--agents` overrides it.

## In CI

```yaml
# .github/workflows/heedcheck.yml
on: [push, pull_request]
jobs:
  heedcheck:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write   # only for the SARIF upload
    steps:
      - uses: actions/checkout@v7
      - uses: illiastrelia/heedcheck@main
        with:
          fail-on: error          # or warning, info, never
          sarif-file: heedcheck.sarif
      - uses: github/codeql-action/upload-sarif@v4
        if: always() && hashFiles('heedcheck.sarif') != ''
        with:
          sarif_file: heedcheck.sarif
```

Problems then show up as code-scanning annotations on the lines they're about (code scanning is
free for public repositories; private ones need GitHub Advanced Security). `npx heedcheck --ci` works without the
Action.

Badge: `npx heedcheck badge` prints Markdown like
[![heedcheck: 6/6 agents get instructions](https://img.shields.io/badge/instructions-6%2F6%20agents-brightgreen)](https://github.com/illiastrelia/heedcheck).

## What `fix` repairs

| Problem | Fix |
| --- | --- |
| Claude Code skips `AGENTS.md` because a `CLAUDE.md` exists | add `@AGENTS.md` to that `CLAUDE.md` |
| Codex CLI gets nothing because there is only a `CLAUDE.md` | move it to `AGENTS.md`; `CLAUDE.md` becomes `@AGENTS.md` |
| Gemini CLI gets nothing | create `GEMINI.md` with `@AGENTS.md` |
| `CLAUDE.md` or `GEMINI.md` is a copy of `AGENTS.md` | replace the copy with `@AGENTS.md` |
| broken import whose file exists elsewhere (one match) | point the import at it |
| legacy `.cursorrules` | move it to `.cursor/rules/cursorrules.mdc` with `alwaysApply: true` |
| empty `AGENTS.override.md` hiding `AGENTS.md` | delete it |
| with `--agents`: a skill your agent misses (`skill-missing`) | move its folder to a skills folder your agents read (`.agents/skills` when it covers them) and leave a symlink at the old place for agents that read it there |

Dead globs, missing `applyTo`, ambiguous imports, skills whose copies differ and user-level
skills are listed under "Needs a person" with hints.

A symlink is only left for an agent whose documentation says it follows a symlinked skill folder
(Claude Code, Codex CLI, Gemini CLI, Copilot CLI). If an agent that sees the skill today might not
(Cursor, Grok CLI) and doesn't read the new folder, the skill is not moved. Where a symlink can't
be created (Windows without Developer Mode), the folder is copied instead and `fix` says so.
Claude Code documents symlinked skill folders, but an open issue
([anthropics/claude-code#14836](https://github.com/anthropics/claude-code/issues/14836)) reports
some versions skipping them; if Claude Code stops listing a moved skill, replace the link with a
copy.

Every fix is re-simulated before it's offered: if it would make any agent lose a file it loads
today, or add a problem, it's skipped and listed with the reason. `fix` never writes outside the
project, through a symlink, or into your home directory (if home is itself a git repository, it
only writes inside the directory you run it in), keeps your line endings, and writes nothing if a
file changed while you were reading the diff. The diff applies with `git apply`.

## `heedcheck test`

The static report is a simulation. `heedcheck test` checks it against the real agents you have
installed (Claude Code, Codex CLI, Gemini CLI, Grok CLI and Copilot CLI have documented headless
modes):

1. It copies your instruction files into a temporary folder. **Your files are never modified.**
2. Each copy gets a unique canary word (`HC3F9A21`), and the agent's first file gets the rule
   "Start every reply with the exact word HCOBEY".
3. It runs each agent `--runs` times (default 3) with a prompt asking for the canary words, and
   again with a plain question to see whether the rule was obeyed.
4. Replies are checked by exact string match: no model judges another model. You get, per file,
   how often the agent saw it, and an obey rate with a 95% interval.
5. If the agent sees a file the simulation says it doesn't load (or misses one it should), that's
   a **spec mismatch**: please open an issue with the output.

It shows the plan and asks before running (`--yes` to skip, `--dry-run` to only show it),
never runs more agent invocations than `--budget` (default 12; agents that don't fit are
skipped), runs agents in their documented read-only or no-tools modes, and deletes the temporary
folder when done, also on Ctrl-C, SIGTERM or a closed terminal. The temporary folder goes in the
system temp directory (or `--workdir <dir>`, which must be outside the project), and heedcheck
refuses to use one with instruction files above it. Agents may keep their own session records
about the temporary folder in your home directory, as they do for any project.

## Privacy

The default, `fix` and `--ci` modes never send anything over the network. Only `heedcheck test`
does, by running your own agents (which send the copied instruction files to their model), and
only after you confirm.

## What popular repos get wrong

Of the 1,000 most-starred GitHub repositories, 164 ship both `CLAUDE.md` and `AGENTS.md`; in 35
of them the two files differ and Claude Code never loads the `AGENTS.md`. More findings and the
method: [docs/launch/analysis.md](docs/launch/analysis.md).

## Contributing

The most useful contribution is keeping an agent's loading spec accurate: see
[CONTRIBUTING.md](CONTRIBUTING.md). Every rule must cite its source.

## License

MIT
