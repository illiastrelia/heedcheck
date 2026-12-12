# heedcheck

**Is each coding agent actually getting your instructions? And does it obey them?**

> **Status: pre-alpha.** The static report works; `fix`, `--ci` and `test` are on the
> [roadmap](docs/plan.md). Design: [docs/design.md](docs/design.md).

You write `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Cursor rules, Copilot instructions and skills.
Every agent has its own rules for which of those files it loads, from where, in what order, and
what overrides what. When an agent ignores an instruction you can't tell whether the file was never
loaded, another file shadowed it, an import inside it is broken, or the agent read it and didn't obey.

heedcheck simulates each agent's loading rules offline and shows you, per agent, exactly which files
it reads. Then `heedcheck fix` repairs what it can and shows a before/after.

## Demo

Illustrative target output; not real yet:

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

Run it on a fixture: `npm run build && node dist/cli.js --no-home <dir>`.

## Install

Not published yet. Once it is:

```bash
npx heedcheck
```

From a clone today:

```bash
npm install && npm run build && node dist/cli.js --version
```

## Commands

| Command            | What it does                                                                                                                     | Status |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `heedcheck [path]` | Static report: per agent, the files loaded at start, the files loaded on demand, and the problems. Offline, free, deterministic. | M2     |
| `heedcheck fix`    | Proposes fixes as a unified diff, applies them after confirmation (`--yes` skips it), then prints before → after.                | M4     |
| `heedcheck --ci`   | Same analysis, non-zero exit on errors, `--json` / SARIF output, GitHub Action.                                                  | M5     |
| `heedcheck test`   | Optional canary compliance tests that run your installed agents with your own keys.                                              | M6     |

Agents: Claude Code, Codex CLI, Gemini CLI, Cursor (Agents Window), Grok CLI (Cursor's terminal UI), GitHub Copilot CLI. Every loading rule cites its source: see [docs/research/](docs/research/).

## Checks

| Check | Severity | Finds |
| --- | --- | --- |
| load set | — | per agent: files loaded at start (✓), on demand (○, with the trigger), and not loaded (✗, with the reason) |
| `broken-import` | error | `@path` imports whose target doesn't exist |
| `import-too-deep` | warning | imports past an agent's maximum depth (Claude Code 4, Gemini CLI 5) |
| `unsupported-import` | warning | imports an agent won't follow (`~/` or absolute paths, outside the project) |
| `dead-glob` | warning | Cursor `globs`, Claude `paths` or Copilot `applyTo` that match no files |
| `missing-apply-to` | warning | Copilot `*.instructions.md` without `applyTo`, which never apply |
| `no-instructions` | warning | agents that get no project instructions while others do |
| `empty-file`, `empty-shadowing` | warning | empty instruction files, including an empty override that hides a real file |
| `truncated` | warning | instructions past an agent's size limit (Codex CLI 32 KiB) |
| `file-too-large` | warning | files past an agent's size warning (Claude Code 40,000 characters) |
| `deprecated-file` | warning | legacy files such as `.cursorrules` |
| `skill-no-description` | warning | skills without a description, which can't be picked |
| `conflict` | warning | one agent is told two different things (indentation, package manager, test runner, quotes, semicolons) |
| `divergence` | warning | different agents are told different things on the same topic |
| `duplicate-file` | info | instruction files with identical content |
| unreachable | — | instruction files no agent loads from the launch directory |

Token counts are approximate (≈): one token per four bytes.

## Privacy

The default and `--ci` modes never send anything over the network. Only `heedcheck test` (which runs
your own agents) and the future opt-in `--deep` mode do, and only when you run them.

## Roadmap

M0 bootstrap → M1 verified agent specs → M2 static core → M3 conflicts → M4 `fix` → M5 CI and
distribution → M6 `test` → M7 launch. Details in [docs/plan.md](docs/plan.md).

## Contributing

The most useful contribution is keeping an agent's loading spec accurate: see
[CONTRIBUTING.md](CONTRIBUTING.md). Every rule must cite its source.

## License

MIT
