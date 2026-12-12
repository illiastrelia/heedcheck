<!-- Title: a conventional commit, e.g. `feat: …`, `fix: …`, `docs: …`, `spec(codex): …`. -->

## What and why

<!-- What does this change, and why? Link the issue it closes: "Closes #123". -->

## Checklist

- [ ] The PR title is a [conventional commit](https://www.conventionalcommits.org/) (`spec(<agent>):` for spec changes).
- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass locally.
- [ ] **Specs:** every new or changed rule has a `source` (official docs or changelog URL) and a `checked` date.
- [ ] **New check or spec rule:** there is a fixture that triggers it, one that must not, and a golden expected output.
- [ ] **Goldens:** if I ran `UPDATE_GOLDEN=1 npm test`, I read the golden diff and it is what I expected.
- [ ] The default and `--ci` modes stay deterministic and offline (no network, clocks or randomness; stable sort order).
- [ ] No file contents are sent to a network service outside `heedcheck test` and `--deep`.
- [ ] `fix` still shows a unified diff and asks for confirmation (or `--yes`) before writing.
- [ ] Output paths stay POSIX-style; home paths are shown as `~/…`. JSON and SARIF contain no absolute home paths and no file contents beyond the one-line excerpt.
- [ ] Code below `src/cli.ts` takes `home` and `cwd` as parameters (no `os.homedir()` or `process.cwd()`); tests don't touch the real home directory or the network.
- [ ] **New runtime dependency:** I checked its current docs and version, and the PR says why it is needed.
- [ ] Not applicable items are ticked or struck through, with a word on why.
