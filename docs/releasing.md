# Releasing heedcheck

Releases are published to npm by the [Publish workflow](../.github/workflows/publish.yml) with
npm Trusted Publishing: no npm token exists anywhere, and nothing is published until the
maintainer approves the run in the `npm-release` environment.

## 1. Prepare the version (pull request)

On a branch, then merge it to `main` after CI is green:

```bash
npm version 0.1.2 --no-git-tag-version   # package.json and package-lock.json
UPDATE_GOLDEN=1 npm test                 # JSON golden files record the version; read the diff
```

In `CHANGELOG.md`, rename `## [Unreleased]` to `## [0.1.2] - YYYY-MM-DD`, add a new empty
`## [Unreleased]` above it, and update the link definitions at the bottom. The workflow copies
that section into the GitHub release and stops before publishing if it is missing.

## 2. Start the release

**From the GitHub UI (recommended):** right after the version bump is merged, Actions →
**Publish** → **Run workflow** → branch `main`, version `0.1.2` → **Run workflow**. It tags the
commit at the tip of `main` when the run starts, so don't let unrelated merges slip in between.

**From a terminal:** push a tag on the merged commit:

```bash
git switch main && git pull
git tag -a v0.1.2 -m "heedcheck 0.1.2" && git push origin v0.1.2
```

Don't create the release on the GitHub Releases page: that creates the GitHub release before
npm has the package. The workflow creates it.

## 3. Approve

Open the run (Actions → Publish). After the build job passes it waits for the `npm-release`
environment: **Review deployments** → tick `npm-release` → **Approve and deploy**.

The workflow then:

1. publishes the tarball it built to npm (versions with a hyphen, such as `0.2.0-beta.1`, go to
   the `next` dist-tag, not `latest`);
2. creates the tag `v0.1.2` (when started from the UI) and the GitHub release, with the
   CHANGELOG section and the tarball attached.

## When something fails

Nothing reaches npm before the approval, and the GitHub release (and, for a run started from
the UI, the tag) is created only after npm accepts the package. So a failed run can be retried:
open it and use **Re-run failed jobs**. A re-run skips the npm step if the version is already
there. Don't start a new run for a version that is already on npm; the workflow refuses it.

| Error | Fix |
| --- | --- |
| `package.json on this commit says …` | merge the version bump first |
| `CHANGELOG.md has no section for …` | add the section, merge, run again |
| `Tag v… already exists` | that version was already released; pick a new one |
| `Run this workflow from the main branch` | choose `main` in the Run workflow menu |
| `The version must look like 1.2.3 or 1.2.3-beta.1.` | type the version without spaces, as in package.json |
| `heedcheck@… is already on npm` | re-run the failed jobs of the run that published it |
| `Tag v… points at …, not at the published commit` | someone pushed that tag meanwhile; delete it or make the release by hand |
| npm `E404` or `ENEEDAUTH` / "Unable to authenticate" on publish | the Trusted Publisher on npmjs.com doesn't match: GitHub Actions, `illiastrelia/heedcheck`, `publish.yml`, environment `npm-release`, **Allow npm publish** ticked |
| `A draft release for v… exists` | publish or delete the draft on the Releases page, then re-run |
