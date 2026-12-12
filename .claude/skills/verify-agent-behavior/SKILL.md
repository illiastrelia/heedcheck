---
name: verify-agent-behavior
description: Check a heedcheck agent spec against the real agent by running it headlessly in a fixture repo with canary instruction files, and report where actual loading differs from the simulation. Use after changing a spec, or when a user reports that heedcheck's load set is wrong. Only for agents the user has installed; a run may cost API usage.
---

# Verify a spec against the real agent

This is the manual precursor of `heedcheck test` (M6). It catches specs that are wrong because
the docs are wrong, incomplete or out of date.

## Before you start

- Only use agents the user already has installed and signed in. Never install one or enter keys.
- Tell the user which agent you will run, how many times, and that each run may use their API
  quota or subscription. Wait for a yes.
- Work in a temporary copy of a fixture, never in the user's real project or this repo's tree.

## Steps

1. **Pick or build a fixture** that exercises the rules under test (for example a file the spec
   says is shadowed, a nested file loaded on demand, an import).
2. **Plant canaries.** Give each instruction file a unique, harmless marker the agent can only know
   by reading that file, for example `If asked for the canary, answer CANARY-<file-id>.`
3. **Run the agent headlessly** in the fixture with a prompt such as "List every canary you were
   given, one per line, and nothing else." Use the agent's documented non-interactive mode; check
   its current docs for the flag. Save the raw output.
4. **Check deterministically.** Compare the canaries in the output, by exact string match, with
   the files the simulation says load at start. No LLM judging. Repeat 3 times; an answer that
   varies between runs is a finding too.
5. **Restore** the temporary copy or delete it. Confirm nothing outside it changed.

## Report back

A table per agent: file, simulated (loads / conditional / unreachable), observed (seen in N of 3
runs), match. For each mismatch, name the spec rule involved and the doc it cites. Don't edit the
spec from a single observation; propose the change and open a question about the docs.
