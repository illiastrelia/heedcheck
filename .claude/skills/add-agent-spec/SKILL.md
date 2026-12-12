---
name: add-agent-spec
description: Add or update a coding agent's loading spec in specs/agents/<agent>.yaml for heedcheck. Use when adding a new agent, when an agent's docs or changelog say its instruction-file loading changed, or when a spec rule is wrong or unsourced.
---

# Add or update an agent loading spec

A spec says which instruction files one agent product surface loads, from where, in what order,
and when. heedcheck's accuracy depends entirely on specs being right, so every rule must be
sourced. Never write a rule from memory.

## Steps

1. **Find the official docs.** The agent's own documentation site and changelog or release notes.
   Record each page URL in the spec's `docs:` list. Third-party posts are leads, not sources.
2. **Extract every loading rule.** For each, write down the exact statement, its URL and today's
   date. Cover:
   - instruction file names, and the scopes each is read from (home, parents up to the git root,
     project, subdirectories);
   - what loads at session start versus on demand, and the trigger for on-demand loading;
   - precedence and shadowing ("reads X only when Y is absent");
   - import or include syntax inside files;
   - how skills and rules are discovered and selected (frontmatter fields, globs, descriptions);
   - product surfaces (CLI, IDE, web) that behave differently. If one matters, split the spec.
   Answer each item in the spec's `research:` list, then delete the answered items.
3. **Write the YAML.** One rule per statement in `rules:`, each with `behaviour`, `params`,
   `start`, `source`, `checked` (YYYY-MM-DD), and `since` if the docs give a version or date.
   Use the existing named behaviours in `specs/schema.json`. If none fits, stop and describe the
   needed core behaviour to the user before adding it to `src/simulate/` and the schema.
4. **Add fixtures.** For each rule, a fixture under `test/fixtures/<agent>-<rule>/` that would
   produce a different report if the rule were wrong, plus its golden expected output.
5. **Run the tests**: `npm run typecheck && npm run lint && npm test`.
6. **Set the status.** `status: verified` only if every rule has a `source` and `checked` date and
   the `research:` list is empty. Otherwise leave `status: unverified` and say what is missing.

## Report back

List each rule with its source, anything the docs left ambiguous, and any rule you could not
source (do not add those). If the agent is installed, suggest the `verify-agent-behavior` skill.
