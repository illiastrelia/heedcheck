# heedcheck

**Is each coding agent actually getting your instructions? And does it obey them?**

> **Status: pre-alpha (M0).** Nothing below is implemented yet beyond `--version`.
> The roadmap is in [docs/plan.md](docs/plan.md) and the design in [docs/design.md](docs/design.md).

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

The loading rules in this example are placeholders until they are verified against official docs in M1.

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

Launch agents: Claude Code, Codex CLI, Gemini CLI, Cursor, GitHub Copilot.

## Checks

Planned for M2–M3. Each check gets a line here when it ships (see the `add-check` skill).

- [ ] Load set per agent (start set, conditional group, unreachable)
- [ ] Shadowed and ignored files
- [ ] Broken imports
- [ ] Globs that match no files
- [ ] Empty and duplicate files
- [ ] Files one agent reads and another ignores
- [ ] Approximate token size per agent (≈)
- [ ] Pattern-based conflicts (indentation, package manager, test command, …)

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
