# AGENTS.md: heedcheck

heedcheck checks whether each coding agent (Claude Code, Codex CLI, Gemini CLI, Cursor, GitHub
Copilot) actually loads a project's instruction files, by simulating each agent's loading rules
offline, and optionally tests whether the agent obeys them. Design: [docs/design.md](docs/design.md).
Milestones: [docs/plan.md](docs/plan.md). Work one milestone at a time, from the plan.

## Commands

```bash
npm install
npm run build        # bundle src/cli.ts into dist/cli.js (esbuild, scripts/build.ts)
npm test             # vitest; builds the bundle first, then tests it
npm run typecheck    # tsc --noEmit (TypeScript 7)
npm run lint         # biome ci .   (npm run format to auto-fix)
npm run dev -- --help                    # run the CLI from source (Node type stripping)
npm run dev -- --no-home .              # run it on this repo
UPDATE_GOLDEN=1 npm test                 # accept new golden output (read the diff first!)
```

Run `typecheck`, `lint` and `test` before every commit. Node.js 22.18+.

## Architecture

One pipeline, one folder per stage under `src/`:

| Stage | Folder | Does |
| --- | --- | --- |
| discover | `src/discover/` | walk `cwd`, its parents up to the git root, and `home`; collect known instruction files |
| parse | `src/parse/` | Markdown structure, YAML frontmatter, imports; resolve import targets |
| simulate | `src/simulate/` | apply each spec in `specs/agents/*.yaml`: start set, conditional group, unreachable |
| check | `src/check/` | findings: broken imports, dead globs, empty/duplicate files, divergence, conflicts, tokens |
| report | `src/report/` | terminal tree (default), `--json`, SARIF (`sarif.ts`), badge |
| fix | `src/fix/` | fix providers per finding type; diff, confirm, write, re-run |

Other places:

- `src/cli.ts`: process entry (real stdin/stdout, home, cwd). `src/main.ts`: argument parsing and
  commands, with everything injected so tests can call it. `src/meta.ts`: name and version. Use
  `NAME` instead of writing the project name in code.
- `specs/agents/<agent>.yaml`: one loading spec per agent product surface. `specs/schema.json`
  validates them. Specs use a closed set of named behaviours built into `src/simulate/`.
- `test/fixtures/<scenario>.txt`: one fake repo per file (format in `test/harness.ts`), with
  `<scenario>.expected.txt` / `.expected.json` golden output. `test/*.test.ts`: tests.
- `docs/research/<agent>.md`: what each agent's docs say, with sources; specs are built from these.
- `skills/heedcheck/`: the skill shipped to users. `.claude/skills/`: skills for working on this repo.

## Hard rules

1. The default mode and `--ci` mode are **deterministic and offline**: same input, same output,
   byte for byte. No network, no clocks, no randomness, stable sort orders.
2. **Never send file contents to a network service** outside `heedcheck test` and `--deep`, and
   there only when the user runs that command.
3. Every spec rule has a `source` URL (official docs or changelog) and a `checked` date. Do not
   invent loading rules; if you can't cite it, it is not a rule. A spec is `status: verified` only
   when every rule is sourced.
4. `fix` always shows a unified diff and gets confirmation (or `--yes`) before writing anything.
5. Discovery takes `home` and `cwd` as parameters. Never read `os.homedir()`, `process.cwd()`
   or `process.env` below `src/cli.ts`, so tests stay hermetic.
6. Output is POSIX paths on every OS. Home paths are always shown as `~/…`. JSON and SARIF never
   contain absolute home paths or file contents beyond the excerpt of the offending line.
7. Keep startup fast and the package dependency-free: libraries are bundled into `dist/cli.js`, so
   add them to `devDependencies`, never `dependencies`. Check a library's current docs and version before
   adding it, and say why in the PR.
8. Ask the user before any outward action: creating the GitHub repo, pushing, publishing to npm.

## Testing conventions

- **New check** → a fixture that triggers it, a fixture that must not trigger it, and a golden
  expected output. Use the `add-check` skill.
- **New or changed spec rule** → a fixture that proves the behaviour. Use the `add-agent-spec` skill.
- Golden files use LF line endings and POSIX paths; never update them blindly, read the diff.
- Tests must not touch the real home directory or network.

## Fixtures

Fixtures are single text files (`-- path --` sections) that the tests unpack into a temp
directory, so no agent working on this repo ever loads the instruction files inside them. Don't
add real `CLAUDE.md` / `AGENTS.md` files under `test/`.

## Adding or updating an agent

Follow `.claude/skills/add-agent-spec/SKILL.md`. To check a spec against a real installed agent,
use `.claude/skills/verify-agent-behavior/SKILL.md` (it may cost API usage, ask first).

## Commits

Conventional commits: `feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`, and
`spec(<agent>):` for spec changes. One logical change per commit.

## Milestone workflow

One branch and pull request per milestone; never push to `main`. When the implementation is
done, run an independent review with the `review-milestone` skill
(`.claude/skills/review-milestone/SKILL.md`), fix what it confirms, then merge once CI is green.
