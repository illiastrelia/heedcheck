# Changelog

All notable changes to heedcheck. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-15

### Added

- `--agents <names>` for the report, `fix`, `badge` and `--ci` (it was `test` only), with
  everyday names (`chatgpt` / `openai` for Codex, `claude`, `gemini`, `copilot`, `grok`). The
  choice can be saved in `.heedcheck.json` as `{ "agents": [...] }`.
- With chosen agents: a "Skills … doesn't get" section per agent, listing skills other agents get
  that it misses (`skill-missing`) and skills whose copy differs from another agent's
  (`skill-differs`); identical copies are not listed. User-level skills get their own block.
- `fix` shares a missing skill: it moves the folder into a skills folder the chosen agents read
  and leaves a symlink where other agents still need it. The diff applies with `git apply`.
- The gaps cover rules, subagents, MCP servers and hooks too, one section each, with findings
  `rule-missing`, `agent-missing`, `mcp-missing`, `hook-missing` and `rule-differs`,
  `agent-differs`, `mcp-differs`. Specs gain `agents-dir`, `mcp-config` and `hooks-config`
  rules (sourced, for all six agents); MCP servers compare across JSON and TOML by command and
  arguments or URL, never by env or header values. `fix` advises where each item would go.
- Skill folders that are symlinks are followed for the agents documented to do so (Claude Code,
  Codex CLI, Gemini CLI, Copilot CLI), each with its source in the spec.
- `unreadable-config` (info): an MCP or hooks config file that doesn't parse is reported instead
  of counting as empty.

### Changed

- `heedcheck test --agents` keeps every agent's files in the canary inventory, so files other
  agents load stay checked as not loaded.
- `smol-toml` (bundled, dev dependency) reads Codex CLI and Grok CLI TOML configs; still no
  runtime dependencies.

## [0.1.2] - 2026-12-13

### Changed

- README: the milestone roadmap is removed (the milestones are done; `docs/plan.md` keeps the
  history).
- Releases are published from GitHub Actions with npm provenance, and each one gets a GitHub
  release with its notes and tarball ([docs/releasing.md](https://github.com/illiastrelia/heedcheck/blob/main/docs/releasing.md)).

## [0.1.1] - 2026-12-13

### Changed

- No runtime dependencies: `yaml`, `picomatch` and `ignore` are bundled into `dist/cli.js`, so
  installing heedcheck adds one package instead of four. Their license notices ship in
  `dist/THIRD_PARTY_LICENSES.txt`. A security fix in one of them now arrives with a heedcheck
  release rather than through `npm update`.

## [0.1.0] - 2026-12-12

First release.

### Added

- `heedcheck [path]`: simulates how Claude Code, Codex CLI, Gemini CLI, Cursor (Agents Window),
  Grok CLI and GitHub Copilot CLI load instruction files, from sourced specs in `specs/agents/`,
  and reports per agent what loads at start, on demand, or not at all, and why.
- 17 kinds of finding, including broken and too-deep imports, dead globs, agents that get no project
  instructions, empty overrides, size limits, conflicting and diverging instructions.
- `heedcheck fix`: safe fixes shown as a unified diff, applied after confirmation, re-simulated
  before they're offered, then a before → after summary.
- `--ci`, `--fail-on`, `--format json|sarif`, `--output`, a GitHub Action, and `heedcheck badge`.
- `heedcheck test`: optional canary compliance tests against installed agents, in a temporary
  copy, with deterministic checks.

[Unreleased]: https://github.com/illiastrelia/heedcheck/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/illiastrelia/heedcheck/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/illiastrelia/heedcheck/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/illiastrelia/heedcheck/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/illiastrelia/heedcheck/releases/tag/v0.1.0
