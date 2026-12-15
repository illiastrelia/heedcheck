# Research notes: Cursor (now Grok Build)

Checked 2026-12-12 against live official docs. Key pages re-read by hand:
https://docs.grok.com/build/agents-window/rules

## Context

- cursor.com/docs now redirects to docs.grok.com ("Cursor is now Grok Build", cursor.com/changelog).
- Two surfaces with different loaders, stated as "real per-surface differences, not documentation drift":
  **Agents Window** (the editor/desktop app) and **Terminal UI** (`grok` CLI). heedcheck models them
  as two specs: `cursor` and `grok-cli`.

## Agents Window (`specs/agents/cursor.yaml`)

| Rule | Source |
| --- | --- |
| Project rules are `.mdc` files in `.cursor/rules`; plain `.md` there is ignored | agents-window/rules |
| Subfolders of `.cursor/rules/` are scanned (`frontend/components.mdc` recognized) | agents-window/rules |
| `alwaysApply: true` → always; globs → auto-attached when a matching file is in context; description only → agent-requested; neither → manual @-mention | agents-window/rules (table) |
| Globs: comma-separated; `*.ts` = root only | agents-window/rules |
| `@file` mentions in rules are **not inlined** | agents-window/rules |
| AGENTS.md in project root and subdirectories; nested ones apply when working with files in that directory | agents-window/rules |
| CLAUDE.md is always applied | agents-window/help/customization/rules.md |
| `.cursorrules` in project root is legacy, "will be deprecated" | agents-window/help/customization/rules.md |
| Skills: `.agents/skills/`, `.cursor/skills/`, `.claude/skills/`, `.codex/skills/` (+ `~/` equivalents), walked recursively, nested skill dirs scoped to their directory; description visible up front, body on invocation; `name` must match the folder | agents-window/skills.md |
| Size: advice only ("Keep rules under 500 lines") | agents-window/rules |

## Terminal UI (`specs/agents/grok-cli.yaml`)

| Rule | Source |
| --- | --- |
| Walks `~/.grok/` then every directory from repo root down to cwd (only cwd outside git) | features/project-rules.md |
| In each directory reads `AGENTS.md`, `Agents.md`, `AGENT.md`, `CLAUDE.md`, `Claude.md`, `CLAUDE.local.md`, plus `*.md` in `.grok/rules/` | features/project-rules.md |
| Also top-level `*.md` in `.cursor/rules/` and `.claude/rules/`; never `.mdc`; no recursion | features/project-rules.md |
| Gitignored files are skipped | features/project-rules.md |
| Frontmatter is stripped, not applied; everything loads every session in full, no size cap | features/project-rules.md |
| Deeper files take precedence | features/project-rules.md |
| Headless: `grok -p "<prompt>" --output-format plain|json --always-approve --cwd <dir>`; `grok inspect` lists loaded rule files | cli/headless-scripting.md, features/project-rules.md |

## Ambiguous or undocumented

- Nested `.cursor/rules/` in project subdirectories (Agents Window): not documented. Modelled: root only.
- Whether globs are matched against repo root or the rule's location: implied repo root.
- Agents Window nested AGENTS.md: loaded on demand when working in that directory (modelled as conditional).
- Agents Window: nested CLAUDE.md, `AGENT.md` variants, `CLAUDE.local.md` not documented. Modelled: root `CLAUDE.md` only.
- `.cursorrules`: whether it still loads is implied by migration advice ("matches the old behavior"). Modelled: loads at start, with a deprecation warning.
- Terminal UI skills table omits `.claude/skills` and `.cursor/skills` but settings imply they are read.
- "Project root" for the Agents Window is the folder opened as the workspace, so the spec uses the launch directory as its base (not the git root).
- Frontmatter that isn't valid YAML: the docs show `globs` unquoted and comma-separated
  (`globs: src/components/**/*.tsx`, "separate multiple patterns with commas"), and Cursor's own
  editor writes `globs: **/*.py`, which a YAML parser rejects. heedcheck therefore reads such
  blocks as plain `key: value` lines (flow lists and quoted items become a comma list). This is
  modelled, not documented.

## Symlinked skill folders (checked 2026-12-15)

- Not modelled for Cursor (Agents Window) or Grok CLI: neither
  https://docs.grok.com/build/agents-window/skills nor
  https://docs.grok.com/build/features/skills-plugins-marketplaces nor the changelog says whether a
  symlinked skill folder loads. Forum threads disagree. heedcheck therefore treats such a folder as
  not seen by these agents, and `fix` won't move a skill away from them behind a link.
