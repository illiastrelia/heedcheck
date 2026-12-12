# Draft: "1 in 5 repos with both CLAUDE.md and AGENTS.md never give Claude Code the AGENTS.md"

> Draft for the maintainer to review and publish. Numbers from a run on 2026-12-12 with
> heedcheck 0.1.0; method and scripts in `scripts/survey/`. Every number below was checked by
> hand against the files, not only taken from the tool's output. No repository is named.

---

Coding agents read instruction files: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Cursor rules,
Copilot instructions. Each agent has its own rules for which of those it loads, and they don't
agree. So I checked what the most popular repositories on GitHub actually give each agent.

## What I looked at

- The **1,000 most-starred repositories** on GitHub; 969 were reachable and not archived.
- **392 of them (40%)** have an `AGENTS.md` or a `CLAUDE.md` at the root: 361 have `AGENTS.md`,
  195 have `CLAUDE.md`, 164 have both.
- For each, I ran [heedcheck](https://github.com/illiastrelia/heedcheck), which simulates how
  Claude Code, Codex CLI, Gemini CLI, Cursor, Grok CLI and Copilot CLI load instruction files,
  using rules taken from each agent's official documentation. Only files loaded at session start
  are counted.

## What I found

**1. Two files, one of them unread.** Claude Code reads `AGENTS.md` only when there is no
`CLAUDE.md` ([docs](https://code.claude.com/docs/en/memory)). Of the 164 repositories that have
both:

- 51 make one a symlink to the other, and 76 have `CLAUDE.md` import `AGENTS.md` (`@AGENTS.md`).
  Claude Code gets the shared content. This is the pattern that works.
- 2 keep identical copies. That works until someone edits one of them.
- **35 (21%) keep two different files, and Claude Code never loads `AGENTS.md`.** In 19 of those,
  `CLAUDE.md` mentions `AGENTS.md` in prose ("see AGENTS.md"), so the agent may go and read it
  with a tool, but nothing makes it.

**2. Codex sees nothing in 31 repositories (8%).** Codex CLI reads `AGENTS.md` and its override
file, not `CLAUDE.md` ([docs](https://learn.chatgpt.com/docs/agent-configuration/agents-md)).
31 repositories have only a `CLAUDE.md`.

**3. Codex cuts long instructions.** Codex stops adding project instructions at 32 KiB combined
by default. **15 repositories (4%)** go over it, the largest with about 71 KB, so the end of their
instructions never reaches the model.

**4. Gemini CLI, with default settings, gets nothing in 96%.** Only 17 of the 969 repositories
have a `GEMINI.md`. Gemini CLI can be configured to read `AGENTS.md` (`context.fileName`), so
for people who did that, this number doesn't apply; out of the box, it does.

**5. Broken imports in 8 repositories (2%).** An `@path` import points at a file that isn't in
the repository. Some are deliberate (a gitignored `CLAUDE.local.md`), some are copies of a file
moved to a different folder, where the relative path no longer resolves.

**6. Only 15 repositories (4%) give project instructions to all six agents**, mostly because of
Gemini CLI.

## What to do about it

- Keep one source of truth. `AGENTS.md` is read by the most agents; make `CLAUDE.md` either a
  symlink to it or a file that imports it (`@AGENTS.md`), and add a `GEMINI.md` with
  `@AGENTS.md` if your contributors use Gemini CLI.
- Keep instructions short enough for Codex's 32 KiB, or split them across nested directories.
- Check it in CI. `npx heedcheck` shows, per agent, what loads and why; `npx heedcheck fix` makes
  the changes above, shows the diff and asks first; `heedcheck --ci` fails a build when an import
  breaks.

## How this was measured, and what it doesn't measure

- Repositories were cloned without file contents; only instruction-related files were checked
  out, and every other path was created as an empty placeholder so that globs and imports could
  be checked against the real tree. Three repositories where an instruction file is a symlink to
  a file outside those patterns were excluded from the Codex count.
- heedcheck simulates documented behaviour. It doesn't run the agents (that's what
  `heedcheck test` is for, and on its first run it matched Claude Code and Codex CLI exactly),
  and it doesn't know about personal settings, for example a Gemini CLI configured to read
  `AGENTS.md`.
- Agents change. The rules used are versioned in the repository with their sources and the date
  they were checked.
