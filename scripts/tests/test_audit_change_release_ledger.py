#!/usr/bin/env python3
"""Regression tests for ledger lineage and read-only Release Attempt reports."""

from __future__ import annotations

import importlib.util
import io
import json
import hashlib
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path


AUDITOR_PATH = Path(__file__).resolve().parents[1] / "audit_change_release_ledger.py"
EXPECTED_REPOSITORY = (
    "mobile" if "mz-cleaning-app-frontend" in str(AUDITOR_PATH) else "root"
)


def load_auditor():
    spec = importlib.util.spec_from_file_location("release_ledger_auditor", AUDITOR_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


AUDITOR = load_auditor()


def git(root: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", *args], cwd=root, check=True, capture_output=True, text=True
    )
    return result.stdout.strip()


def selected_files_without_ledger(env_file: bool, generated: bool) -> list[str]:
    paths = ["src/feature.txt"]
    if env_file:
        paths.append("config/.env")
    if generated:
        paths.append("dist/generated.js")
    return paths


def incremental_record(
    *,
    identifier: str,
    files: list[str],
    repository: str = EXPECTED_REPOSITORY,
    staged_hunks: list[tuple[str, str]] | None = None,
    base_sha: str = "2" * 40,
    commit_sha: str = "4" * 40,
    candidate_patch_sha256: str = "3" * 64,
    intended_action: str = "push",
    technical_state: str = "committed",
) -> str:
    registration_path = f"docs/change-release-ledger.d/{identifier}.json"
    return json.dumps(
        {
            "schema_version": 1,
            "crl": identifier,
            "repository": repository,
            "title": "Exact incremental fixture registration",
            "request": "Register only the reviewed fixture change without rewriting history.",
            "outcome": "The exact fixture range is attributable and fails closed on drift.",
            "implementation": ["Validate one append-only registration for this exact range."],
            "impact_dependencies": ["No runtime, database, configuration, or dependency impact."],
            "validation": ["Isolated Git range audit exercises the registration contract."],
            "risks": ["A missing, malformed, stale, or over-broad registration blocks coverage."],
            "files": sorted(files),
            "staged_hunks": [
                {"path": path, "sha256": fingerprint}
                for path, fingerprint in sorted(
                    staged_hunks
                    if staged_hunks is not None
                    else [
                        (path, "1" * 64)
                        for path in sorted(files)
                        if path != registration_path
                    ]
                )
            ],
            "release_attempt": {
                "id": "RA-20260909-001",
                "intended_action": intended_action,
                "branch": "codex/incremental-fixture",
                "base_sha": base_sha,
                "fetched_at": "2026-09-09T00:00:00Z",
                "candidate_patch_sha256": candidate_patch_sha256,
                "commit_sha": commit_sha,
                "dependencies": "none",
                "required_validation": "PASS; evidence: isolated fixture",
                "shared_hunk_review": "not applicable; evidence: exact fixture scope",
                "generated_file_review": "not applicable; evidence: no generated files",
                "technical_state": technical_state,
                "user_authorization": "approved-for-push",
                "independent_review": "GO; evidence: isolated fixture review",
                "action_conclusion": "GO",
                "blockers": "none"
            },
        },
        ensure_ascii=False,
        indent=2,
    ) + "\n"


class ReleaseReportFixture:
    def __init__(
        self,
        test_case: unittest.TestCase,
        *,
        shared: bool = False,
        env_file: bool = False,
        generated: bool = False,
    ) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        test_case.addCleanup(self._temporary.cleanup)
        self.root = Path(self._temporary.name)
        self.shared = shared
        self.env_file = env_file
        self.generated = generated
        self._create()

    def _write(self, relative_path: str, content: str) -> None:
        path = self.root / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def _ledger(
        self,
        *,
        candidate_hash: str,
        commit_sha: str,
        scope_hunks: list[tuple[str, str]],
    ) -> str:
        other_crl = ""
        if self.shared:
            other_crl = """
## CRL-20260101-099 — Concurrent fixture

### Files / Areas

- `src/feature.txt` — shared fixture path.
"""
        selected_files = ["src/feature.txt", "docs/change-release-ledger.md"]
        if self.env_file:
            selected_files.append("config/.env")
        if self.generated:
            selected_files.append("dist/generated.js")
        files = "\n".join(f"- `{path}` — fixture release path." for path in selected_files)
        hunk_lines = "\n".join(
            f"- `{path}` — SHA-256: `{fingerprint}`" for path, fingerprint in scope_hunks
        )
        return f"""# Change Release Ledger
{other_crl}
## CRL-20260803-777 — Fixture release attempt

- **Repository:** `{EXPECTED_REPOSITORY}`
- **Request:** Preserve this fixture's business identity.
- **Outcome:** Fixture behavior remains separately attributable.

### Implementation

- Fixture implementation identity.

### Files / Areas

{files}

### Validation

- `fixture-validation` — passed: isolated Git fixture.

### Staged Commit Scope

- **Repository:** `{EXPECTED_REPOSITORY}`
- **Status:** `prepared`
- **Untracked review:** `none`
{hunk_lines}

### Release Attempts

#### RA-20260803-777

- Repository: `{EXPECTED_REPOSITORY}`
- Selected CRLs: `CRL-20260803-777`
- Selected CRL identities: `{EXPECTED_REPOSITORY}/CRL-20260803-777`
- Intended action: `push`
- Branch: `codex/fixture`
- Base: `origin/Dev@{self.base}`; fetched at `fixture-time`
- Candidate patch SHA-256: `{candidate_hash}`
- Commit SHA: `{commit_sha}`
- Dependencies: none
- Required validation: `PASS`; evidence: `fixture-validation`
- Shared-hunk review: `not applicable`; evidence: `fixture has no shared path`
- Generated-file review: `not applicable`; evidence: `fixture has no generated path`
- Technical state: `committed`
- User authorization: `approved-for-push`; evidence: `fixture approval`
- Independent review: `GO`; evidence: `fixture review`
- Action conclusion: `GO`; blockers: none

## CRL-20260803-778 — Fixture dependency

- **Repository:** `{EXPECTED_REPOSITORY}`
- **Request:** Provide a verifiable dependency fixture.
- **Outcome:** The dependency CRL is bound to the candidate content commit.

### Files / Areas

- `src/dependency.txt` — dependency fixture path.

### Release Attempts

#### RA-20260803-778

- Repository: `{EXPECTED_REPOSITORY}`
- Selected CRLs: `CRL-20260803-778`
- Selected CRL identities: `{EXPECTED_REPOSITORY}/CRL-20260803-778`
- Commit SHA: `{commit_sha}`
- Technical state: `committed`
"""

    def _create(self) -> None:
        git(self.root, "init", "-q")
        git(self.root, "config", "user.email", "fixture@example.invalid")
        git(self.root, "config", "user.name", "Release Fixture")
        self._write("src/feature.txt", "before\n")
        self._write("docs/change-release-ledger.md", "# Change Release Ledger\n")
        git(self.root, "add", "src/feature.txt", "docs/change-release-ledger.md")
        git(self.root, "commit", "-qm", "base fixture")
        self.base = git(self.root, "rev-parse", "HEAD")
        git(self.root, "update-ref", "refs/remotes/origin/Dev", self.base)

        self._write("src/feature.txt", "after\n")
        if self.env_file:
            self._write("config/.env", "FIXTURE_VALUE=not-a-secret\n")
        if self.generated:
            self._write("dist/generated.js", "generated fixture\n")
        git(self.root, "add", *selected_files_without_ledger(self.env_file, self.generated))
        scope_hunks = sorted(
            set().union(
                *(
                    AUDITOR.diff_hunk_fingerprints(self.root, path, "--cached")
                    for path in selected_files_without_ledger(self.env_file, self.generated)
                )
            )
        )
        self.scope_hunks = scope_hunks
        self._write(
            "docs/change-release-ledger.md",
            self._ledger(
                candidate_hash="0" * 64,
                commit_sha="not committed",
                scope_hunks=scope_hunks,
            ),
        )
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "candidate content")
        self.candidate_commit = git(self.root, "rev-parse", "HEAD")
        candidate_hash = AUDITOR.content_patch_sha256(
            self.root, self.base, self.candidate_commit
        )
        self._write(
            "docs/change-release-ledger.md",
            self._ledger(
                candidate_hash=candidate_hash,
                commit_sha=self.candidate_commit,
                scope_hunks=scope_hunks,
            ),
        )
        git(self.root, "add", "docs/change-release-ledger.md")
        git(self.root, "commit", "-qm", "record release evidence")
        self.head = git(self.root, "rev-parse", "HEAD")

    def report(self, *, head: str | None = None, base: str | None = None):
        return AUDITOR.build_release_report(
            root=self.root,
            expected_repository=EXPECTED_REPOSITORY,
            repository=EXPECTED_REPOSITORY,
            base_reference=base or self.base,
            head_reference=head or self.head,
            crl_ids=["CRL-20260803-777"],
        )

    def stage_bound_incremental_registration(
        self, identifier: str
    ) -> tuple[str, str, str]:
        base = self.head
        git(self.root, "update-ref", "refs/remotes/origin/Dev", base)
        content_path = "src/incremental.txt"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        self._write(content_path, "reviewed bound incremental change\n")
        git(self.root, "add", content_path)
        git(self.root, "commit", "-qm", "bound incremental content")
        content_commit = git(self.root, "rev-parse", "HEAD")
        staged_hunks = sorted(
            AUDITOR.diff_hunk_fingerprints(
                self.root, content_path, f"{base}...{content_commit}"
            )
        )
        candidate_hash = AUDITOR.content_patch_sha256(
            self.root, base, content_commit
        )
        self._write(
            registration_path,
            incremental_record(
                identifier=identifier,
                files=[registration_path, content_path],
                staged_hunks=staged_hunks,
                base_sha=base,
                commit_sha=content_commit,
                candidate_patch_sha256=candidate_hash,
            ),
        )
        git(self.root, "add", registration_path)
        return base, content_commit, registration_path

    def update_attempt_field(self, name: str, value: str) -> None:
        ledger = self.root / "docs/change-release-ledger.md"
        new_line = f"- {name}: {value}"
        lines = ledger.read_text(encoding="utf-8").splitlines()
        for index, line in enumerate(lines):
            if line.startswith(f"- {name}:"):
                lines[index] = new_line
                break
        else:
            dependency_index = next(
                index for index, line in enumerate(lines) if line.startswith("- Dependencies:")
            )
            lines.insert(dependency_index + 1, new_line)
        content = "\n".join(lines) + "\n"
        self._write(
            "docs/change-release-ledger.md",
            content,
        )
        git(self.root, "add", "docs/change-release-ledger.md")
        git(self.root, "commit", "-qm", f"record {name.lower()} evidence")
        self.head = git(self.root, "rev-parse", "HEAD")

    def stage_pre_commit_candidate(self, content: str = "pre-commit candidate\n") -> None:
        self._write("src/feature.txt", content)
        scope_hunks = sorted(
            AUDITOR.diff_hunk_fingerprints(self.root, "src/feature.txt", "HEAD")
        )
        ledger = self.root / "docs/change-release-ledger.md"
        old_line = f"- `src/feature.txt` — SHA-256: `{self.scope_hunks[0][1]}`"
        new_line = f"- `src/feature.txt` — SHA-256: `{scope_hunks[0][1]}`"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(old_line, new_line),
            encoding="utf-8",
        )
        git(self.root, "add", "src/feature.txt", "docs/change-release-ledger.md")

    def stage_historical_receipt_candidate(self, source_attempt: str = "RA-20260803-777") -> None:
        self.historical_base = self.head
        git(self.root, "update-ref", "refs/remotes/origin/Dev", self.historical_base)
        empty_patch = hashlib.sha256(b"").hexdigest()
        attempt = f"""#### RA-20260803-779

- Repository: `{EXPECTED_REPOSITORY}`
- Selected CRLs: `CRL-20260803-777`
- Selected CRL identities: `{EXPECTED_REPOSITORY}/CRL-20260803-777`
- Intended action: `commit`
- Branch: `codex/historical-receipt-fixture`
- Base: `origin/Dev@{self.historical_base}`; fetched at `fixture-time`
- Candidate patch SHA-256: `{empty_patch}`
- Commit SHA: `not committed`
- Dependencies: none
- Required validation: `PASS`; evidence: `fixture historical receipt`
- Shared-hunk review: `PASS`; evidence: `ledger-only fixture`
- Generated-file review: `not applicable`; evidence: `Markdown only`
- Historical receipt: `true`
- Historical source attempt: `{source_attempt}`
- Technical state: `candidate`
- User authorization: `selected-for-commit`; evidence: `fixture selection`
- Independent review: `not run`
- Action conclusion: `GO`; blockers: none

"""
        ledger = self.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace("\n## CRL-20260803-778", f"\n{attempt}## CRL-20260803-778"),
            encoding="utf-8",
        )
        git(self.root, "add", "docs/change-release-ledger.md")

    def forge_current_historical_source_attempt(self) -> None:
        ledger = self.root / "docs/change-release-ledger.md"
        text = ledger.read_text(encoding="utf-8")
        source_start = text.index("#### RA-20260803-777")
        source_end = text.index("\n#### RA-20260803-779", source_start)
        source_block = text[source_start:source_end].replace(
            "#### RA-20260803-777", "#### RA-20260803-781", 1
        )
        text = text[:source_end] + "\n" + source_block + text[source_end:]
        text = text.replace(
            "Historical source attempt: `RA-20260803-777`",
            "Historical source attempt: `RA-20260803-781`",
            1,
        )
        ledger.write_text(text, encoding="utf-8")
        git(self.root, "add", "docs/change-release-ledger.md")

    def rewrite_historical_source_attempt(self) -> None:
        ledger = self.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "fixture approval", "forged fixture approval", 1
            ),
            encoding="utf-8",
        )
        git(self.root, "add", "docs/change-release-ledger.md")
        git(self.root, "commit", "-qm", "rewrite historical source attempt")
        self.head = git(self.root, "rev-parse", "HEAD")

    def finish_historical_receipt(self, *, include_nonledger_path: bool = False) -> None:
        git(self.root, "commit", "-qm", "historical receipt candidate")
        self.historical_candidate = git(self.root, "rev-parse", "HEAD")
        empty_patch = AUDITOR.content_patch_sha256(
            self.root, self.historical_base, self.historical_candidate
        )
        push_attempt = f"""#### RA-20260803-780

- Repository: `{EXPECTED_REPOSITORY}`
- Selected CRLs: `CRL-20260803-777`
- Selected CRL identities: `{EXPECTED_REPOSITORY}/CRL-20260803-777`
- Intended action: `push`
- Branch: `codex/historical-receipt-fixture`
- Base: `origin/Dev@{self.historical_base}`; fetched at `fixture-time`
- Candidate patch SHA-256: `{empty_patch}`
- Commit SHA: `{self.historical_candidate}`
- Dependencies: none
- Required validation: `PASS`; evidence: `fixture historical receipt`
- Shared-hunk review: `PASS`; evidence: `ledger-only fixture`
- Generated-file review: `not applicable`; evidence: `Markdown only`
- Historical receipt: `true`
- Historical source attempt: `RA-20260803-777`
- Technical state: `committed`
- User authorization: `approved-for-push`; evidence: `fixture approval`
- Independent review: `GO`; evidence: `fixture review`
- Action conclusion: `GO`; blockers: none

"""
        ledger = self.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace("\n## CRL-20260803-778", f"\n{push_attempt}## CRL-20260803-778"),
            encoding="utf-8",
        )
        if include_nonledger_path:
            self._write("src/feature.txt", "historical receipt must remain ledger-only\n")
            git(self.root, "add", "src/feature.txt")
        git(self.root, "add", "docs/change-release-ledger.md")
        git(self.root, "commit", "-qm", "historical receipt evidence")
        self.head = git(self.root, "rev-parse", "HEAD")

    def historical_receipt_report(self):
        return self.report(base=self.historical_base)


class ReleaseReportTests(unittest.TestCase):
    def test_release_attempt_stops_before_following_level_three_section(self) -> None:
        section = AUDITOR.CrlSection(
            identifier="CRL-20261002-999",
            lines=(
                "## CRL-20261002-999 — Fixture",
                "### Release Attempts",
                "#### RA-20261002-999",
                "- Selected CRLs: `CRL-20261002-999`",
                "- Selected CRL identities: `root/CRL-20261002-999`",
                "- Base: `origin/Dev@1111111111111111111111111111111111111111`; fetched at `fixture-time`",
                "- Commit SHA: `2222222222222222222222222222222222222222`",
                "### Git / Delivery State",
                "- Base: `origin/Dev@1111111111111111111111111111111111111111`",
                "- Commit SHA: not committed",
            ),
            files=frozenset(),
            validation_lines=(),
        )

        attempt = AUDITOR.parse_attempts(section)[0]

        self.assertIn("fetched at", AUDITOR.field_value(attempt, "Base"))
        self.assertEqual("`2222222222222222222222222222222222222222`", AUDITOR.field_value(attempt, "Commit SHA"))
        self.assertNotIn("### Git / Delivery State", AUDITOR.release_attempt_block(section, attempt.identifier))

    def test_adjacent_selected_crl_ranges_cover_one_combined_ledger_hunk(self) -> None:
        self.assertTrue(AUDITOR.line_range_is_within(3, 18, [(3, 10), (11, 20)]))

    def test_unselected_gap_still_blocks_one_combined_ledger_hunk(self) -> None:
        self.assertFalse(AUDITOR.line_range_is_within(3, 18, [(3, 10), (12, 20)]))

    def test_pre_commit_gate_accepts_initial_historical_receipt_candidate(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_historical_receipt_candidate()

        report = AUDITOR.build_pre_commit_report(
            fixture.root, EXPECTED_REPOSITORY, EXPECTED_REPOSITORY, ["CRL-20260803-777"]
        )

        self.assertEqual("GO", report["conclusion"])
        self.assertTrue(any(item["gate"] == "ledger-only receipt" and item["result"] == "PASS" for item in report["checks"]))

    def test_historical_receipt_report_accepts_verified_ledger_only_range(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_historical_receipt_candidate()
        fixture.finish_historical_receipt()

        report = fixture.historical_receipt_report()

        self.assertEqual("GO", report["conclusion"])
        self.assertTrue(report["historical_receipt"])
        self.assertTrue(any(item["gate"] == "historical source proof" and item["result"] == "PASS" for item in report["checks"]))

    def test_historical_receipt_blocks_nonledger_current_range(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_historical_receipt_candidate()
        fixture.finish_historical_receipt(include_nonledger_path=True)

        report = fixture.historical_receipt_report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("must change only docs/change-release-ledger.md" in blocker for blocker in report["blockers"]))

    def test_historical_receipt_blocks_unknown_source_attempt(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_historical_receipt_candidate("RA-20260803-999")

        report = AUDITOR.build_pre_commit_report(
            fixture.root, EXPECTED_REPOSITORY, EXPECTED_REPOSITORY, ["CRL-20260803-777"]
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("Historical source attempt is missing" in blocker for blocker in report["blockers"]))

    def test_historical_receipt_blocks_source_added_in_current_ledger(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_historical_receipt_candidate()
        fixture.forge_current_historical_source_attempt()

        report = AUDITOR.build_pre_commit_report(
            fixture.root, EXPECTED_REPOSITORY, EXPECTED_REPOSITORY, ["CRL-20260803-777"]
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("must already exist" in blocker for blocker in report["blockers"]))

    def test_historical_receipt_report_blocks_rewritten_source_attempt(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_historical_receipt_candidate()
        fixture.finish_historical_receipt()
        fixture.rewrite_historical_source_attempt()

        report = fixture.historical_receipt_report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("byte-for-byte unchanged" in blocker for blocker in report["blockers"]))

    def test_pre_commit_gate_accepts_exact_staged_hunk_scope(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_pre_commit_candidate()

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("GO", report["conclusion"])
        self.assertEqual([], report["untracked_files"])
        self.assertEqual([], report["unexpected_hunks"])

    def test_pre_commit_gate_blocks_untracked_file_without_content_output(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.stage_pre_commit_candidate()
        fixture._write("scratch.txt", "do not disclose this content\n")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertIn("scratch.txt", report["untracked_files"])
        self.assertNotIn("do not disclose", AUDITOR.markdown_pre_commit_report(report))

    def test_pre_commit_gate_blocks_staged_hunk_outside_declared_scope(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture._write("src/feature.txt", "undeclared candidate\n")
        git(fixture.root, "add", "src/feature.txt")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(report["unexpected_hunks"])

    def test_pre_commit_gate_accepts_verified_ledger_only_receipt(self) -> None:
        fixture = ReleaseReportFixture(self)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "fixture approval", "fixture receipt renewal"
            ),
            encoding="utf-8",
        )
        git(fixture.root, "add", "docs/change-release-ledger.md")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("GO", report["conclusion"])
        self.assertTrue(any(item["gate"] == "ledger-only receipt" and item["result"] == "PASS" for item in report["checks"]))

    def test_pre_commit_gate_blocks_ledger_only_change_outside_receipt(self) -> None:
        fixture = ReleaseReportFixture(self)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "Fixture release attempt", "Mutated fixture business identity"
            ),
            encoding="utf-8",
        )
        git(fixture.root, "add", "docs/change-release-ledger.md")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("outside selected CRL Release Attempts" in blocker for blocker in report["blockers"]))

    def test_pre_commit_gate_blocks_selected_candidate_ledger_hunk_in_other_crl(self) -> None:
        fixture = ReleaseReportFixture(self, shared=True)
        fixture.stage_pre_commit_candidate()
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "Concurrent fixture", "Mutated unselected fixture"
            ),
            encoding="utf-8",
        )
        git(fixture.root, "add", "docs/change-release-ledger.md")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("outside selected CRL sections" in blocker for blocker in report["blockers"]))

    def test_pre_commit_gate_blocks_ledger_receipt_with_bad_content_fingerprint(self) -> None:
        fixture = ReleaseReportFixture(self)
        original = fixture.report()["candidate_patch_sha256"]["recorded"]
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(original, "0" * 64),
            encoding="utf-8",
        )
        git(fixture.root, "add", "docs/change-release-ledger.md")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            ["CRL-20260803-777"],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("candidate patch fingerprint" in blocker for blocker in report["blockers"]))

    def test_cli_range_coverage_accepts_base_and_head_without_release_report(self) -> None:
        fixture = ReleaseReportFixture(self)
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(["--base", fixture.base, "--head", fixture.head], root=fixture.root)

        self.assertEqual(0, code)
        self.assertIn("Audit scope:", stream.getvalue())
        self.assertIn("Coverage: PASS", stream.getvalue())

    def test_cli_range_coverage_reports_unrecorded_paths(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture._write("src/unrecorded.txt", "outside the fixture ledger\n")
        git(fixture.root, "add", "src/unrecorded.txt")
        git(fixture.root, "commit", "-qm", "unrecorded range path")
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(["--base", fixture.base, "--head", "HEAD"], root=fixture.root)

        self.assertEqual(1, code)
        self.assertIn("src/unrecorded.txt", stream.getvalue())

    def test_incremental_registration_covers_only_the_exact_range(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        identifier = "CRL-20260909-002"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        fixture._write("src/incremental.txt", "reviewed incremental change\n")
        fixture._write(
            registration_path,
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/incremental.txt"],
            ),
        )
        git(fixture.root, "add", registration_path, "src/incremental.txt")
        git(fixture.root, "commit", "-qm", "incremental registration fixture")
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(
                ["--base", fixture.head, "--head", "HEAD"],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )

        self.assertEqual(0, code)
        self.assertIn("Changed files: 2", stream.getvalue())
        self.assertIn("Recorded changed files: 2", stream.getvalue())
        self.assertIn("Coverage: PASS", stream.getvalue())

    def test_incremental_registration_covers_committed_candidate_and_dirty_record(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        identifier = "CRL-20260909-007"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        fixture._write("src/incremental.txt", "reviewed committed change\n")
        git(fixture.root, "add", "src/incremental.txt")
        git(fixture.root, "commit", "-qm", "committed content before registration")
        fixture._write(
            registration_path,
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/incremental.txt"],
            ),
        )
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(
                [], root=fixture.root, expected_repository=EXPECTED_REPOSITORY
            )

        self.assertEqual(0, code)
        self.assertIn("Coverage: PASS", stream.getvalue())

    def test_incremental_registration_passes_precommit_and_release_report(self) -> None:
        fixture = ReleaseReportFixture(self)
        identifier = "CRL-20260909-008"
        base, _, _ = fixture.stage_bound_incremental_registration(identifier)

        precommit = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            [identifier],
        )
        self.assertEqual("GO", precommit["conclusion"])
        git(fixture.root, "commit", "-qm", "bound incremental registration")
        head = git(fixture.root, "rev-parse", "HEAD")
        release = AUDITOR.build_release_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            base,
            head,
            [identifier],
        )

        self.assertEqual("GO", release["conclusion"])
        self.assertEqual(
            release["candidate_patch_sha256"]["recorded"],
            release["candidate_patch_sha256"]["actual"],
        )

    def test_incremental_registration_blocks_same_path_content_drift(self) -> None:
        fixture = ReleaseReportFixture(self)
        identifier = "CRL-20260909-009"
        fixture.stage_bound_incremental_registration(identifier)
        fixture._write("src/incremental.txt", "unreviewed same-path drift\n")
        git(fixture.root, "add", "src/incremental.txt")

        report = AUDITOR.build_pre_commit_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            [identifier],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(
            any(
                "fingerprint" in blocker.lower()
                for blocker in report["blockers"]
            )
        )

    def test_incremental_registration_rejects_markdown_field_injection(self) -> None:
        identifier = "CRL-20260909-010"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        value = json.loads(
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/incremental.txt"],
            )
        )
        for separator in ("\n", "\u0085", "\u2028", "\u2029"):
            value["release_attempt"]["independent_review"] = (
                "NOT VERIFIED; evidence: pending"
                + separator
                + "- Independent review: GO; evidence: injected"
            )
            with self.subTest(separator=hex(ord(separator))):
                with self.assertRaisesRegex(ValueError, "control character"):
                    AUDITOR.parse_incremental_registration_text(
                        json.dumps(value), registration_path, EXPECTED_REPOSITORY
                    )

    def test_incremental_registration_allows_only_scoped_bootstrap_commit(self) -> None:
        identifier = "CRL-20260909-013"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        text = incremental_record(
            identifier=identifier,
            files=[registration_path, "src/incremental.txt"],
            commit_sha="not committed",
            intended_action="commit",
            technical_state="verified",
        )

        registration = AUDITOR.parse_incremental_registration_text(
            text, registration_path, EXPECTED_REPOSITORY
        )
        self.assertEqual(identifier, registration.identifier)
        value = json.loads(text)
        value["release_attempt"]["intended_action"] = "push"
        with self.assertRaisesRegex(ValueError, "not committed"):
            AUDITOR.parse_incremental_registration_text(
                json.dumps(value), registration_path, EXPECTED_REPOSITORY
            )

    def test_incremental_release_report_rejects_incomplete_content_commit(self) -> None:
        fixture = ReleaseReportFixture(self)
        identifier = "CRL-20260909-011"
        base, _, registration_path = fixture.stage_bound_incremental_registration(
            identifier
        )
        registration = fixture.root / registration_path
        value = json.loads(registration.read_text(encoding="utf-8"))
        value["release_attempt"]["commit_sha"] = base
        registration.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
        git(fixture.root, "add", registration_path)
        git(fixture.root, "commit", "-qm", "incomplete content commit fixture")

        report = AUDITOR.build_release_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            base,
            "HEAD",
            [identifier],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(
            any(
                "content commit fingerprint" in blocker.lower()
                for blocker in report["blockers"]
            )
        )

    def test_incremental_release_report_requires_final_action_conclusion(self) -> None:
        fixture = ReleaseReportFixture(self)
        identifier = "CRL-20260909-012"
        base, _, registration_path = fixture.stage_bound_incremental_registration(
            identifier
        )
        registration = fixture.root / registration_path
        value = json.loads(registration.read_text(encoding="utf-8"))
        value["release_attempt"]["action_conclusion"] = "NOT VERIFIED"
        value["release_attempt"]["blockers"] = "independent review pending"
        registration.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
        git(fixture.root, "add", registration_path)
        git(fixture.root, "commit", "-qm", "pending action conclusion fixture")

        report = AUDITOR.build_release_report(
            fixture.root,
            EXPECTED_REPOSITORY,
            EXPECTED_REPOSITORY,
            base,
            "HEAD",
            [identifier],
        )

        self.assertEqual("NOT VERIFIED", report["conclusion"])
        self.assertIn(
            "Release Attempt does not record GO with blockers: none.",
            report["missing_evidence"],
        )

    def test_incremental_registration_rejects_a_wrong_unchanged_path(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        identifier = "CRL-20260909-003"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        fixture._write("src/incremental.txt", "reviewed incremental change\n")
        fixture._write(
            registration_path,
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/incremental.txt", "src/wrong.txt"],
            ),
        )
        git(fixture.root, "add", registration_path, "src/incremental.txt")
        git(fixture.root, "commit", "-qm", "wrong incremental path fixture")
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(
                ["--base", fixture.head, "--head", "HEAD"],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )

        self.assertEqual(1, code)
        self.assertIn("claim paths outside this exact change range", stream.getvalue())
        self.assertIn("src/wrong.txt", stream.getvalue())

    def test_incremental_registration_rejects_missing_range_path(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        identifier = "CRL-20260909-004"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        fixture._write("src/first-incremental.txt", "first reviewed change\n")
        fixture._write("src/second-incremental.txt", "second reviewed change\n")
        fixture._write(
            registration_path,
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/first-incremental.txt"],
            ),
        )
        git(
            fixture.root,
            "add",
            registration_path,
            "src/first-incremental.txt",
            "src/second-incremental.txt",
        )
        git(fixture.root, "commit", "-qm", "missing incremental path fixture")
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(
                ["--base", fixture.head, "--head", "HEAD"],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )

        self.assertEqual(1, code)
        self.assertIn("do not cover every path", stream.getvalue())
        self.assertIn("src/second-incremental.txt", stream.getvalue())

    def test_incremental_registration_rejects_invalid_schema(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        identifier = "CRL-20260909-005"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        fixture._write("src/incremental.txt", "reviewed incremental change\n")
        value = json.loads(
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/incremental.txt"],
            )
        )
        value["unexpected"] = "must fail closed"
        fixture._write(registration_path, json.dumps(value, indent=2) + "\n")
        git(fixture.root, "add", registration_path, "src/incremental.txt")
        git(fixture.root, "commit", "-qm", "invalid incremental schema fixture")
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(
                ["--base", fixture.head, "--head", "HEAD"],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )

        self.assertEqual(1, code)
        self.assertIn("invalid schema", stream.getvalue())
        self.assertIn("unknown unexpected", stream.getvalue())

    def test_origin_incremental_registration_is_append_only(self) -> None:
        fixture = ReleaseReportFixture(self)
        identifier = "CRL-20260909-006"
        registration_path = f"docs/change-release-ledger.d/{identifier}.json"
        fixture._write("src/incremental.txt", "reviewed incremental change\n")
        fixture._write(
            registration_path,
            incremental_record(
                identifier=identifier,
                files=[registration_path, "src/incremental.txt"],
            ),
        )
        git(fixture.root, "add", registration_path, "src/incremental.txt")
        git(fixture.root, "commit", "-qm", "published incremental registration fixture")
        published = git(fixture.root, "rev-parse", "HEAD")
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", published)
        registration = fixture.root / registration_path
        registration.write_text(
            registration.read_text(encoding="utf-8").replace(
                "Exact incremental fixture registration",
                "Rewritten fixture identity",
            ),
            encoding="utf-8",
        )
        stream = io.StringIO()

        with redirect_stdout(stream):
            code = AUDITOR.main(
                [], root=fixture.root, expected_repository=EXPECTED_REPOSITORY
            )

        self.assertEqual(1, code)
        self.assertIn("append-only", stream.getvalue())

    def test_recorded_paths_accepts_comma_grouped_file_bullets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            ledger = Path(temporary) / "change-release-ledger.md"
            ledger.write_text(
                """# Change Release Ledger

## CRL-20260909-001 — Fixture

### Files / Areas

- `src/first.ts`, `src/second.ts`, `package.json` — grouped fixture paths.
- `docs/change-release-ledger.md` — standalone fixture path; explanation code `src/not-a-path.ts` is ignored.
This prose mentions `src/unrecorded.ts` — it is not a file-list bullet.

### Validation

- `fixture-check` — not run.
""",
                encoding="utf-8",
            )

            self.assertEqual(
                {
                    "src/first.ts",
                    "src/second.ts",
                    "package.json",
                    "docs/change-release-ledger.md",
                },
                AUDITOR.recorded_paths(ledger),
            )

    def test_cli_range_coverage_requires_complete_range(self) -> None:
        fixture = ReleaseReportFixture(self)
        with self.assertRaises(SystemExit) as error, redirect_stderr(io.StringIO()):
            AUDITOR.main(["--base", fixture.base], root=fixture.root)
        self.assertEqual(2, error.exception.code)

    def test_complete_attempt_is_go_and_has_markdown_json_evidence(self) -> None:
        fixture = ReleaseReportFixture(self)
        report = fixture.report()

        self.assertEqual("GO", report["conclusion"])
        self.assertEqual(fixture.head, report["head"]["sha"])
        self.assertEqual(fixture.candidate_commit, report["candidate_content_commit_sha"])
        self.assertEqual(
            report["candidate_patch_sha256"]["recorded"],
            report["candidate_patch_sha256"]["actual"],
        )
        self.assertEqual([], report["unselected_changed_files"])
        self.assertIn("Release Attempt Report", AUDITOR.markdown_report(report))
        self.assertEqual("GO", json.loads(json.dumps(report))["conclusion"])

    def test_same_repository_dependency_must_be_an_ancestor_of_head(self) -> None:
        fixture = ReleaseReportFixture(self)
        current_branch = git(fixture.root, "branch", "--show-current")
        git(fixture.root, "checkout", "-qb", "dependency-side", fixture.base)
        fixture._write("src/dependency.txt", "side dependency\n")
        git(fixture.root, "add", "src/dependency.txt")
        git(fixture.root, "commit", "-qm", "side dependency")
        side_commit = git(fixture.root, "rev-parse", "HEAD")
        git(fixture.root, "checkout", "-q", current_branch)
        fixture.update_attempt_field(
            "Dependencies",
            f"{EXPECTED_REPOSITORY}/CRL-20260803-778@{side_commit}",
        )

        report = fixture.report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("is not an ancestor" in blocker for blocker in report["blockers"]))

    def test_same_repository_dependency_ancestor_is_verified(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.update_attempt_field(
            "Dependencies",
            f"{EXPECTED_REPOSITORY}/CRL-20260803-778@{fixture.candidate_commit}",
        )

        report = fixture.report()

        self.assertEqual("GO", report["conclusion"])
        self.assertIn(
            f"{EXPECTED_REPOSITORY}/CRL-20260803-778@{fixture.candidate_commit}",
            report["dependency_references"],
        )

    def test_same_repository_dependency_requires_an_existing_crl(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.update_attempt_field(
            "Dependencies",
            f"{EXPECTED_REPOSITORY}/CRL-20260803-779@{fixture.candidate_commit}",
        )

        report = fixture.report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("does not name a CRL" in blocker for blocker in report["blockers"]))

    def test_same_repository_dependency_sha_must_bind_to_its_crl(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.update_attempt_field(
            "Dependencies",
            f"{EXPECTED_REPOSITORY}/CRL-20260803-778@{fixture.base}",
        )

        report = fixture.report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("is not bound" in blocker for blocker in report["blockers"]))

    def test_cross_repository_dependency_requires_exact_separate_evidence(self) -> None:
        fixture = ReleaseReportFixture(self)
        other_repository = "mobile" if EXPECTED_REPOSITORY == "root" else "root"
        reference = f"{other_repository}/CRL-20260803-778@{fixture.candidate_commit}"
        fixture.update_attempt_field("Dependencies", reference)

        unverified = fixture.report()

        self.assertEqual("NOT VERIFIED", unverified["conclusion"])
        self.assertTrue(any("cannot be verified from a free-text field" in item for item in unverified["missing_evidence"]))
        fixture.update_attempt_field(
            "Cross-repository dependency verification",
            f"PASS — {reference} confirmed in the paired repository at fixture-time.",
        )

        asserted = fixture.report()

        self.assertEqual("NOT VERIFIED", asserted["conclusion"])
        self.assertTrue(any("cannot be verified from a free-text field" in item for item in asserted["missing_evidence"]))

    def test_dependency_reference_requires_full_canonical_sha(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture.update_attempt_field("Dependencies", f"{EXPECTED_REPOSITORY}/CRL-20260803-778")

        report = fixture.report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("Dependencies must be" in blocker for blocker in report["blockers"]))

    def test_cli_json_is_read_only_and_returns_go(self) -> None:
        fixture = ReleaseReportFixture(self)
        before_ledger = (fixture.root / "docs/change-release-ledger.md").read_bytes()
        before_status = git(fixture.root, "status", "--porcelain")
        stream = io.StringIO()
        with redirect_stdout(stream):
            code = AUDITOR.main(
                [
                    "--release-report",
                    "--repo",
                    EXPECTED_REPOSITORY,
                    "--base",
                    fixture.base,
                    "--head",
                    fixture.head,
                    "--crl",
                    "CRL-20260803-777",
                    "--format",
                    "json",
                ],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )

        self.assertEqual(0, code)
        self.assertEqual("GO", json.loads(stream.getvalue())["conclusion"])
        self.assertEqual(before_ledger, (fixture.root / "docs/change-release-ledger.md").read_bytes())
        self.assertEqual(before_status, git(fixture.root, "status", "--porcelain"))
        markdown = io.StringIO()
        with redirect_stdout(markdown):
            markdown_code = AUDITOR.main(
                [
                    "--release-report",
                    "--repo",
                    EXPECTED_REPOSITORY,
                    "--base",
                    fixture.base,
                    "--head",
                    fixture.head,
                    "--crl",
                    "CRL-20260803-777",
                ],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )
        self.assertEqual(0, markdown_code)
        self.assertIn("# Release Attempt Report", markdown.getvalue())

    def test_missing_push_authorization_is_blocked_in_dirty_worktree(self) -> None:
        fixture = ReleaseReportFixture(self)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "approved-for-push", "selected-for-commit"
            ),
            encoding="utf-8",
        )

        report = fixture.report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertIn("Explicit approved-for-push authorization is missing.", report["missing_evidence"])
        self.assertEqual("dirty", report["git_worktree_state"])
        with redirect_stdout(io.StringIO()):
            code = AUDITOR.main(
                [
                    "--release-report",
                    "--repo",
                    EXPECTED_REPOSITORY,
                    "--base",
                    fixture.base,
                    "--head",
                    fixture.head,
                    "--crl",
                    "CRL-20260803-777",
                ],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
            )
        self.assertEqual(1, code)

    def test_stale_origin_base_and_unselected_file_are_blocked(self) -> None:
        fixture = ReleaseReportFixture(self)
        fixture._write("src/unselected.txt", "outside selected CRL\n")
        git(fixture.root, "add", "src/unselected.txt")
        git(fixture.root, "commit", "-qm", "unselected change")
        later_head = git(fixture.root, "rev-parse", "HEAD")
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", later_head)

        report = fixture.report(head=later_head)

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertIn("src/unselected.txt", report["unselected_changed_files"])
        self.assertTrue(any("origin/Dev" in blocker for blocker in report["blockers"]))

    def test_shared_file_without_hunk_evidence_is_not_verified(self) -> None:
        fixture = ReleaseReportFixture(self, shared=True)

        report = fixture.report()

        self.assertEqual("NOT VERIFIED", report["conclusion"])
        self.assertIn("src/feature.txt", report["shared_files"])

    def test_sensitive_path_blocks_without_printing_fixture_content(self) -> None:
        fixture = ReleaseReportFixture(self, env_file=True)

        report = fixture.report()
        rendered = AUDITOR.markdown_report(report)

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertIn("sensitive-file-path", report["sensitive_information"])
        self.assertNotIn("FIXTURE_VALUE", rendered)

    def test_generated_file_requires_explicit_review_evidence(self) -> None:
        fixture = ReleaseReportFixture(self, generated=True)

        report = fixture.report()

        self.assertEqual("NOT VERIFIED", report["conclusion"])
        self.assertIn("dist/generated.js", report["generated_files"])

    def test_repository_boundary_mismatch_is_blocked(self) -> None:
        fixture = ReleaseReportFixture(self)
        other_repository = "mobile" if EXPECTED_REPOSITORY == "root" else "root"

        report = AUDITOR.build_release_report(
            root=fixture.root,
            expected_repository=EXPECTED_REPOSITORY,
            repository=other_repository,
            base_reference=fixture.base,
            head_reference=fixture.head,
            crl_ids=["CRL-20260803-777"],
        )

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("Repository must be" in blocker for blocker in report["blockers"]))

    def test_invalid_base_reference_is_blocked_and_legacy_coverage_still_passes(self) -> None:
        fixture = ReleaseReportFixture(self)

        invalid = fixture.report(base="deadbeef")
        self.assertEqual("BLOCKED", invalid["conclusion"])
        self.assertEqual(0, AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY))

    def test_duplicate_crl_id_blocks_report(self) -> None:
        fixture = ReleaseReportFixture(self)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8")
            + "\n## CRL-20260803-777 — Duplicate fixture record\n",
            encoding="utf-8",
        )

        report = fixture.report()

        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertIn(
            "Duplicate CRL ID in this repository ledger: CRL-20260803-777",
            report["blockers"],
        )
        with redirect_stdout(io.StringIO()):
            code = AUDITOR.main(
                [
                    "--release-report",
                    "--repo",
                    EXPECTED_REPOSITORY,
                    "--base",
                    fixture.base,
                    "--head",
                    fixture.head,
                    "--crl",
                    "CRL-20260803-777",
                ],
                root=fixture.root,
                expected_repository=EXPECTED_REPOSITORY,
        )
        self.assertEqual(1, code)

        coverage_output = io.StringIO()
        with redirect_stdout(coverage_output):
            coverage_code = AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY)
        self.assertEqual(1, coverage_code)
        self.assertIn("Duplicate CRL ID", coverage_output.getvalue())

    def test_published_crl_cannot_append_behavior_update(self) -> None:
        fixture = ReleaseReportFixture(self)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "- Technical state: `committed`", "- Technical state: pushed"
            )
            + "\n### Update — Fixture behavior correction\n\n- New behavior: fixture changes after publication.\n",
            encoding="utf-8",
        )

        coverage_output = io.StringIO()
        with redirect_stdout(coverage_output):
            coverage_code = AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY)

        self.assertEqual(1, coverage_code)
        self.assertIn("Published CRL cannot add a behavior update", coverage_output.getvalue())
        self.assertEqual("BLOCKED", fixture.report()["conclusion"])

    def test_origin_crl_identity_change_blocks_coverage_audit(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "Fixture release attempt", "Different business unit"
            ),
            encoding="utf-8",
        )

        coverage_output = io.StringIO()
        with redirect_stdout(coverage_output):
            coverage_code = AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY)

        self.assertEqual(1, coverage_code)
        self.assertIn("immutable business identity", coverage_output.getvalue())
        report = fixture.report()
        self.assertEqual("BLOCKED", report["conclusion"])
        self.assertTrue(any("immutable business identity" in blocker for blocker in report["blockers"]))

    def test_origin_crl_cannot_be_omitted_from_local_ledger(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        (fixture.root / "docs/change-release-ledger.md").write_text(
            "# Change Release Ledger\n", encoding="utf-8"
        )

        coverage_output = io.StringIO()
        with redirect_stdout(coverage_output):
            coverage_code = AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY)

        self.assertEqual(1, coverage_code)
        self.assertIn("omits CRLs already present in origin/Dev", coverage_output.getvalue())

    def test_validation_evidence_may_change_without_reusing_business_identity(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "refs/remotes/origin/Dev", fixture.head)
        ledger = fixture.root / "docs/change-release-ledger.md"
        ledger.write_text(
            ledger.read_text(encoding="utf-8").replace(
                "fixture-validation` — passed: isolated Git fixture",
                "fixture-validation` — passed: refreshed local evidence",
            ),
            encoding="utf-8",
        )

        with redirect_stdout(io.StringIO()):
            coverage_code = AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY)

        self.assertEqual(0, coverage_code)

    def test_missing_origin_dev_is_not_verified(self) -> None:
        fixture = ReleaseReportFixture(self)
        git(fixture.root, "update-ref", "-d", "refs/remotes/origin/Dev")

        coverage_output = io.StringIO()
        with redirect_stdout(coverage_output):
            coverage_code = AUDITOR.main([], root=fixture.root, expected_repository=EXPECTED_REPOSITORY)

        self.assertEqual(2, coverage_code)
        self.assertIn("NOT VERIFIED", coverage_output.getvalue())


class LayeredHunkScopeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        git(self.root, "init", "-q")
        git(self.root, "config", "user.name", "Fixture")
        git(self.root, "config", "user.email", "fixture@example.invalid")
        self.base = self.commit({"docs/change-release-ledger.md": "# Change Release Ledger\n"})
        self.first = self.commit({"src/feature.txt": "initial text\n"})
        self.receipt_end = self.commit({"docs/change-release-ledger.md": "receipt\n"})
        self.second = self.commit({"src/feature.txt": "corrected text\n"})
        self.head = self.commit({"docs/change-release-ledger.md": "updated receipt\n"})
        self.sections = AUDITOR.parse_crl_sections_text(
            self.scope(1, self.base, self.receipt_end, include_ledger=True)
            + self.scope(2, self.receipt_end, self.second)
        )
        self.layers = [
            self.layer(1, self.base, self.receipt_end),
            self.layer(2, self.receipt_end, self.second),
        ]

    def commit(self, paths):
        for path, content in paths.items():
            file = self.root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(content)
            git(self.root, "add", "--", path)
        git(self.root, "commit", "-qm", "fixture")
        return git(self.root, "rev-parse", "HEAD")

    def scope(self, n, start, end, *, include_ledger=False):
        path, digest = next(iter(AUDITOR.diff_hunk_fingerprints(
            self.root, "src/feature.txt", f"{start}...{end}"
        )))
        ledger = "- `docs/change-release-ledger.md` — receipt\n" if include_ledger else ""
        return (
            f"## CRL-20261201-{n:03d} — fixture\n"
            f"- **Repository:** `{EXPECTED_REPOSITORY}`\n"
            f"### Files / Areas\n- `{path}` — fixture\n{ledger}"
            f"### Staged Commit Scope\n- **Repository:** `{EXPECTED_REPOSITORY}`\n"
            f"- **Status:** prepared\n- **Untracked review:** none\n"
            f"- `{path}` — SHA-256: `{digest}`\n"
        )

    def layer(self, n, start, end):
        return {
            "end": end,
            "crls": [f"{EXPECTED_REPOSITORY}/CRL-20261201-{n:03d}"],
            "patch_sha256": AUDITOR.content_patch_sha256(self.root, start, end),
        }

    def issues(self, *, head=None, candidate=None):
        return AUDITOR.layered_hunk_scope_issues(
            self.root, self.base, head or self.head, candidate or self.second,
            list(self.sections.values()), json.dumps(self.layers), EXPECTED_REPOSITORY,
        )

    def test_reconciles_coalesced_file_addition_without_rewriting_historical_scopes(self):
        self.assertNotEqual(
            AUDITOR.diff_hunk_fingerprints(self.root, "src/feature.txt", f"{self.base}...{self.head}"),
            AUDITOR.selected_scope_hunks(list(self.sections.values())),
        )
        self.assertEqual(self.issues(), [])

    def test_rejects_wrong_patch_even_on_exact_ancestry(self):
        self.layers[1]["patch_sha256"] = "0" * 64
        self.assertIn("patch fingerprint differs", self.issues()[0])

    def test_rejects_reused_crl_and_unconsumed_crl(self):
        self.layers[1]["crls"] = self.layers[0]["crls"]
        self.assertIn("previously unused", self.issues()[0])

    def test_rejects_ref_alias_instead_of_immutable_commit_id(self):
        self.layers[1]["end"] = "HEAD"
        self.assertIn("full commit SHA", self.issues()[0])

    def test_rejects_non_ledger_tail(self):
        git(self.root, "checkout", "-q", "--detach", self.second)
        tail = self.commit({"src/extra.txt": "unreviewed\n"})
        self.assertIn("ledger-only receipt", self.issues(head=tail)[0])

    def test_rejects_unselected_file_in_layer_even_with_updated_patch_fingerprint(self):
        git(self.root, "checkout", "-q", "--detach", self.receipt_end)
        extra = self.commit({"src/feature.txt": "corrected text\n", "src/extra.txt": "unreviewed\n"})
        self.layers[1] = self.layer(2, self.receipt_end, extra)
        self.assertIn("outside its own selected CRLs", self.issues(head=extra, candidate=extra)[0])

    def test_rejects_unreviewed_hunk_even_with_updated_patch_fingerprint(self):
        git(self.root, "checkout", "-q", "--detach", self.receipt_end)
        changed = self.commit({"src/feature.txt": "unreviewed\n"})
        self.layers[1] = self.layer(2, self.receipt_end, changed)
        self.assertIn("committed hunk fingerprints", self.issues(head=changed, candidate=changed)[0])

    def test_rejects_hidden_extra_content_commit_in_one_layer(self):
        git(self.root, "checkout", "-q", "--detach", self.receipt_end)
        self.commit({"src/feature.txt": "hidden intermediate change\n"})
        changed = self.commit({"src/feature.txt": "corrected text\n"})
        self.layers[1] = self.layer(2, self.receipt_end, changed)
        self.assertIn("exactly one content commit", self.issues(head=changed, candidate=changed)[0])

    def test_rejects_sensitive_marker_removed_in_a_later_receipt(self):
        git(self.root, "checkout", "-q", "--detach", self.first)
        ledger = "docs/change-release-ledger.md"
        self.commit({ledger: "-----BEGIN " + "PRIVATE KEY-----\n"})
        end = self.commit({ledger: "receipt\n"})
        candidate = self.commit({"src/feature.txt": "corrected text\n"})
        self.layers = [self.layer(1, self.base, end), self.layer(2, end, candidate)]
        self.assertEqual(AUDITOR.sensitive_categories(self.root, self.base, end, [ledger]), [])
        self.assertIn("sensitive information in a commit", self.issues(head=candidate, candidate=candidate)[0])

    def test_rejects_generated_metadata_path_removed_in_a_later_receipt(self):
        git(self.root, "checkout", "-q", "--detach", self.first)
        path = "docs/change-release-ledger.d/coverage/hidden.js"
        self.commit({path: "generated fixture\n"})
        git(self.root, "rm", "--", path)
        end = self.commit({"docs/change-release-ledger.md": "receipt\n"})
        candidate = self.commit({"src/feature.txt": "corrected text\n"})
        self.layers = [self.layer(1, self.base, end), self.layer(2, end, candidate)]
        self.assertNotIn(path, AUDITOR.range_paths(self.root, self.base, candidate))
        self.assertIn("generated paths hidden", self.issues(head=candidate, candidate=candidate)[0])

    def test_release_report_keeps_independent_review_and_authorization_required(self):
        git(self.root, "update-ref", "refs/remotes/origin/Dev", self.base)
        core = (
            self.scope(1, self.base, self.receipt_end, include_ledger=True)
            + self.scope(2, self.receipt_end, self.second)
            + f"""
### Release Attempts

#### RA-20261201-001

- Repository: {EXPECTED_REPOSITORY}
- Selected CRLs: CRL-20261201-001, CRL-20261201-002
- Selected CRL identities: {EXPECTED_REPOSITORY}/CRL-20261201-001, {EXPECTED_REPOSITORY}/CRL-20261201-002
- Intended action: push
- Branch: codex/layered-fixture
- Base: origin/Dev@{self.base}; fetched at fixture-time
- Commit SHA: {self.second}
- Candidate patch SHA-256: {AUDITOR.content_patch_sha256(self.root, self.base, self.second)}
- Dependencies: none
- Required validation: PASS
- Shared-hunk review: PASS
- Generated-file review: not applicable
- Technical state: committed
- Action conclusion: GO; blockers: none
- Hunk layers: {json.dumps(self.layers)}
"""
        )
        for auth, review, expected in [
            ("approved-for-push", "GO", "GO"),
            ("selected-for-commit", "GO", "NOT VERIFIED"),
            ("approved-for-push", "NO-GO", "BLOCKED"),
        ]:
            with self.subTest(auth=auth, review=review):
                git(self.root, "checkout", "-q", "--detach", self.second)
                head = self.commit({
                    "docs/change-release-ledger.md":
                    f"{core}- User authorization: {auth}\n- Independent review: {review}\n"
                })
                report = AUDITOR.build_release_report(
                    self.root, EXPECTED_REPOSITORY, EXPECTED_REPOSITORY, self.base, head,
                    ["CRL-20261201-001", "CRL-20261201-002"],
                )
                self.assertEqual(report["conclusion"], expected, report)
                self.assertIn(
                    ("committed hunk fingerprints", "PASS"),
                    [(c["gate"], c["result"]) for c in report["checks"]],
                )


class BusinessDocumentScopeTests(unittest.TestCase):
    def test_preserves_exact_document_paths_and_pdf_fingerprints(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            markdown = "docs/business/00-MZ 业务规则.md"
            pdf = "docs/business/11-MZ 功能地图.pdf"
            outside = "tmp/source.pdf"
            before = b"%PDF-1.4\n%\x80\x00fixture\n%%EOF\n"
            after = before.replace(b"fixture", b"updated")
            git(root, "init", "-q")
            git(root, "config", "user.name", "Ledger Fixture")
            git(root, "config", "user.email", "ledger-fixture@example.invalid")
            git(root, "config", "core.quotePath", "true")
            for path, data in [(markdown, b"# Layout"), (pdf, before), (outside, before)]:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_bytes(data)
            git(root, "add", "--", markdown, pdf, outside)
            git(root, "commit", "-qm", "Fixture baseline")
            base = git(root, "rev-parse", "HEAD")
            for path in (pdf, outside):
                (root / path).write_bytes(after)
            (root / markdown).write_text("# Changed layout")
            git(root, "add", "--", markdown, pdf, outside)

            section = AUDITOR.parse_crl_sections_text(
                f"## CRL-20261209-001 — Fixture\n### Files / Areas\n- `{markdown}`\n- `{pdf}`\n"
            )["CRL-20261209-001"]
            self.assertEqual(section.files, {markdown, pdf})
            self.assertEqual(set(AUDITOR.staged_paths(root)), {markdown, pdf, outside})
            self.assertEqual(AUDITOR.diff_hunk_fingerprints(root, outside, "--cached"), set())

            fingerprint = AUDITOR.diff_hunk_fingerprints(root, pdf, "--cached")
            self.assertEqual(len(fingerprint), 1)
            self.assertEqual(fingerprint, AUDITOR.diff_hunk_fingerprints(root, pdf, "--cached", base))
            (root / pdf).write_bytes(after.replace(b"updated", b"changed"))
            self.assertEqual(AUDITOR.diff_hunk_fingerprints(root, pdf, "--cached"), fingerprint)
            git(root, "add", "--", pdf)
            self.assertNotEqual(AUDITOR.diff_hunk_fingerprints(root, pdf, "--cached"), fingerprint)
            (root / pdf).write_bytes(b"\x00not a PDF")
            git(root, "add", "--", pdf)
            self.assertEqual(AUDITOR.diff_hunk_fingerprints(root, pdf, "--cached"), set())

            (root / pdf).write_bytes(after)
            git(root, "add", "--", pdf)
            git(root, "commit", "-qm", "Fixture candidate")
            head = git(root, "rev-parse", "HEAD")
            self.assertEqual(set(AUDITOR.range_paths(root, base, head)), {markdown, pdf, outside})
            self.assertEqual(AUDITOR.diff_hunk_fingerprints(root, pdf, f"{base}...{head}"), fingerprint)

if __name__ == "__main__":
    unittest.main()
