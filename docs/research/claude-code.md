# Research notes: Claude Code

Checked 2026-12-12 against https://code.claude.com/docs/en/memory (M), /skills, /headless,
/cloud-environments, and CHANGELOG.md (latest 2.1.346). Key quotes re-read by hand in M.

## Modelled in `specs/agents/claude-code.yaml`

| Rule | Source |
| --- | --- |
| User file `~/.claude/CLAUDE.md`; user rules `~/.claude/rules/` (load before project rules) | M |
| `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` in cwd and every ancestor load at launch; filesystem root skipped; no git-root stop documented | M ("skips the filesystem root") |
| Order: broad → specific, highest directory first; `CLAUDE.local.md` appended after `CLAUDE.md`; concatenated, nothing overrides | M |
| Files in subdirectories load on demand when Claude reads/writes/edits a file there | M |
| `.claude/rules/**/*.md` recursive; no `paths` → launch; `paths` (list or comma string) → when a matching file is read/written/edited; patterns relative to the dir containing `.claude`; bad YAML → unconditional | M |
| AGENTS.md (and `.claude/AGENTS.md`) in cwd and ancestors is read **only when** no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` exists in cwd or above (default setting `claude-md-or-agents-md`); `~/.claude/CLAUDE.md`, managed CLAUDE.md and rules don't count | M (since 2.1.277) |
| Never read: `AGENTS.local.md`, `AGENTS.override.md`, anything under `.agents/` | M |
| `@path` imports: relative to the importing file, absolute and `@~/` allowed, max depth 4 hops, skipped inside code spans and fenced blocks, path ends at first unescaped space, quoted paths not imported | M |
| Files over 4 MiB skipped; warning above 40,000 characters per file (200K context) | M |
| Block-level HTML comments are stripped before injection | M |
| Skills: `.claude/skills/*/SKILL.md` from cwd up to repo root, `~/.claude/skills/`, nested `<subdir>/.claude/skills/` on demand; description in context at start, body on invocation; `disable-model-invocation: true` → description not in context; description + when_to_use truncated at 1,536 chars | /skills |
| Headless: `claude -p "<prompt>" --output-format text|json`; `-p` loads the same instruction files; `--tools ""` disables the built-in tools and `--disallowedTools "mcp__*"` the MCP tools; `--strict-mcp-config` skips the user's MCP servers; `--no-session-persistence` saves no session (print mode only). `heedcheck test` passes all four | /headless; /cli-reference |

## Not modelled (out of scope for a static repo check)

Managed policy CLAUDE.md paths, `claudeMd` managed setting, auto memory (`MEMORY.md`), `claudeMdExcludes`,
`CLAUDE_CODE_DISABLE_CLAUDE_MDS`, `--add-dir`, `--bare`, the non-default AGENTS.md modes
(`claude-md-and-agents-md`, `claude-md`, `managed-only`), external-import approval dialog.

## Surfaces

Cloud sessions (claude.ai/code) load repo CLAUDE.md/rules/skills but not `~/.claude/*`
(cloud-environments). VS Code and Desktop list no difference. One spec; `--ci` without home
matches the cloud surface.

## Ambiguous

- Same-directory order of `CLAUDE.md` vs `.claude/CLAUDE.md`: unspecified. Modelled: `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`.
- Where rules without `paths` sit relative to CLAUDE.md: "same priority as `.claude/CLAUDE.md`". Modelled: after the cwd-level CLAUDE.md files, user rules before project rules.
- Subdirectory AGENTS.md trigger: docs name the Read tool only.
- Whether `~/CLAUDE.md` loads as an ancestor when cwd is under home: undocumented. Modelled: ancestors walk stops before the filesystem root; home dir counts as an ordinary ancestor.

## Symlinked skill folders (checked 2026-12-15)

- Modelled (`symlinkedFolders` on `skills` and `user-skills`): a `<skill-name>` entry in a skills
  directory may be a symlink to a directory elsewhere, and a skill reached through several links
  loads once. Source: https://code.claude.com/docs/en/skills ("Choose where skills load",
  "Symlinked folders"). The rule names the project, personal and enterprise locations only.
- Ambiguous: issue https://github.com/anthropics/claude-code/issues/14836 ("/skills command
  doesn't find skills in symlinked directories") is open; a comment on 2.1.212 says linked folders
  are skipped. heedcheck follows the docs. A symlinked `.claude/skills` directory itself is not
  documented and is not modelled.

## Subagents, MCP servers and hooks (checked 2026-12-15, M9)

- Subagents: `.claude/agents/` (recursive) from cwd up to the repo root, nearest wins;
  `~/.claude/agents/`; Markdown with frontmatter, `name` and `description` required.
  https://code.claude.com/docs/en/sub-agents
- MCP: `.mcp.json` "in project root" (`mcpServers`), approval needed in interactive sessions;
  user scope in `~/.claude.json` (top-level `mcpServers`; the local scope under
  `projects["<path>"]` is not modelled). Same name: local > project > user, whole entry.
  `${VAR}` expansion. https://code.claude.com/docs/en/mcp. Whether `.mcp.json` is looked up in
  parent folders is not documented.
- Hooks: `hooks` in `.claude/settings.json` (read from the primary working directory),
  `.claude/settings.local.json` (repo root since 2.1.211), `~/.claude/settings.json`; held until
  the workspace is trusted in interactive sessions. https://code.claude.com/docs/en/hooks,
  https://code.claude.com/docs/en/settings
- Slash commands merged into skills in 2.1.3; not modelled separately (decision, M9).
