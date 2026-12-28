import hashlib
import io
import json
import subprocess
import unittest
import zipfile
from pathlib import Path
from runpy import run_path
from unittest.mock import patch

MODULE = run_path(str(Path(__file__).with_name("resolve-release.py")))
RESOLVE = MODULE["resolve"]
REPO = "Dev-SSW/PartySync"
SHA = "a" * 40


class ReleaseVerificationTest(unittest.TestCase):
    def fixture(self, *, manifest=None, run=None, bad_checksum=False):
        self.manifest = {
            "revision": SHA, "ci_run": "17",
            "backend": "ghcr.io/dev-ssw/partysync-backend@sha256:" + "b" * 64,
            "web": "ghcr.io/dev-ssw/partysync-web@sha256:" + "c" * 64,
        } | (manifest or {})
        build = {
            "workflow_id": 42, "event": "workflow_run", "conclusion": "success",
            "head_branch": "main", "head_repository": {"full_name": REPO},
        } | (run or {})
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("release.json", json.dumps(self.manifest))
        data = stream.getvalue()
        artifact = {
            "name": "partysync-release-" + SHA, "expired": False,
            "size_in_bytes": len(data), "id": 10, "workflow_run": {"id": 98},
            "digest": "sha256:" + hashlib.sha256(data).hexdigest() if not bad_checksum else "sha256:" + "0" * 64,
        }
        api = {
            "workflows/images.yml": {"id": 42},
            "artifacts": [{"artifacts": [artifact]}],
            "runs/98": build,
        }

        def github(path, *flags):
            suffix = path.split("/actions/", 1)[1]
            if suffix == "artifacts/10/zip":
                return data
            if suffix == "artifacts":
                self.assertIn("name=partysync-release-" + SHA, flags)
            return json.dumps(api[suffix])
        return patch.dict(RESOLVE.__globals__, github=github)

    def test_exact_publication_and_ci_run(self):
        with self.fixture(), patch.object(subprocess, "run") as ci:
            self.assertEqual(RESOLVE(REPO, SHA), self.manifest)
            ci.assert_called_once()
            self.assertEqual(ci.call_args.args[0][-3:], [SHA, REPO, "17"])

    def test_rejects_untrusted_publication_or_mutable_reference_before_ci(self):
        fixtures = [
            {"run": {"workflow_id": 43}}, {"run": {"conclusion": "failure"}},
            {"run": {"head_repository": {"full_name": "other/PartySync"}}},
            {"bad_checksum": True}, {"manifest": {"revision": "b" * 40}},
            {"manifest": {"backend": "ghcr.io/dev-ssw/partysync-backend:latest"}},
        ]
        for options in fixtures:
            with self.subTest(options=options), self.fixture(**options), patch.object(subprocess, "run") as ci:
                with self.assertRaises(ValueError):
                    RESOLVE(REPO, SHA)
                ci.assert_not_called()

    def test_rejects_a_manifest_without_matching_successful_ci(self):
        with self.fixture(), patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, "fixture-ci")):
            with self.assertRaises(subprocess.CalledProcessError):
                RESOLVE(REPO, SHA)


if __name__ == "__main__":
    unittest.main()
