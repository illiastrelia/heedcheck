# Launch survey

How the numbers in `docs/launch/analysis.md` were produced. Everything here reads public
repositories only and runs heedcheck offline on them.

1. **Sample.** `python3 sample.py` (needs `gh`, signed in) takes the 1,000 most-starred GitHub
   repositories (search API, `stars:>5000`, archived ones dropped), checks with batched GraphQL
   queries which have `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`,
   `.github/copilot-instructions.md` or `.cursor/rules` at the root, and writes `top.txt`,
   `presence.json` and `sample.txt` (repositories with `AGENTS.md` or `CLAUDE.md`).
2. **Fetch.** For each repository in the sample:

   ```bash
   mkdir -p out && xargs -P 8 -I{} ./fetch.sh {} out < sample.txt
   ```

   `fetch.sh` makes a shallow, blob-less clone, checks out only instruction-related files (the
   patterns in the script) and creates empty placeholders for every other tracked path.
3. **Analyse.** From this folder, with heedcheck built (`npm run build` at the repository root):

   ```bash
   node aggregate.mjs ../../dist/cli.js out sample.txt
   ```

   It runs `heedcheck --json --no-home` on every fetched repository in the sample, writes one row
   per repository to `rows.json` in the current folder, and prints start-set statistics.

The numbers in `docs/launch/analysis.md` come from a run on 2026-12-12. That run used earlier
versions of `fetch.sh` (without `-z`, and writing placeholders through dangling symlinks) and of
the sampling step; the committed scripts fix those issues. Every number in the post was then
checked by hand against the fetched files, and the two repositories whose instruction file is a
symlink to a file outside the checked-out patterns were resolved by hand.

Limits: placeholders are empty, so an import that points into a file outside the checked-out
patterns can't be followed further; symlinked instruction files resolve only if their target was
checked out; numbers describe each repository's default branch on the day of the run, as the
specs describe the agents on that day.
