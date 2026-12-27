#!/usr/bin/env bash
set -euo pipefail
sha=${1:?Provide the full revision SHA.}
repo=${2:?Provide the GitHub repository.}
expected_run=${3:-}
[[ "$sha" =~ ^[a-f0-9]{40}$ ]]
git merge-base --is-ancestor "$sha" HEAD
gh api --paginate --slurp --method GET "repos/$repo/actions/workflows/ci.yml/runs" \
  -f head_sha="$sha" -f branch=main -f event=push -f per_page=100 |
  python3 -c '
import json
import sys

sha, repo, expected_run = sys.argv[1:]
pages = json.load(sys.stdin)
for page in pages:
    for run in page["workflow_runs"]:
        if ((not expected_run or str(run.get("id")) == expected_run)
                and run.get("head_sha") == sha and run.get("head_branch") == "main"
                and run.get("event") == "push" and run.get("status") == "completed"
                and run.get("conclusion") == "success"
                and (run.get("head_repository") or {}).get("full_name", "").lower() == repo.lower()):
            sys.exit(0)
sys.exit("No successful main push CI run for this revision.")
' "$sha" "$repo" "$expected_run"
