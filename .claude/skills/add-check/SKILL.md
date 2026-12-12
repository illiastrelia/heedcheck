---
name: add-check
description: Add a new static check to heedcheck (a finding about instruction files, such as a broken import, a dead glob or a conflict between rules). Use when implementing any new finding type in src/check/.
---

# Add a static check

Checks must be deterministic and offline, and their output is pinned by golden files. Work in
this order; don't write the implementation first.

## Steps

1. **Write the fixtures first.** In `test/fixtures/<check-name>.txt` (format in `test/harness.ts`), a minimal repo that triggers
   the check. Add a negative fixture (or a case in the same one) that looks similar but must not
   trigger it. 
2. **Write the golden expected output** (`<name>.expected.txt` and `.expected.json`), by hand,
   before the code exists, or generate it with `UPDATE_GOLDEN=1 npm test` and read every line. Use POSIX paths and `~/` for home. Decide the severity (error, warning, info)
   and the message wording now; keep messages short enough for one screenshot line.
3. **Implement it in `src/check/`.** A check receives the simulated load sets and parsed files; it
   must not read the filesystem, the clock, the network or `process.env` itself. Sort findings
   stably (by path, then line, then check id).
4. **Run the tests** until the golden files match: `npm run typecheck && npm run lint && npm test`.
   If you change a golden file, read the diff and say why in the commit.
5. **Document it** with one line in the README `## Checks` list: what it finds and an example.

## Report back

The check id, severity, fixtures added, and any false-positive risk you noticed.
