# Launch survey

How the numbers in `docs/launch/analysis.md` were produced. Everything here reads public
repositories only and runs heedcheck offline on them.

1. **Sample.** The 1,000 most-starred GitHub repositories (search API, `stars:>5000`, sorted by
   stars, archived ones dropped). `sample.py` checks, with batched GraphQL queries, which of them
   have `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`
   or `.cursor/rules` at the root; repositories with `AGENTS.md` or `CLAUDE.md` form the sample.
2. **Fetch.** `fetch.sh owner/name out/` makes a shallow, blob-less clone, checks out only
   instruction-related files (the patterns in the script) and creates empty placeholders for
   every other tracked path.
3. **Analyse.** `node aggregate.mjs dist/cli.js out/` runs `heedcheck --json --no-home` on each
   fetched repository and prints the statistics, start-set only.

Limits: placeholders are empty, so an import that points into a file outside the checked-out
patterns can't be followed further; symlinked instruction files resolve only if their target was
checked out; numbers describe each repository's default branch on the day of the run, as the
specs describe the agents on that day.
