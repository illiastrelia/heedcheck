# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub's
[private vulnerability reporting](https://github.com/illiastrelia/heedcheck/security/advisories/new)
(the **Report a vulnerability** button on the repository's Security tab). Don't open a public issue,
pull request or discussion for them.

Include what you found, how to reproduce it, and which version or commit you tested. You'll get a
reply in the advisory thread; once a fix is released, the advisory is published with credit to
you unless you'd rather stay anonymous.

## Supported versions

heedcheck is pre-1.0 and has no releases yet; security fixes land on `main`. Once releases
start, only the latest one gets fixes.

## What counts

heedcheck reads instruction files and, with `fix`, writes them. Things we especially want to hear
about (some of these commands are still on the [roadmap](docs/plan.md)):

- heedcheck sending file contents over the network outside `heedcheck test` and `--deep`;
- `fix` writing files outside the project, or writing without showing a diff and asking first;
- path handling that lets a crafted instruction file (an import, a glob, a symlink) read or write
  outside the directories heedcheck is meant to look at;
- secrets or absolute home paths ending up in `--json` or SARIF output.
