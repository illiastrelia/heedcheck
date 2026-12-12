"""Build the survey sample: the 1,000 most-starred GitHub repositories that ship instruction files.

Usage: python3 sample.py  (needs the GitHub CLI, `gh`, signed in; writes top.txt, presence.json,
sample.txt). Only public metadata is read.
"""

import json
import subprocess
import time

FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md", ".cursor/rules"]


def gh(*args: str) -> str:
    return subprocess.run(["gh", *args], capture_output=True, text=True, check=False).stdout


def top_repos() -> list[str]:
    repos: list[str] = []
    for page in range(1, 11):
        out = gh("api", "-X", "GET", "search/repositories", "-f", "q=stars:>5000", "-f", "sort=stars",
                 "-f", "order=desc", "-f", "per_page=100", "-f", f"page={page}",
                 "--jq", '.items[] | select(.archived == false) | .full_name')
        repos += out.split()
        time.sleep(3)
    return repos


def presence(batch: list[str]) -> dict[str, list[str]] | None:
    parts = []
    for j, repo in enumerate(batch):
        owner, name = repo.split("/")
        fields = " ".join(f'f{k}: object(expression: "HEAD:{f}") {{ id }}' for k, f in enumerate(FILES))
        parts.append(f'r{j}: repository(owner: "{owner}", name: "{name}") {{ {fields} }}')
    try:
        data = json.loads(gh("api", "graphql", "-f", "query=query {" + " ".join(parts) + "}")).get("data") or {}
    except json.JSONDecodeError:
        return None
    return {r: [f for k, f in enumerate(FILES) if (data.get(f"r{j}") or {}).get(f"f{k}")]
            for j, r in enumerate(batch) if data.get(f"r{j}") is not None}


def main() -> None:
    repos = top_repos()
    open("top.txt", "w").write("\n".join(repos) + "\n")
    found: dict[str, list[str]] = {}
    for i in range(0, len(repos), 20):
        batch = repos[i:i + 20]
        got = presence(batch)
        if got is None:  # one bad repository (renamed, private) fails the batch: retry one by one
            got = {}
            for r in batch:
                got.update(presence([r]) or {})
        found.update(got)
    json.dump(found, open("presence.json", "w"), indent=1)
    sample = sorted(r for r, v in found.items() if "AGENTS.md" in v or "CLAUDE.md" in v)
    open("sample.txt", "w").write("\n".join(sample) + "\n")
    print(f"checked {len(found)}; sample {len(sample)}")


if __name__ == "__main__":
    main()
