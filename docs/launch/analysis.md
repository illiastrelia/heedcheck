# Draft: "1 in 5 repos with both CLAUDE.md and AGENTS.md never give Claude Code the AGENTS.md"

> Draft for the maintainer to review and publish. Numbers from a run on 2026-12-12 with
> heedcheck 0.1.0, corrected by hand where the fetch method couldn't resolve a symlink (the tool's
> raw output says 34 for Codex and 15 for all six agents; see the method section); method and scripts in `scripts/survey/`. Every number below was checked by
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
  using rules taken from each agent's official documentation. Except where noted, only files
  loaded at session start are counted.

## What I found

**1. Two files, one of them unread.** Claude Code reads `AGENTS.md` only when there is no
`CLAUDE.md` ([docs](https://code.claude.com/docs/en/memory)). Of the 164 repositories that have
both:

- 51 make one a symlink to the other, and 76 have `CLAUDE.md` import `AGENTS.md` (`@AGENTS.md`).
  Claude Code gets the shared content. This is the pattern that works.
- 2 keep identical copies. That works until someone edits one of them.
- **35 (21%) keep two different files, and Claude Code never loads `AGENTS.md`.** In 18 of those,
  `CLAUDE.md` mentions `AGENTS.md` in prose ("see AGENTS.md"), so the agent may go and read it
  with a tool, but nothing makes it.

**2. Codex sees nothing in 32 repositories (8%).** Codex CLI reads `AGENTS.md` and its override
file, not `CLAUDE.md` ([docs](https://learn.chatgpt.com/docs/agent-configuration/agents-md)).
31 repositories have only a `CLAUDE.md`, and one has an empty `AGENTS.md`. (Codex can be
configured to read other names with `project_doc_fallback_filenames`; by default it doesn't.)

**3. Codex cuts long instructions.** Codex stops adding project instructions at 32 KiB combined
by default. **15 repositories (4%)** go over it, the largest with about 71 KB, so the end of their
instructions never reaches the model.

**4. Gemini CLI, with default settings, gets nothing in 96%** (376 of the 392). Among all 969
repositories, only 17 have a `GEMINI.md`. Gemini CLI can be configured to read `AGENTS.md` (`context.fileName`), so
for people who did that, this number doesn't apply; out of the box, it does.

**5. Imports of missing files in 8 repositories (2%)**, counting every instruction file,
including nested ones that load on demand: an `@path` import points at a file that isn't in the
repository. Four of them are in files loaded at start: three are deliberate local files that
aren't committed (such as a gitignored `CLAUDE.local.md`, which heedcheck reports as a note, not
an error) and one is an optional file. The other four are in nested files, for example a file
copied to a deeper folder where its relative import no longer resolves.

**6. Only 16 repositories (4%) give project instructions to all six agents**, mostly because of
Gemini CLI.

## What to do about it

- Keep one source of truth. `AGENTS.md` is read by the most agents; make `CLAUDE.md` either a
  symlink to it or a file that imports it (`@AGENTS.md`), and add a `GEMINI.md` with
  `@AGENTS.md` if your contributors use Gemini CLI.
- Keep instructions under Codex's 32 KiB (it counts every `AGENTS.md` from the repository root
  down to the folder you start it in), or raise `project_doc_max_bytes`.
- Check it in CI. `npx heedcheck` shows, per agent, what loads and why; `npx heedcheck fix` makes
  the changes above, shows the diff and asks first; `heedcheck --ci` fails a build when an import
  breaks.

## How this was measured, and what it doesn't measure

- Repositories were cloned without file contents; only instruction-related files were checked
  out, and every other path was created as an empty placeholder so that globs and imports could
  be checked against the real tree. In two repositories an instruction file is a symlink to a file
  outside those patterns (a `README` and an `AI-AGENTS.md`); I resolved those two by hand.
- heedcheck simulates documented behaviour; it doesn't run the agents. (`heedcheck test` does: in
  a two-run smoke test on one project, Claude Code and Codex CLI loaded exactly what the specs
  predict; the first Codex attempt needed a spec fix to run in an untrusted folder.) The
  simulation doesn't know about personal settings, for example a Gemini CLI configured to read
  `AGENTS.md`.
- Agents change. The rules used are versioned in the repository with their sources and the date
  they were checked.
