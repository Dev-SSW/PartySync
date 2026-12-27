"""Resolve two immutable OCI references from a successful publication workflow."""

import hashlib
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path


def github(path, *flags):
    return subprocess.check_output(["gh", "api", *flags, path])


def resolve(repo, sha):
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Expected a full commit SHA.")
    root = f"repos/{repo}/actions"
    workflow_id = json.loads(github(f"{root}/workflows/images.yml"))["id"]
    name = f"partysync-release-{sha}"
    pages = json.loads(github(f"{root}/artifacts", "--paginate", "--slurp", "--method", "GET", "-f", f"name={name}"))
    for page in pages:
        for item in page["artifacts"]:
            if item["name"] != name or item["expired"] or not item.get("workflow_run"):
                continue
            run_id = int(item["workflow_run"]["id"])
            run = json.loads(github(f"{root}/runs/{run_id}"))
            if (run["workflow_id"] != workflow_id or run["conclusion"] != "success"
                    or run["event"] != "workflow_run" or run["head_branch"] != "main"
                    or (run.get("head_repository") or {}).get("full_name", "").lower() != repo.lower()):
                continue
            if not 0 < item["size_in_bytes"] <= 65536:
                raise ValueError("Unexpected release artifact size.")
            archive = github(f"{root}/artifacts/{int(item['id'])}/zip")
            if "sha256:" + hashlib.sha256(archive).hexdigest() != item["digest"]:
                raise ValueError("Release artifact checksum mismatch.")
            with zipfile.ZipFile(io.BytesIO(archive)) as files:
                if files.namelist() != ["release.json"] or files.getinfo("release.json").file_size > 4096:
                    raise ValueError("Unexpected release artifact contents.")
                release = json.loads(files.read("release.json"))
            if release["revision"] != sha or not re.fullmatch(r"[1-9][0-9]*", release["ci_run"]):
                raise ValueError("Release revision or CI run mismatch.")
            owner = repo.split("/", 1)[0].lower()
            for role in ("backend", "web"):
                expected = re.escape(f"ghcr.io/{owner}/partysync-{role}@sha256:")
                if not re.fullmatch(expected + r"[0-9a-f]{64}", release[role]):
                    raise ValueError(f"Invalid {role} image digest reference.")
            subprocess.run(["bash", Path(__file__).with_name("verify-ci.sh"), sha, repo, release["ci_run"]], check=True)
            return release
    raise ValueError("No verified image publication was found for the requested revision.")


if __name__ == "__main__":
    try:
        release = resolve(*sys.argv[1:])
        print(f"backend={release['backend']}\nweb={release['web']}")
    except (ValueError, TypeError, KeyError, OSError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        sys.exit(f"Release verification failed: {error}")
