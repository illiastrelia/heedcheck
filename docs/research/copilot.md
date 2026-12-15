# Research notes: GitHub Copilot

Checked 2026-12-12 against docs.github.com (raw article bodies) and code.visualstudio.com docs.
Key page re-read by hand:
https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions (CLI).

## Which surface

Copilot has many surfaces that load different files (support matrix:
https://docs.github.com/en/copilot/reference/custom-instructions-support). v0.1 models
**Copilot CLI** (`specs/agents/copilot-cli.yaml`): it is the best-documented surface, the VS Code
Copilot harness runs on the same SDK, and it is the only one that can be verified headlessly.
Cloud agent ("nearest AGENTS.md wins") and code review are candidates for later specs.

## Modelled in `specs/agents/copilot-cli.yaml`

| Rule | Source |
| --- | --- |
| "Standard locations": repository root, cwd, intermediate directories between them, and directories nested in the path of a file it is working on | CLI |
| Files there: `.github/copilot-instructions.md`, `AGENTS.md`, `CLAUDE.md` (also `.claude/CLAUDE.md`), `GEMINI.md`; combined, not "nearest wins" | CLI |
| `.github/instructions/**/*.instructions.md`, standard locations but not intermediate directories; `applyTo` comma-separated globs relative to the repo root; included only when matching a file Copilot is working with; no default pattern | CLI; VS Code custom-instructions-reference |
| `excludeAgent: "cloud-agent"` files are ignored by Copilot CLI | CLI |
| `@relative/path` includes another file, nested references supported, in copilot-instructions.md, AGENTS.md and CLAUDE.md; absolute and `~/` paths not loaded; must stay in the repository; not expanded in GEMINI.md or `*.instructions.md` | CLI |
| Skills: `.github/skills/`, `.agents/skills/`, `.claude/skills/`, parent `.github/skills/`, `~/.copilot/skills/`, `~/.agents/skills/`; first found wins for duplicate names; name + description first, body when relevant | cli-command-reference; add-skills |
| No documented size limit (code review's 4,000-character cap was removed 2026-06-12) | github.blog changelog 2026-06-12 |
| Headless: `copilot -p "<prompt>" -s --allow-all-tools --no-ask-user`; `copilot instruction list --json` lists discovered sources | cli-programmatic-reference; cli-command-reference |

## Ambiguous

- Import depth for `@` references is not documented. Modelled: 10.
- What "working with a file" means (read, edit, mention) is not documented.
- github.com docs say the nearest AGENTS.md takes precedence; CLI docs say combined.
- Frontmatter that isn't valid YAML (for example `applyTo: **/*.ts` unquoted): the docs' examples
  always quote `applyTo`, so nothing documents what Copilot does. heedcheck reads such blocks as
  plain `key: value` lines, the same as for Cursor. This is an assumption.

## Symlinked skill folders (checked 2026-12-15)

- Modelled (`symlinkedFolders`, since 1.0.62): "Load skills from symlinked directories outside the
  configured root", https://github.com/github/copilot-cli/blob/main/changelog.md (1.0.62); 1.0.68
  stops duplicate parse errors from symlinked scan roots. The documentation pages say nothing about
  symlinks; the changelog is the source.

## Subagents, MCP servers and hooks (checked 2026-12-15, M9)

- Subagents: `.github/agents/` then `.claude/agents/` (cwd up to the git root, recursive since
  1.0.55), `~/.copilot/agents/`; the id is the path below `agents/` without `.agent.md`/`.md`,
  `/` as `--`; first loaded wins. cli-command-reference ("Custom agent locations"); `~/.claude/`
  agents stopped loading in 1.0.36.
- MCP: `.mcp.json` and `.github/mcp.json` (cwd up to the git root, folder trust; `.mcp.json`
  hides `.github/mcp.json` in one folder since 1.0.108), `~/.copilot/mcp-config.json`.
  cli-command-reference ("MCP server loading priority").
- Hooks: `.github/hooks/*.json`, `hooks` in `.github/copilot/settings{,.local}.json` and in
  Claude Code's `.claude/settings{,.local}.json` (1.0.12); `~/.copilot/hooks/*.json`,
  `~/.copilot/settings.json`. https://docs.github.com/en/copilot/reference/hooks-reference
- Commands: reads `.claude/commands/*.md` as a lower-priority skill format; not modelled.

- Subagent precedence (review, 2026-12-15): `~/.copilot/agents/` has priority 1, then every
  project `.github/agents/` before any `.claude/agents/` (deepest first): modelled as three
  rules in that order. Agents need no `name` (the id is the path).
