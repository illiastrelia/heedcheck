---
name: review-milestone
description: Independent review of a finished heedcheck milestone branch before its pull request is merged. Use after implementing a milestone (or any large change) and before merging; run it as a separate reviewer that has not seen the implementation reasoning.
---

# Review a milestone before merging

The implementer is the worst judge of their own work. This review is done by a reviewer that
gets the diff and the plan, not the implementer's conclusions. Its job is to find real defects,
not to approve.

## Who runs it

The implementer starts a separate reviewer (a subagent or another session) and gives it only:

- the branch name and base (`git diff main...<branch>`),
- the milestone section of `docs/plan.md` it claims to complete,
- this file.

Don't tell the reviewer what you think is right or what you already checked.

## What the reviewer does

1. **Read the milestone's goal and "done when"** in `docs/plan.md`. List each criterion and say
   whether the diff meets it, with evidence (file:line, test name, command output).
2. **Run the checks**: `npm ci && npm run typecheck && npm run lint && npm test && npm run build`,
   then run the CLI on at least two fixtures (`node dist/cli.js --no-home <dir>` on an unpacked
   fixture or on this repo) and read the output as a user would.
3. **Hunt for bugs** in the changed code, in this order:
   - correctness: wrong results for inputs the fixtures don't cover; try to construct one;
   - the hard rules in `AGENTS.md`: determinism (sorting, no clocks, no randomness), offline,
     no file contents in JSON beyond one-line excerpts, no absolute home paths in output,
     `fix` never writes without a diff and confirmation;
   - Windows: path separators, drive letters, CRLF;
   - spec accuracy: any rule or message that claims agent behaviour must match a cited source in
     `docs/research/`;
   - golden files: were they accepted blindly? Read a few and check they're right.
4. **Check the docs**: README, `docs/plan.md` checkboxes and `docs/design.md` match what was built.

## Report format

A list of findings, most severe first. Each: severity (`blocker`, `should-fix`, `nit`), file:line,
what is wrong, a concrete input that shows it, and a suggested fix. Then the done-when table.
Say "no blockers" explicitly if there are none. Don't edit files.

## After the review

The implementer verifies each finding (reproduce it), fixes blockers and should-fix items or
explains in the PR why not, re-runs the checks, and summarises the review in the pull request
description. Merge only when CI is green and no blocker is open.
