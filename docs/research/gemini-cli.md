# Research notes: Gemini CLI

Checked 2026-12-12 against google-gemini/gemini-cli docs (same content as geminicli.com/docs) and
source at main@2ecf9dce (v0.75.0-nightly.20261212). Key page re-read by hand:
https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/gemini-md.md (G).

## Modelled in `specs/agents/gemini-cli.yaml`

| Rule | Source |
| --- | --- |
| Global `~/.gemini/GEMINI.md` | G |
| Workspace directory and its parents, up to the first directory containing `.git` (`context.memoryBoundaryMarkers`, default `[".git"]`); no marker → workspace dir only | G; docs/reference/configuration.md; memoryDiscovery.ts |
| Below cwd: loaded just in time when a tool accesses a file or directory there (read_file, list_directory, write_file, replace, read_many_files) | G; tools/jit-context.ts |
| All found files are concatenated; no shadowing; empty files dropped | G; memoryDiscovery.ts |
| AGENTS.md is **not** read by default; only via `context.fileName` | G (config example only); memoryTool.ts (`DEFAULT_CONTEXT_FILENAME = 'GEMINI.md'`) |
| `@file` imports: relative or absolute, max depth 5, ignored inside code spans and fenced blocks, missing file → error comment, must stay inside the project boundary | G; docs/reference/memport.md; memoryImportProcessor.ts |
| `.gitignore` does not affect context-file discovery | memoryDiscovery.ts (only `fs.access`) |
| Skills: `<cwd>/.gemini/skills`, `<cwd>/.agents/skills`, `~/.gemini/skills`, `~/.agents/skills`; one level (`<dir>/*/SKILL.md`); name + description at start, body on activation | docs/cli/skills.md; skillLoader.ts |
| Headless: `gemini -p "<prompt>" -o json --approval-mode yolo --skip-trust` | docs/cli/headless.md, cli-reference.md |

## Not modelled

`context.fileName` (adds names in front of GEMINI.md), `context.includeDirectories`, extensions'
context files, private project memory, folder trust (untrusted folder → no project files load;
default on), lexicographic sorting of project paths.

## Ambiguous

- docs/reference/configuration.md still describes a start-up scan below cwd (`discoveryMaxDirs`); G and the source say just-in-time. Modelled: just in time.
- Folder-trust default: trusted-folders.md says off, configuration.md and source say on.

## Symlinked skill folders (checked 2026-12-15)

- Modelled (`symlinkedFolders`, since 0.29.0): `/skills link <path>` installs a skill by creating a
  symlink to its folder in `.gemini/skills` or `~/.gemini/skills`,
  https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md (implemented in
  https://github.com/google-gemini/gemini-cli/pull/18295).
- Caveat: when two scanned roots lead to the same folder (`.gemini` linked to `.agents`), Gemini
  CLI lists the skill twice with a conflict warning (issue 28944, closed as not planned).

## Subagents, MCP servers and hooks (checked 2026-12-15, M9)

- Subagents: `.gemini/agents/*.md` (cwd, flat, `_`-prefixed skipped) and `~/.gemini/agents/`;
  `name` and `description` required. docs/core/subagents.md; packages/core/src/agents/.
- MCP: `mcpServers` in `.gemini/settings.json` (cwd per the source, "project root" per the docs)
  and `~/.gemini/settings.json`; untrusted folders don't connect MCP servers.
  docs/tools/mcp-server.md, docs/reference/configuration.md.
- Hooks: `hooks` in `.gemini/settings.json` and `~/.gemini/settings.json`; event names differ
  from Claude Code (`BeforeTool`). docs/hooks/index.md.
- No rules folder: everything is GEMINI.md (or the configured context file).
