# Research notes: Codex CLI

Checked 2026-12-12. developers.openai.com/codex now redirects to learn.chatgpt.com/docs.
Key page re-read by hand: https://learn.chatgpt.com/docs/agent-configuration/agents-md (A).
Source code references: openai/codex@48056df0 (codex-rs/core/src/agents_md.rs), release rust-v0.177.0.

## Modelled in `specs/agents/codex.yaml`

| Rule | Source |
| --- | --- |
| Global: `~/.codex/AGENTS.override.md` if it exists, else `~/.codex/AGENTS.md`; first non-empty only | A |
| Project: from project root (git root by default) down to cwd; cwd only outside a project; in each directory `AGENTS.override.md`, then `AGENTS.md`, then fallback names; at most one file per directory | A |
| Concatenated root-down; nearer files override by coming later | A |
| Empty files skipped; stops adding project files once combined size reaches `project_doc_max_bytes` (32 KiB default); the overflowing file is truncated | A; agents_md.rs |
| Global file not counted against the budget | agents_md_manager.rs |
| Built once at start; nothing below cwd is loaded by the harness. The base prompt tells the model to look for AGENTS.md when working in a subdirectory (model-driven, so modelled as conditional "may be read by the model") | A; protocol/src/prompts/base_instructions/default.md |
| No import syntax: `@path` is plain text | A (none documented); agents_md.rs |
| Skills: `.agents/skills` in every directory from cwd up to the repo root; `~/.agents/skills`; name + description at start, SKILL.md body when used; `name` and `description` required | https://learn.chatgpt.com/docs/build-skills |
| Headless: `codex exec "<prompt>"`, final message on stdout. The sandbox "defaults to configuration" (`--sandbox read-only|workspace-write|danger-full-access`); `--skip-git-repo-check` allows running outside a trusted Git repository. `--ephemeral` runs "without persisting session rollout files to disk". `heedcheck test` passes `--sandbox read-only`, `--skip-git-repo-check` and `--ephemeral` | https://learn.chatgpt.com/docs/developer-commands?surface=cli; https://learn.chatgpt.com/docs/non-interactive-mode |

## Not modelled

`project_doc_fallback_filenames` (default empty), `project_root_markers`, `CODEX_HOME`,
`model_instructions_file`, trust levels, `/etc/codex/skills`, deprecated `$CODEX_HOME/skills`,
`.codex/skills`.

## Surfaces

AGENTS.md applies on Desktop app, CLI, IDE extension and Cloud (glossary); no page says the IDE
discovers differently. One spec.

## Ambiguous

- Byte limit wording: config docs say "per file", A says "combined"; source says combined budget for project files. Modelled: combined.
- An empty `AGENTS.override.md` in a project directory is chosen and then skipped as empty (inferred from source, untested). Modelled: shadows AGENTS.md and contributes nothing, with a warning.

## Symlinked skill folders (checked 2026-12-15)

- Modelled (`symlinkedFolders`, since 0.80.0): "Codex supports symlinked skill folders and
  follows the symlink target", https://learn.chatgpt.com/docs/build-skills; added in
  https://github.com/openai/codex/pull/8801 (user, admin and repo scopes; not the bundled system
  scope). A `SKILL.md` that is itself a file symlink is ignored (loader tests); not modelled.

## Subagents, MCP servers and hooks (checked 2026-12-15, M9)

- Subagents: TOML files in `.codex/agents/` (every `.codex` from the project root to cwd,
  trusted projects only) and `~/.codex/agents/`; identity is the `name` key; instructions in
  `developer_instructions`. https://learn.chatgpt.com/docs/agent-configuration/subagents
  (discovery details from codex-rs/agent-roles/src/loader.rs).
- MCP: `[mcp_servers.<name>]` in `.codex/config.toml` (trusted projects; closest layer wins,
  tables merge field by field: the merge is not modelled) and `~/.codex/config.toml`.
  https://learn.chatgpt.com/docs/extend/mcp,
  https://learn.chatgpt.com/docs/config-file/config-advanced
- Hooks: `.codex/hooks.json` or `[hooks]` in `.codex/config.toml` (project layers, trusted, each
  hook reviewed by hash), and the same in `~/.codex`. https://learn.chatgpt.com/docs/hooks
- Custom prompts (`~/.codex/prompts`) were removed in rust-v0.118.0 (PR #16115); no commands.
- No rules folder: everything is AGENTS.md.

## Nested skill folders (checked 2026-12-16)

The docs (https://learn.chatgpt.com/docs/build-skills) say only that Codex "scans `.agents/skills`"
in each directory from cwd to the repo root; nothing on depth. The loader, openai/codex@709e721f:

- Modelled (`recursive: true`, `maxDepth: 6`): repo and user roots use
  `SkillDiscoveryMode::Recursive` → `SkillDiscoveryLayout::Host`
  (https://github.com/openai/codex/blob/709e721fb1c718dc7c5d126693015fa08b3497b7/codex-rs/ext/skills/src/loader/host.rs#L103-L109, #L159-L163), walked with
  `max_depth: MAX_SCAN_DEPTH` (https://github.com/openai/codex/blob/709e721fb1c718dc7c5d126693015fa08b3497b7/codex-rs/ext/skills/src/loader/discovery.rs#L58-L75), where
  `MAX_SCAN_DEPTH: usize = 6` (https://github.com/openai/codex/blob/709e721fb1c718dc7c5d126693015fa08b3497b7/codex-rs/ext/skills/src/loader/mod.rs#L27-L28). The loader test finds
  `d0/d1/d2/d3/d4/d5/SKILL.md` and not `d0/…/d6/SKILL.md`
  (https://github.com/openai/codex/blob/709e721fb1c718dc7c5d126693015fa08b3497b7/codex-rs/ext/skills/src/loader/discovery_tests.rs#L98-L119): at most 6 folders between
  `.agents/skills` and `SKILL.md`.
- Every `SKILL.md` in the walk is a skill, including one inside another skill's folder
  (discovery.rs#L140-L152). heedcheck lists both for Codex; the skill-gaps check still treats the
  inner one as part of the outer skill.
- Hidden folders are pruned (`prune_hidden_directories`, discovery.rs#L74, #L178-L190); already
  modelled for every agent.
- Not modelled: the per-root limits `MAX_SKILLS_DIRS_PER_ROOT = 2000` and 20,000 entries. Codex
  follows directory symlinks at every level of the walk (`follow_directory_symlinks`,
  discovery.rs#L73), so it also finds `SKILL.md` files deeper inside a symlinked folder (for
  example `.agents/skills/pack -> …` holding `pack/foo/SKILL.md`, or a skill nested inside a
  symlinked skill: open issue https://github.com/openai/codex/issues/22275). heedcheck reads only
  `<link>/SKILL.md` of each top-level symlinked folder, and follows no deeper symlinks.
- Confirmed on a real repo (2026-12-16): a Codex session's injected skill list contained a skill at
  `.agents/skills/<group>/<skill>/SKILL.md`.

## Explicit-only skills (checked 2026-12-16, not modelled yet)

"`allow_implicit_invocation` (default: `true`): When `false`, Codex won't implicitly invoke the
skill based on user prompt; explicit `$skill` invocation still works." The setting lives in
`agents/openai.yaml` inside the skill folder, under `policy`
(https://learn.chatgpt.com/docs/build-skills). In code such a skill is hidden from the prompt's skill
list (https://github.com/openai/codex/blob/709e721fb1c718dc7c5d126693015fa08b3497b7/codex-rs/ext/skills/src/provider/host.rs#L189-L191) but still selectable by `$name`
(https://github.com/openai/codex/blob/709e721fb1c718dc7c5d126693015fa08b3497b7/codex-rs/ext/skills/tests/skills_extension.rs#L3135-L3212). heedcheck still reports these as "picked by
description"; showing them as explicit-only needs a report change, best done together with Claude
Code's `disable-model-invocation: true`.

