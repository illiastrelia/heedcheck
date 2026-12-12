#!/usr/bin/env bash
# Usage: scripts/survey/fetch.sh owner/name <out dir>
#
# Shallow, blob-less clone of a public GitHub repository; checks out only instruction-related
# files and creates empty placeholders for every other tracked path, so globs and imports can be
# checked against the real tree without downloading the code.
set -euo pipefail
repo="$1"
out="$(cd "$2" && pwd)"
dir="$out/${repo//\//__}"
[ -d "$dir/.done" ] && exit 0
rm -rf "$dir"
mkdir -p "$dir"
git clone -q --depth 1 --filter=blob:none --no-checkout "https://github.com/$repo.git" "$dir/repo" 2>/dev/null \
  || { echo "clone failed: $repo" >&2; exit 0; }
cd "$dir/repo"
git sparse-checkout init --no-cone 2>/dev/null
cat > .git/info/sparse-checkout <<'PAT'
AGENTS.md
AGENTS.override.md
AGENT.md
Agents.md
CLAUDE.md
Claude.md
CLAUDE.local.md
GEMINI.md
.cursorrules
.gitignore
copilot-instructions.md
*.instructions.md
*.mdc
/.claude/
/.cursor/
/.agents/
/.gemini/
/.grok/
/.codex/
/.github/skills/
/docs/*.md
PAT
git checkout -q HEAD 2>/dev/null || true
# -z: paths with non-ASCII characters aren't quoted.
git ls-tree -r -z --name-only HEAD | while IFS= read -r -d '' f; do
  [ -e "$f" ] || [ -L "$f" ] && continue
  mkdir -p "$(dirname "$f")" 2>/dev/null && : > "$f" 2>/dev/null || true
done
mkdir -p "$dir/.done"
