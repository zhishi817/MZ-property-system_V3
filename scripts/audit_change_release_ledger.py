#!/usr/bin/env python3
"""Audit ledger coverage, an exact pull-request range, or a Release Attempt."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
LEDGER_RELATIVE_PATH = Path("docs/change-release-ledger.md")
INCREMENTAL_LEDGER_RELATIVE_DIR = Path("docs/change-release-ledger.d")
INCREMENTAL_LEDGER_FILENAME = re.compile(r"^(CRL-\d{8}-\d{3})\.json$")
INCREMENTAL_LEDGER_MAX_BYTES = 64 * 1024
INCREMENTAL_LEDGER_KEYS = frozenset(
    {
        "schema_version",
        "crl",
        "repository",
        "title",
        "request",
        "outcome",
        "implementation",
        "impact_dependencies",
        "validation",
        "risks",
        "files",
        "staged_hunks",
        "release_attempt",
    }
)
INCREMENTAL_LEDGER_LIST_KEYS = (
    "implementation",
    "impact_dependencies",
    "validation",
    "risks",
)
INCREMENTAL_RELEASE_ATTEMPT_KEYS = frozenset(
    {
        "id",
        "intended_action",
        "branch",
        "base_sha",
        "fetched_at",
        "candidate_patch_sha256",
        "commit_sha",
        "dependencies",
        "required_validation",
        "shared_hunk_review",
        "generated_file_review",
        "technical_state",
        "user_authorization",
        "independent_review",
        "action_conclusion",
        "blockers",
    }
)
SENSITIVE_REGISTRATION_TEXT = re.compile(
    r"(?i)(?:postgres(?:ql)?://|authorization\s*:\s*bearer|"
    r"(?:api[_-]?key|token|password|secret)\s*[:=]|"
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----)"
)
FILES_HEADING = "### Files / Areas"
CRL_HEADING = re.compile(r"^## (CRL-\d{8}-\d{3})\b")
ATTEMPT_HEADING = re.compile(r"^#### (RA-[^\s]+)\b")
FIELD_LINE = re.compile(r"^- (?:\*\*)?([^:*]+?)(?:\*\*)?:\s*(.*)$")
CRL_ID = re.compile(r"CRL-\d{8}-\d{3}")
CRL_IDENTITY = re.compile(r"\b(root|mobile)/(CRL-\d{8}-\d{3})\b")
SHA = re.compile(r"\b[0-9a-fA-F]{7,64}\b")
DEPENDENCY_REFERENCE = re.compile(
    r"^(root|mobile)/(CRL-\d{8}-\d{3})@([0-9a-fA-F]{40})$"
)
PUBLISHED_TECHNICAL_STATE = re.compile(
    r"^- Technical state:\s*(?:pushed|merged|deployed)\b", re.IGNORECASE
)
BEHAVIOR_UPDATE_HEADING = re.compile(r"^### Update\b")
IMMUTABLE_IDENTITY_SUBSECTIONS = (
    "### Implementation",
    "### Files / Areas",
    "### Impact / Dependencies",
)
IMMUTABLE_IDENTITY_FIELDS = ("Request", "Outcome")
STAGED_SCOPE_HEADING = "### Staged Commit Scope"
SCOPE_HUNK = re.compile(
    r"^- `([^`]+)`\s+—\s+SHA-256:\s*`([0-9a-fA-F]{64})`\s*$"
)
DIFF_HUNK_HEADER = re.compile(
    r"^@@ -(?P<old_start>\d+)(?:,(?P<old_count>\d+))? \+(?P<new_start>\d+)(?:,(?P<new_count>\d+))? @@"
)


@dataclass(frozen=True)
class CrlSection:
    identifier: str
    lines: tuple[str, ...]
    files: frozenset[str]
    validation_lines: tuple[str, ...]


@dataclass(frozen=True)
class ReleaseAttempt:
    identifier: str
    selected_crls: frozenset[str]
    selected_identities: frozenset[str]
    fields: dict[str, str]


@dataclass(frozen=True)
class StagedCommitScope:
    repository: str | None
    status: str | None
    hunk_fingerprints: frozenset[tuple[str, str]]
    untracked_review: str


@dataclass(frozen=True)
class DependencyReference:
    repository: str
    crl_id: str
    sha: str


@dataclass(frozen=True)
class IncrementalRegistration:
    identifier: str
    repository: str
    source_path: str
    files: frozenset[str]
    section: CrlSection
    canonical_json: str


class GitError(RuntimeError):
    """A Git operation needed for a report could not be completed."""


def run_git(root: Path, *args: str, text: bool = True) -> str | bytes:
    result = subprocess.run(
        ["git", *args],
        cwd=root,
        check=False,
        capture_output=True,
        text=text,
    )
    if result.returncode:
        message = result.stderr.strip() if text else "Git command failed."
        raise GitError(message or "Git command failed.")
    return result.stdout


def git_paths(root: Path, *args: str) -> set[str]:
    output = run_git(root, args[0], "-z", *args[1:], text=False)
    assert isinstance(output, bytes)
    return {os.fsdecode(path) for path in output.split(b"\0") if path}


def changed_paths(root: Path) -> set[str]:
    return (
        git_paths(root, "diff", "--name-only")
        | git_paths(root, "diff", "--cached", "--name-only")
        | git_paths(root, "ls-files", "--others", "--exclude-standard")
    )


def recorded_paths(ledger: Path) -> set[str]:
    if not ledger.exists():
        return set()
    paths: set[str] = set()
    in_files = False
    for line in ledger.read_text(encoding="utf-8").splitlines():
        if line == FILES_HEADING:
            in_files = True
            continue
        if in_files and line.startswith("### "):
            in_files = False
        if in_files:
            if not line.startswith("- "):
                continue
            listed_paths, _, _ = line[2:].partition(" — ")
            paths.update(re.findall(r"`([^`]+)`", listed_paths))
    return paths


def ledger_preflight(root: Path, expected_repository: str = "root") -> int | None:
    try:
        sections = parse_crl_sections(root / LEDGER_RELATIVE_PATH)
        registrations = incremental_registrations(root, expected_repository)
        duplicate_ids = sorted(sections.keys() & registrations.keys())
        if duplicate_ids:
            raise ValueError(
                "Incremental registrations duplicate CRLs in the historical ledger: "
                + ", ".join(duplicate_ids)
            )
    except ValueError as error:
        print("Ledger structure errors:")
        print(f"- {error}")
        return 1
    structure_errors = published_crl_update_errors(sections)
    if structure_errors:
        print("Ledger structure errors:")
        for error in structure_errors:
            print(f"- {error}")
        return 1
    try:
        lineage_errors = remote_lineage_errors(root, sections)
        lineage_errors.extend(
            incremental_remote_lineage_errors(root, registrations, expected_repository)
        )
    except GitError:
        print("Ledger lineage: NOT VERIFIED (locally fetched origin/Dev ledger is unavailable).")
        return 2
    except ValueError as error:
        print("Ledger lineage errors:")
        print(f"- {error}")
        return 1
    if lineage_errors:
        print("Ledger lineage errors:")
        for error in lineage_errors:
            print(f"- {error}")
        return 1
    return None


def coverage_audit(root: Path, expected_repository: str = "root") -> int:
    preflight = ledger_preflight(root, expected_repository)
    if preflight is not None:
        return preflight
    try:
        changed = changed_paths(root)
    except GitError as error:
        print(str(error) or "Unable to inspect Git changes.", file=sys.stderr)
        return 2
    registration_scope = set(changed)
    try:
        registrations = incremental_registrations(root, expected_repository)
        if any(
            path.startswith(INCREMENTAL_LEDGER_RELATIVE_DIR.as_posix() + "/")
            for path in changed
        ):
            base = resolve_ref(root, "origin/Dev")
            head = resolve_ref(root, "HEAD")
            registration_scope |= git_paths(
                root, "diff", "--name-only", f"{base}...{head}"
            )
            registration_scope |= git_paths(
                root, "diff", "--name-only", "--no-renames", f"{base}...{head}"
            )
        incremental_paths, registration_errors = incremental_range_claims(
            registrations, registration_scope
        )
    except ValueError as error:
        print("Ledger structure errors:")
        print(f"- {error}")
        return 1
    if registration_errors:
        print("Incremental registration errors:")
        for error in registration_errors:
            print(f"- {error}")
        return 1
    recorded = recorded_paths(root / LEDGER_RELATIVE_PATH) | incremental_paths
    audited_changed = registration_scope if incremental_paths else changed
    uncovered = sorted(audited_changed - recorded)
    print(f"Changed files: {len(audited_changed)}")
    print(f"Recorded changed files: {len(audited_changed & recorded)}")
    if uncovered:
        print("Uncovered files:")
        for path in uncovered:
            print(f"- {path}")
        return 1
    print("Coverage: PASS")
    return 0


def range_coverage_audit(
    root: Path,
    base_reference: str,
    head_reference: str,
    expected_repository: str = "root",
) -> int:
    preflight = ledger_preflight(root, expected_repository)
    if preflight is not None:
        return preflight
    try:
        base = resolve_ref(root, base_reference)
        head = resolve_ref(root, head_reference)
        revision_range = f"{base}...{head}"
        changed = git_paths(root, "diff", "--name-only", revision_range)
        changed |= git_paths(root, "diff", "--name-only", "--no-renames", revision_range)
        run_git(root, "diff", "--check", revision_range)
    except GitError as error:
        print(str(error) or "Unable to inspect the pull-request range.", file=sys.stderr)
        return 2
    try:
        registrations = incremental_registrations(root, expected_repository)
        incremental_paths, registration_errors = incremental_range_claims(
            registrations, changed
        )
    except ValueError as error:
        print("Ledger structure errors:")
        print(f"- {error}")
        return 1
    if registration_errors:
        print("Incremental registration errors:")
        for error in registration_errors:
            print(f"- {error}")
        return 1
    recorded = recorded_paths(root / LEDGER_RELATIVE_PATH) | incremental_paths
    uncovered = sorted(changed - recorded)
    print(f"Audit scope: {base}...{head}")
    print(f"Changed files: {len(changed)}")
    print(f"Recorded changed files: {len(changed & recorded)}")
    if uncovered:
        print("Uncovered files:")
        for path in uncovered:
            print(f"- {path}")
        return 1
    print("Coverage: PASS")
    return 0


def safe_registration_text(value: Any, field: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"Incremental registration field `{field}` must be a string.")
    if value != value.strip() or not value or len(value) > 1000:
        raise ValueError(
            f"Incremental registration field `{field}` must be non-empty, trimmed, and at most 1000 characters."
        )
    if len(value.splitlines()) != 1 or any(
        unicodedata.category(character).startswith("C") for character in value
    ):
        raise ValueError(
            f"Incremental registration field `{field}` contains a control character."
        )
    if SENSITIVE_REGISTRATION_TEXT.search(value):
        raise ValueError(
            f"Incremental registration field `{field}` contains potentially sensitive material."
        )
    return value


def normalized_registration_path(value: Any) -> str:
    if not isinstance(value, str) or not value or value != value.strip():
        raise ValueError("Incremental registration file paths must be non-empty strings without surrounding whitespace.")
    if "\\" in value or "\x00" in value:
        raise ValueError(f"Incremental registration contains an invalid file path: {value!r}.")
    path = PurePosixPath(value)
    if (
        path.is_absolute()
        or value != path.as_posix()
        or any(part in ("", ".", "..") for part in path.parts)
    ):
        raise ValueError(f"Incremental registration contains a non-normalized file path: {value!r}.")
    return value


def incremental_registration_section(
    value: dict[str, Any], source_path: str
) -> CrlSection:
    attempt = value["release_attempt"]
    lines = [
        f"## {value['crl']} — {value['title']}",
        "",
        f"- **Repository:** `{value['repository']}`",
        f"- **Request:** {value['request']}",
        f"- **Outcome:** {value['outcome']}",
        "",
        "### Implementation",
        "",
        *(f"- {item}" for item in value["implementation"]),
        "",
        "### Files / Areas",
        "",
        *(f"- `{path}` — exact incremental scope." for path in value["files"]),
        "",
        "### Impact / Dependencies",
        "",
        *(f"- {item}" for item in value["impact_dependencies"]),
        "",
        "### Validation",
        "",
        *(f"- {item}" for item in value["validation"]),
        "",
        "### Staged Commit Scope",
        "",
        f"- **Repository:** `{value['repository']}`",
        "- **Status:** `prepared`",
        "- **Untracked review:** `none`",
        *(
            f"- `{item['path']}` — SHA-256: `{item['sha256']}`"
            for item in value["staged_hunks"]
        ),
        "",
        "### Release Attempts",
        "",
        f"#### {attempt['id']}",
        "",
        f"- Repository: `{value['repository']}`",
        f"- Selected CRLs: `{value['crl']}`",
        f"- Selected CRL identities: `{value['repository']}/{value['crl']}`",
        f"- Intended action: `{attempt['intended_action']}`",
        f"- Branch: `{attempt['branch']}`",
        f"- Base: `origin/Dev@{attempt['base_sha']}`; fetched at `{attempt['fetched_at']}`",
        f"- Candidate patch SHA-256: `{attempt['candidate_patch_sha256']}`",
        f"- Commit SHA: `{attempt['commit_sha']}`",
        f"- Dependencies: {attempt['dependencies']}",
        f"- Required validation: {attempt['required_validation']}",
        f"- Shared-hunk review: {attempt['shared_hunk_review']}",
        f"- Generated-file review: {attempt['generated_file_review']}",
        f"- Technical state: `{attempt['technical_state']}`",
        f"- User authorization: `{attempt['user_authorization']}`",
        f"- Independent review: {attempt['independent_review']}",
        f"- Action conclusion: `{attempt['action_conclusion']}`; blockers: {attempt['blockers']}",
        "",
        "### Risks / Release Notes",
        "",
        *(f"- {item}" for item in value["risks"]),
    ]
    parsed = parse_crl_sections_text("\n".join(lines) + "\n")
    section = parsed.get(value["crl"])
    if section is None:
        raise ValueError(
            f"Incremental registration `{source_path}` could not be materialized as a CRL."
        )
    return section


def parse_incremental_registration_text(
    text: str,
    source_path: str,
    expected_repository: str,
) -> IncrementalRegistration:
    try:
        value = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(
            f"Incremental registration `{source_path}` is not valid JSON: {error.msg}."
        ) from error
    if not isinstance(value, dict):
        raise ValueError(f"Incremental registration `{source_path}` must contain one JSON object.")
    keys = frozenset(value)
    if keys != INCREMENTAL_LEDGER_KEYS:
        missing = sorted(INCREMENTAL_LEDGER_KEYS - keys)
        unknown = sorted(keys - INCREMENTAL_LEDGER_KEYS)
        detail = []
        if missing:
            detail.append("missing " + ", ".join(missing))
        if unknown:
            detail.append("unknown " + ", ".join(unknown))
        raise ValueError(
            f"Incremental registration `{source_path}` has an invalid schema ({'; '.join(detail)})."
        )
    if value["schema_version"] != 1 or isinstance(value["schema_version"], bool):
        raise ValueError(
            f"Incremental registration `{source_path}` must use schema_version 1."
        )
    source_name = PurePosixPath(source_path).name
    filename_match = INCREMENTAL_LEDGER_FILENAME.fullmatch(source_name)
    if not filename_match:
        raise ValueError(
            f"Incremental registration filename must be CRL-YYYYMMDD-NNN.json: `{source_path}`."
        )
    identifier = safe_registration_text(value["crl"], "crl")
    if identifier != filename_match.group(1):
        raise ValueError(
            f"Incremental registration `{source_path}` CRL must match its filename."
        )
    repository = safe_registration_text(value["repository"], "repository")
    if repository != expected_repository:
        raise ValueError(
            f"Incremental registration `{source_path}` repository must be `{expected_repository}`."
        )
    for field in ("title", "request", "outcome"):
        safe_registration_text(value[field], field)
    for field in INCREMENTAL_LEDGER_LIST_KEYS:
        items = value[field]
        if not isinstance(items, list) or not items:
            raise ValueError(
                f"Incremental registration field `{field}` must be a non-empty list."
            )
        for index, item in enumerate(items):
            safe_registration_text(item, f"{field}[{index}]")
    raw_files = value["files"]
    if not isinstance(raw_files, list) or not raw_files:
        raise ValueError("Incremental registration field `files` must be a non-empty list.")
    files = [normalized_registration_path(path) for path in raw_files]
    if files != sorted(files):
        raise ValueError(
            f"Incremental registration `{source_path}` file paths must be sorted."
        )
    if len(files) != len(set(files)):
        raise ValueError(
            f"Incremental registration `{source_path}` contains duplicate file paths."
        )
    if source_path not in files:
        raise ValueError(
            f"Incremental registration `{source_path}` must list itself in `files`."
        )
    other_registration_paths = sorted(
        path
        for path in files
        if path.startswith(INCREMENTAL_LEDGER_RELATIVE_DIR.as_posix() + "/")
        and path != source_path
    )
    if other_registration_paths:
        raise ValueError(
            f"Incremental registration `{source_path}` cannot claim another registration: "
            + ", ".join(other_registration_paths)
            + "."
        )
    raw_hunks = value["staged_hunks"]
    if not isinstance(raw_hunks, list) or not raw_hunks:
        raise ValueError(
            "Incremental registration field `staged_hunks` must be a non-empty list."
        )
    normalized_hunks: list[tuple[str, str]] = []
    for index, item in enumerate(raw_hunks):
        if not isinstance(item, dict) or frozenset(item) != {"path", "sha256"}:
            raise ValueError(
                f"Incremental registration staged_hunks[{index}] must contain only path and sha256."
            )
        path = normalized_registration_path(item["path"])
        fingerprint = item["sha256"]
        if not isinstance(fingerprint, str) or not re.fullmatch(
            r"[0-9a-f]{64}", fingerprint
        ):
            raise ValueError(
                f"Incremental registration staged_hunks[{index}] has an invalid SHA-256."
            )
        if path not in files or path == source_path:
            raise ValueError(
                f"Incremental registration staged_hunks[{index}] must bind a listed non-registration path."
            )
        normalized_hunks.append((path, fingerprint))
    if normalized_hunks != sorted(normalized_hunks):
        raise ValueError(
            f"Incremental registration `{source_path}` staged_hunks must be sorted."
        )
    if len(normalized_hunks) != len(set(normalized_hunks)):
        raise ValueError(
            f"Incremental registration `{source_path}` contains duplicate staged hunk fingerprints."
        )
    attempt = value["release_attempt"]
    if not isinstance(attempt, dict) or frozenset(attempt) != INCREMENTAL_RELEASE_ATTEMPT_KEYS:
        raise ValueError(
            f"Incremental registration `{source_path}` release_attempt has an invalid schema."
        )
    for field, attempt_value in attempt.items():
        safe_registration_text(attempt_value, f"release_attempt.{field}")
    if not re.fullmatch(r"RA-\d{8}-\d{3}", attempt["id"]):
        raise ValueError(
            f"Incremental registration `{source_path}` release attempt ID is invalid."
        )
    if attempt["intended_action"] not in {"commit", "push"}:
        raise ValueError(
            f"Incremental registration `{source_path}` intended action is invalid."
        )
    for field in ("base_sha",):
        if not re.fullmatch(r"[0-9a-f]{40}", attempt[field]):
            raise ValueError(
                f"Incremental registration `{source_path}` {field} must be a full commit SHA."
            )
    commit_sha = attempt["commit_sha"]
    if commit_sha != "not committed" and not re.fullmatch(
        r"[0-9a-f]{40}", commit_sha
    ):
        raise ValueError(
            f"Incremental registration `{source_path}` commit_sha must be `not committed` or a full commit SHA."
        )
    if commit_sha == "not committed" and (
        attempt["intended_action"] != "commit"
        or attempt["technical_state"] not in {"candidate", "verified"}
    ):
        raise ValueError(
            f"Incremental registration `{source_path}` may use `not committed` only for a candidate or verified commit attempt."
        )
    if not re.fullmatch(r"[0-9a-f]{64}", attempt["candidate_patch_sha256"]):
        raise ValueError(
            f"Incremental registration `{source_path}` candidate patch SHA-256 is invalid."
        )
    if attempt["technical_state"] not in {
        "candidate",
        "verified",
        "committed",
        "pushed",
        "merged",
        "deployed",
    }:
        raise ValueError(
            f"Incremental registration `{source_path}` technical state is invalid."
        )
    if attempt["user_authorization"] not in {
        "not-selected",
        "selected-for-commit",
        "approved-for-push",
    }:
        raise ValueError(
            f"Incremental registration `{source_path}` user authorization is invalid."
        )
    if attempt["action_conclusion"] not in {"GO", "BLOCKED", "NOT VERIFIED"}:
        raise ValueError(
            f"Incremental registration `{source_path}` action conclusion is invalid."
        )
    section = incremental_registration_section(value, source_path)
    return IncrementalRegistration(
        identifier=identifier,
        repository=repository,
        source_path=source_path,
        files=frozenset(files),
        section=section,
        canonical_json=json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
    )


def incremental_registrations(
    root: Path, expected_repository: str
) -> dict[str, IncrementalRegistration]:
    directory = root / INCREMENTAL_LEDGER_RELATIVE_DIR
    if not directory.exists():
        return {}
    if not directory.is_dir() or directory.is_symlink():
        raise ValueError("Incremental ledger path must be a real directory, not a symlink.")
    registrations: dict[str, IncrementalRegistration] = {}
    for path in sorted(directory.iterdir()):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Incremental ledger contains a non-regular file: `{relative}`.")
        if path.stat().st_size > INCREMENTAL_LEDGER_MAX_BYTES:
            raise ValueError(f"Incremental registration `{relative}` exceeds 64 KiB.")
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError as error:
            raise ValueError(
                f"Incremental registration `{relative}` must be UTF-8 text."
            ) from error
        registration = parse_incremental_registration_text(
            text, relative, expected_repository
        )
        if registration.identifier in registrations:
            raise ValueError(
                f"Duplicate incremental CRL ID: {registration.identifier}."
            )
        registrations[registration.identifier] = registration
    return registrations


def repository_crl_sections(
    root: Path, expected_repository: str
) -> tuple[dict[str, CrlSection], dict[str, IncrementalRegistration]]:
    sections = parse_crl_sections(root / LEDGER_RELATIVE_PATH)
    registrations = incremental_registrations(root, expected_repository)
    duplicate_ids = sorted(sections.keys() & registrations.keys())
    if duplicate_ids:
        raise ValueError(
            "Incremental registrations duplicate CRLs in the historical ledger: "
            + ", ".join(duplicate_ids)
        )
    sections.update(
        {identifier: registration.section for identifier, registration in registrations.items()}
    )
    return sections, registrations


def is_ledger_metadata_path(path: str) -> bool:
    return path == LEDGER_RELATIVE_PATH.as_posix() or path.startswith(
        INCREMENTAL_LEDGER_RELATIVE_DIR.as_posix() + "/"
    )


def incremental_registrations_at_ref(
    root: Path, reference: str, expected_repository: str
) -> dict[str, IncrementalRegistration]:
    output = run_git(
        root,
        "ls-tree",
        "-r",
        "--name-only",
        reference,
        "--",
        INCREMENTAL_LEDGER_RELATIVE_DIR.as_posix(),
    )
    assert isinstance(output, str)
    registrations: dict[str, IncrementalRegistration] = {}
    for source_path in sorted(line for line in output.splitlines() if line.strip()):
        text = run_git(root, "show", f"{reference}:{source_path}")
        assert isinstance(text, str)
        registration = parse_incremental_registration_text(
            text, source_path, expected_repository
        )
        if registration.identifier in registrations:
            raise ValueError(
                f"Duplicate incremental CRL ID at {reference}: {registration.identifier}."
            )
        registrations[registration.identifier] = registration
    return registrations


def incremental_remote_lineage_errors(
    root: Path,
    local: dict[str, IncrementalRegistration],
    expected_repository: str,
) -> list[str]:
    remote = incremental_registrations_at_ref(root, "origin/Dev", expected_repository)
    errors: list[str] = []
    missing = sorted(remote.keys() - local.keys())
    if missing:
        errors.append(
            "Local incremental ledger omits registrations already present in origin/Dev: "
            + ", ".join(missing)
            + "."
        )
    for identifier in sorted(remote.keys() & local.keys()):
        if remote[identifier] != local[identifier]:
            errors.append(
                f"Incremental registration {identifier} differs from origin/Dev; registrations are append-only."
            )
    return errors


def incremental_range_claims(
    registrations: dict[str, IncrementalRegistration],
    changed: set[str],
) -> tuple[set[str], list[str]]:
    changed_registration_paths = {
        path
        for path in changed
        if path.startswith(INCREMENTAL_LEDGER_RELATIVE_DIR.as_posix() + "/")
    }
    if not changed_registration_paths:
        return set(), []
    active = [
        registration
        for registration in registrations.values()
        if registration.source_path in changed_registration_paths
    ]
    errors: list[str] = []
    unknown = sorted(
        changed_registration_paths
        - {registration.source_path for registration in active}
    )
    if unknown:
        errors.append(
            "Changed incremental ledger paths are not valid registrations: "
            + ", ".join(unknown)
            + "."
        )
    claimed_by_path: dict[str, list[str]] = {}
    for registration in active:
        for path in registration.files:
            claimed_by_path.setdefault(path, []).append(registration.identifier)
    overlapping = sorted(path for path, owners in claimed_by_path.items() if len(owners) > 1)
    if overlapping:
        errors.append(
            "Changed paths are claimed by more than one incremental registration: "
            + ", ".join(overlapping)
            + "."
        )
    claimed = set(claimed_by_path)
    wrong = sorted(claimed - changed)
    missing = sorted(changed - claimed)
    if wrong:
        errors.append(
            "Incremental registrations claim paths outside this exact change range: "
            + ", ".join(wrong)
            + "."
        )
    if missing:
        errors.append(
            "Incremental registrations do not cover every path in this exact change range: "
            + ", ".join(missing)
            + "."
        )
    return claimed, errors


def canonical_field_name(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.lower()).strip("_")


def looks_like_path(value: str) -> bool:
    if value.startswith(("CRL-", "FR-", "file://")):
        return False
    if " " in value:
        if not value.startswith("docs/business/"):
            return False
        try:
            normalized_registration_path(value)
        except ValueError:
            return False
        return not any(ord(character) < 32 for character in value)
    return value == "AGENTS.md" or "/" in value or "." in Path(value).name


def subsection(lines: tuple[str, ...], heading: str) -> tuple[str, ...]:
    start = next((index for index, line in enumerate(lines) if line == heading), None)
    if start is None:
        return ()
    result: list[str] = []
    for line in lines[start + 1 :]:
        if line.startswith("### ") or line.startswith("## "):
            break
        result.append(line)
    return tuple(result)


def parse_crl_sections(ledger: Path) -> dict[str, CrlSection]:
    if not ledger.exists():
        raise ValueError("Ledger file is missing.")
    return parse_crl_sections_text(ledger.read_text(encoding="utf-8"))


def parse_crl_sections_text(text: str) -> dict[str, CrlSection]:
    lines = tuple(text.splitlines())
    starts = [(index, match.group(1)) for index, line in enumerate(lines) if (match := CRL_HEADING.match(line))]
    sections: dict[str, CrlSection] = {}
    for position, (start, identifier) in enumerate(starts):
        if identifier in sections:
            raise ValueError(f"Duplicate CRL ID in this repository ledger: {identifier}")
        end = starts[position + 1][0] if position + 1 < len(starts) else len(lines)
        section_lines = lines[start:end]
        file_lines = subsection(section_lines, FILES_HEADING)
        files = {
            candidate
            for line in file_lines
            for candidate in re.findall(r"`([^`]+)`", line)
            if looks_like_path(candidate)
        }
        sections[identifier] = CrlSection(
            identifier=identifier,
            lines=section_lines,
            files=frozenset(files),
            validation_lines=subsection(section_lines, "### Validation"),
        )
    return sections


def parse_attempts(section: CrlSection) -> list[ReleaseAttempt]:
    starts = [index for index, line in enumerate(section.lines) if ATTEMPT_HEADING.match(line)]
    attempts: list[ReleaseAttempt] = []
    for position, start in enumerate(starts):
        heading = ATTEMPT_HEADING.match(section.lines[start])
        assert heading is not None
        next_attempt = starts[position + 1] if position + 1 < len(starts) else len(section.lines)
        next_subsection = next(
            (index for index in range(start + 1, len(section.lines)) if section.lines[index].startswith("### ")),
            len(section.lines),
        )
        end = min(next_attempt, next_subsection)
        fields: dict[str, str] = {}
        for line in section.lines[start + 1 : end]:
            match = FIELD_LINE.match(line)
            if match:
                fields[canonical_field_name(match.group(1))] = match.group(2).strip()
        selected = frozenset(CRL_ID.findall(fields.get("selected_crls", "")))
        selected_identities = frozenset(
            f"{repository}/{identifier}"
            for repository, identifier in CRL_IDENTITY.findall(
                fields.get("selected_crl_identities", "")
            )
        )
        attempts.append(
            ReleaseAttempt(
                identifier=heading.group(1),
                selected_crls=selected,
                selected_identities=selected_identities,
                fields=fields,
            )
        )
    return attempts


def release_attempt_block(section: CrlSection, identifier: str) -> tuple[str, ...] | None:
    """Return one Release Attempt's original ledger lines, including its heading."""
    starts = [index for index, line in enumerate(section.lines) if ATTEMPT_HEADING.match(line)]
    for position, start in enumerate(starts):
        heading = ATTEMPT_HEADING.match(section.lines[start])
        assert heading is not None
        if heading.group(1) != identifier:
            continue
        next_attempt = starts[position + 1] if position + 1 < len(starts) else len(section.lines)
        next_subsection = next(
            (index for index in range(start + 1, len(section.lines)) if section.lines[index].startswith("### ")),
            len(section.lines),
        )
        end = min(next_attempt, next_subsection)
        return section.lines[start:end]
    return None


def ledger_sections_at_ref(root: Path, reference: str) -> dict[str, CrlSection]:
    text = run_git(root, "show", f"{reference}:{LEDGER_RELATIVE_PATH.as_posix()}")
    assert isinstance(text, str)
    return parse_crl_sections_text(text)


def canonical_crl_identity(repository: str, identifier: str) -> str:
    return f"{repository}/{identifier}"


def declared_repository(section: CrlSection) -> str | None:
    value = identity_field(section, "Repository")
    return leading_status(value, ("root", "mobile"))


def parse_staged_commit_scope(section: CrlSection) -> StagedCommitScope:
    lines = subsection(section.lines, STAGED_SCOPE_HEADING)
    fields: dict[str, str] = {}
    hunk_fingerprints: set[tuple[str, str]] = set()
    for line in lines:
        field = FIELD_LINE.match(line)
        if field:
            fields[canonical_field_name(field.group(1))] = field.group(2).strip()
        hunk = SCOPE_HUNK.match(line)
        if hunk:
            hunk_fingerprints.add((hunk.group(1), hunk.group(2).lower()))
    return StagedCommitScope(
        repository=leading_status(fields.get("repository", ""), ("root", "mobile")),
        status=leading_status(fields.get("status", ""), ("prepared", "not prepared")),
        hunk_fingerprints=frozenset(hunk_fingerprints),
        untracked_review=fields.get("untracked_review", ""),
    )


def published_crl_update_errors(sections: dict[str, CrlSection]) -> list[str]:
    """Reject a behavior update appended after a CRL was already released."""
    errors: list[str] = []
    for section in sections.values():
        published_at = max(
            (
                index
                for index, line in enumerate(section.lines)
                if PUBLISHED_TECHNICAL_STATE.match(line)
            ),
            default=None,
        )
        if published_at is None:
            continue
        if any(BEHAVIOR_UPDATE_HEADING.match(line) for line in section.lines[published_at + 1 :]):
            errors.append(
                "Published CRL cannot add a behavior update after release evidence: "
                f"{section.identifier}. Allocate a new CRL and link the earlier unit."
            )
    return errors


def normalized_identity_text(value: str) -> str:
    return " ".join(value.split())


def identity_field(section: CrlSection, name: str) -> str:
    marker = re.compile(rf"^- \*\*{re.escape(name)}:\*\*\s*(.*)$")
    return next(
        (
            normalized_identity_text(match.group(1))
            for line in section.lines
            if (match := marker.match(line))
        ),
        "",
    )


def immutable_identity(section: CrlSection) -> dict[str, str]:
    identity = {"title": normalized_identity_text(section.lines[0]) if section.lines else ""}
    identity.update({name: identity_field(section, name) for name in IMMUTABLE_IDENTITY_FIELDS})
    identity.update(
        {
            heading: normalized_identity_text("\n".join(subsection(section.lines, heading)))
            for heading in IMMUTABLE_IDENTITY_SUBSECTIONS
        }
    )
    return identity


def remote_lineage_errors(root: Path, sections: dict[str, CrlSection]) -> list[str]:
    """Require local CRLs to preserve every existing origin/Dev business identity."""
    remote_text = run_git(root, "show", f"origin/Dev:{LEDGER_RELATIVE_PATH.as_posix()}")
    assert isinstance(remote_text, str)
    remote_sections = parse_crl_sections_text(remote_text)
    errors: list[str] = []
    missing_ids = sorted(remote_sections.keys() - sections.keys())
    if missing_ids:
        errors.append(
            "Local ledger omits CRLs already present in origin/Dev: "
            + ", ".join(missing_ids)
            + ". Restore the remote records before adding new units."
        )
    for identifier in sorted(remote_sections.keys() & sections.keys()):
        remote_identity = immutable_identity(remote_sections[identifier])
        local_identity = immutable_identity(sections[identifier])
        changed_parts = [
            name for name in remote_identity if remote_identity[name] != local_identity[name]
        ]
        if changed_parts:
            errors.append(
                f"CRL {identifier} changes origin/Dev immutable business identity "
                f"({', '.join(changed_parts)}). Allocate a new CRL and retain the remote record unchanged."
            )
    return errors


def field_value(attempt: ReleaseAttempt, name: str) -> str:
    return attempt.fields.get(canonical_field_name(name), "")


def parse_dependency_references(value: str) -> tuple[DependencyReference, ...]:
    """Parse exact dependency identities without accepting free-form release notes."""
    normalized = value.replace("`", "").strip().rstrip(".")
    if normalized.lower() == "none":
        return ()
    if not normalized:
        raise ValueError("Release Attempt Dependencies field is missing.")
    references: list[DependencyReference] = []
    for item in normalized.split(";"):
        match = DEPENDENCY_REFERENCE.fullmatch(item.strip())
        if not match:
            raise ValueError(
                "Dependencies must be `none` or semicolon-separated "
                "`root|mobile/CRL-YYYYMMDD-NNN@<40-character commit SHA>` references."
            )
        references.append(
            DependencyReference(
                repository=match.group(1),
                crl_id=match.group(2),
                sha=match.group(3).lower(),
            )
        )
    if len(set(references)) != len(references):
        raise ValueError("Dependencies contains a duplicate canonical dependency reference.")
    return tuple(references)


def dependency_reference_text(reference: DependencyReference) -> str:
    return f"{reference.repository}/{reference.crl_id}@{reference.sha}"


def dependency_issues(
    root: Path,
    attempt: ReleaseAttempt,
    expected_repository: str,
    head: str,
    sections: dict[str, CrlSection],
) -> tuple[list[DependencyReference], list[str], list[str], list[dict[str, str]]]:
    """Validate same-repository CRL/commit binding and fail closed across repositories."""
    errors: list[str] = []
    missing: list[str] = []
    checks: list[dict[str, str]] = []
    try:
        references = list(parse_dependency_references(field_value(attempt, "Dependencies")))
    except ValueError as error:
        errors.append(str(error))
        checks.append(check_item("dependency references", "FAIL", str(error)))
        return [], errors, missing, checks
    local_references = [reference for reference in references if reference.repository == expected_repository]
    cross_references = [reference for reference in references if reference.repository != expected_repository]
    local_errors: list[str] = []
    for reference in local_references:
        section = sections.get(reference.crl_id)
        if section is None:
            local_errors.append(
                f"Same-repository dependency {dependency_reference_text(reference)} does not name a CRL in this ledger."
            )
            continue
        try:
            resolved = resolve_ref(root, reference.sha)
        except GitError:
            local_errors.append(
                f"Same-repository dependency {dependency_reference_text(reference)} cannot be resolved locally."
            )
            continue
        if resolved != reference.sha or not is_ancestor(root, resolved, head):
            local_errors.append(
                f"Same-repository dependency {dependency_reference_text(reference)} is not an ancestor of the report head."
            )
            continue
        reference_identity = canonical_crl_identity(reference.repository, reference.crl_id)
        matching_attempt = False
        for dependency_attempt in parse_attempts(section):
            if reference_identity not in dependency_attempt.selected_identities:
                continue
            commit_match = SHA.search(field_value(dependency_attempt, "Commit SHA"))
            if not commit_match:
                continue
            try:
                dependency_commit = resolve_ref(root, commit_match.group(0))
            except GitError:
                continue
            if dependency_commit == reference.sha:
                matching_attempt = True
                break
        if not matching_attempt:
            local_errors.append(
                f"Same-repository dependency {dependency_reference_text(reference)} is not bound to a recorded content commit for that CRL."
            )
    if local_errors:
        errors.extend(local_errors)
        checks.append(check_item("same-repository dependencies", "FAIL", "; ".join(local_errors)))
    else:
        evidence = "No same-repository dependencies." if not local_references else "; ".join(
            dependency_reference_text(reference) for reference in local_references
        )
        checks.append(check_item("same-repository dependencies", "PASS", evidence))
    if cross_references:
        evidence = field_value(attempt, "Cross-repository dependency verification")
        missing.append(
            "Cross-repository dependencies cannot be verified from a free-text field; run the paired repository's exact verification instead."
        )
        checks.append(check_item("cross-repository dependencies", "NOT VERIFIED", evidence or "not recorded"))
    else:
        checks.append(check_item("cross-repository dependencies", "PASS", "No cross-repository dependencies."))
    return references, errors, missing, checks


def leading_status(value: str, allowed: tuple[str, ...]) -> str | None:
    normalized = value.replace("`", "").replace("*", "").strip().lower()
    for status in allowed:
        if normalized.startswith(status):
            return status
    return None


def resolve_ref(root: Path, reference: str) -> str:
    output = run_git(root, "rev-parse", "--verify", f"{reference}^{{commit}}")
    assert isinstance(output, str)
    return output.strip()


def is_ancestor(root: Path, ancestor: str, descendant: str) -> bool:
    result = subprocess.run(
        ["git", "merge-base", "--is-ancestor", ancestor, descendant],
        cwd=root,
        check=False,
        capture_output=True,
        text=True,
    )
    return result.returncode == 0


def range_paths(root: Path, base: str, head: str) -> list[str]:
    return sorted(git_paths(root, "diff", "--name-only", f"{base}...{head}"))


def business_pdf_fingerprint(root: Path, path: str, *range_args: str) -> set[tuple[str, str]]:
    """Bind a business PDF to its exact stored Git bytes, never the mutable working copy."""
    raw = run_git(
        root, "diff", "--raw", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff",
        *range_args, "--", f":(literal){path}", text=False,
    )
    assert isinstance(raw, bytes)
    fields = raw.split(b"\0")
    if len(fields) != 3 or fields[1] != os.fsencode(path) or fields[2]:
        return set()
    header = re.fullmatch(
        rb":(100644|000000) (100644|000000) ([a-f0-9]{40,64}) ([a-f0-9]{40,64}) [AMD]",
        fields[0],
    )
    if not header:
        return set()
    digests: list[str] = []
    for mode, oid in zip(header.groups()[:2], header.groups()[2:]):
        if mode == b"000000":
            if oid.strip(b"0"):
                return set()
            digests.append("absent")
            continue
        if not oid.strip(b"0"):
            return set()
        size = int(run_git(root, "cat-file", "-s", oid.decode("ascii")))
        if not 0 < size <= 32 * 1024 * 1024:
            return set()
        blob = run_git(root, "cat-file", "blob", oid.decode("ascii"), text=False)
        assert isinstance(blob, bytes)
        if not blob.startswith(b"%PDF-") or not blob.rstrip().endswith(b"%%EOF"):
            return set()
        digests.append(hashlib.sha256(blob).hexdigest())

    encoded = "\0".join(("business-pdf-v1", path, *digests)).encode("utf-8")
    return {(path, hashlib.sha256(encoded).hexdigest())}


def diff_hunk_fingerprints(root: Path, path: str, *range_args: str) -> set[tuple[str, str]]:
    """Hash textual hunks or, for business PDFs only, the exact Git blob transition."""
    if path.startswith("docs/business/") and path.endswith(".pdf"):
        return business_pdf_fingerprint(root, path, *range_args)
    output = run_git(
        root,
        "diff",
        "--no-ext-diff",
        "--unified=0",
        *range_args,
        "--",
        path,
    )
    assert isinstance(output, str)
    hunks: list[str] = []
    current: list[str] = []
    for line in output.splitlines(keepends=True):
        if line.startswith("@@ "):
            if current:
                hunks.append("".join(current))
            current = [line]
        elif current:
            current.append(line)
    if current:
        hunks.append("".join(current))
    return {
        (path, hashlib.sha256(f"{path}\0{hunk}".encode("utf-8")).hexdigest())
        for hunk in hunks
    }


def staged_paths(root: Path) -> list[str]:
    return sorted(git_paths(root, "diff", "--cached", "--name-only"))


def untracked_paths(root: Path) -> list[str]:
    return sorted(git_paths(root, "ls-files", "--others", "--exclude-standard"))


def selected_scope_hunks(sections: list[CrlSection]) -> set[tuple[str, str]]:
    return set().union(*(parse_staged_commit_scope(section).hunk_fingerprints for section in sections))


def layered_hunk_scope_issues(
    root: Path,
    base: str,
    head: str,
    candidate: str | None,
    sections: list[CrlSection],
    receipt: str,
    repository: str,
) -> list[str]:
    """Check an opt-in partition of an exact range without rewriting earlier CRL hunks."""
    try:
        layers = json.loads(receipt)
    except ValueError:
        return ["Hunk layers must be a valid JSON array."]
    if not isinstance(layers, list) or not 2 <= len(layers) <= len(sections):
        return ["Hunk layers must partition the selected CRLs into at least two ranges."]
    if not candidate:
        return ["Hunk layers require an exact candidate content commit."]
    remaining = {canonical_crl_identity(repository, s.identifier): s for s in sections}
    start = base
    try:
        final_generated = set(generated_paths(range_paths(root, base, head)))
        for index, layer in enumerate(layers, 1):
            label = f"Hunk layer {index}"
            if not isinstance(layer, dict) or set(layer) != {"end", "crls", "patch_sha256"}:
                return [f"{label} has invalid fields."]
            end, ids, patch = layer["end"], layer["crls"], layer["patch_sha256"]
            if not isinstance(end, str) or not re.fullmatch(r"[0-9a-f]{40}", end):
                return [f"{label} requires a full commit SHA."]
            if not isinstance(patch, str) or not re.fullmatch(r"[0-9a-f]{64}", patch):
                return [f"{label} requires a full patch SHA-256."]
            if (
                not isinstance(ids, list) or not ids
                or any(not isinstance(identity, str) or identity not in remaining for identity in ids)
                or len(set(ids)) != len(ids)
            ):
                return [f"{label} must use only previously unused selected CRL identities."]
            if end == start or not is_ancestor(root, start, end) or not is_ancestor(root, end, candidate):
                return [f"{label} is not on the ordered base-to-candidate ancestry."]
            chain = run_git(root, "rev-list", "--reverse", "--parents", f"{start}..{end}")
            assert isinstance(chain, str)
            previous = start
            content_commits = 0
            for line in chain.splitlines():
                parts = line.split()
                if len(parts) != 2 or parts[1] != previous:
                    return [f"{label} is not a linear commit range."]
                commit = parts[0]
                paths = range_paths(root, previous, commit)
                # Git publishes ancestors, not just the final tree. Check every commit.
                if sensitive_categories(root, previous, commit, paths):
                    return [f"{label} contains sensitive information in a commit."]
                if set(generated_paths(paths)) - final_generated:
                    return [f"{label} contains generated paths hidden from the final range."]
                if any(not is_ledger_metadata_path(path) for path in paths):
                    content_commits += 1
                elif paths != [LEDGER_RELATIVE_PATH.as_posix()]:
                    return [f"{label} contains an unsupported ledger receipt commit."]
                previous = commit
            if previous != end or content_commits != 1:
                return [f"{label} must have exactly one content commit plus optional ledger receipts."]
            layer_sections = [remaining.pop(identity) for identity in ids]
            changed = range_paths(root, start, end)
            selected = set().union(*(s.files for s in layer_sections))
            if set(changed) - selected:
                return [f"{label} contains paths outside its own selected CRLs."]
            if content_patch_sha256(root, start, end) != patch:
                return [f"{label} patch fingerprint differs from its exact range."]
            actual: set[tuple[str, str]] = set()
            for path in changed:
                if is_ledger_metadata_path(path):
                    continue
                fingerprints = diff_hunk_fingerprints(root, path, f"{start}...{end}")
                if not fingerprints:
                    return [f"{label} contains a path without a supported content fingerprint."]
                actual.update(fingerprints)
            if actual != selected_scope_hunks(layer_sections):
                return [f"{label} committed hunk fingerprints do not match its selected CRLs."]
            start = end
        if remaining or start != candidate:
            return ["Hunk layers do not cover all selected CRLs and end at the exact candidate."]
        if candidate != head:
            tail = run_git(root, "rev-list", "--parents", f"{candidate}..{head}")
            if tail.split() != [head, candidate] or range_paths(root, candidate, head) != [
                LEDGER_RELATIVE_PATH.as_posix()
            ]:
                return ["Only one ledger-only receipt commit may follow the final hunk layer."]
            if sensitive_categories(root, candidate, head, [LEDGER_RELATIVE_PATH.as_posix()]):
                return ["The final ledger receipt contains sensitive information."]
    except GitError:
        return ["Unable to verify exact Git evidence for the hunk layers."]
    return []


def selected_identity_issues(
    sections: list[CrlSection], expected_repository: str
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    missing: list[str] = []
    for section in sections:
        repository = declared_repository(section)
        identity = canonical_crl_identity(expected_repository, section.identifier)
        if repository is None:
            missing.append(f"CRL canonical identity is missing its Repository field: {identity}.")
        elif repository != expected_repository:
            errors.append(
                f"CRL canonical identity does not match this audit repository: {repository}/{section.identifier}."
            )
    return errors, missing


def selected_scope_issues(
    sections: list[CrlSection], expected_repository: str
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    missing: list[str] = []
    for section in sections:
        identity = canonical_crl_identity(expected_repository, section.identifier)
        scope = parse_staged_commit_scope(section)
        if scope.repository is None:
            missing.append(f"Staged Commit Scope repository is missing for {identity}.")
        elif scope.repository != expected_repository:
            errors.append(f"Staged Commit Scope repository does not match {identity}.")
        if scope.status != "prepared":
            missing.append(f"Staged Commit Scope is not prepared for {identity}.")
        if not scope.untracked_review:
            missing.append(f"Staged Commit Scope has no untracked-review evidence for {identity}.")
    return errors, missing


def subsection_line_ranges(
    text: str, identifiers: frozenset[str], heading: str
) -> list[tuple[int, int]]:
    """Return one-based, inclusive line ranges for a named subsection in selected CRLs."""
    lines = text.splitlines()
    ranges: list[tuple[int, int]] = []
    starts = [(index, match.group(1)) for index, line in enumerate(lines) if (match := CRL_HEADING.match(line))]
    for position, (start, identifier) in enumerate(starts):
        if identifier not in identifiers:
            continue
        end = starts[position + 1][0] if position + 1 < len(starts) else len(lines)
        subsection_start = next(
            (index for index in range(start + 1, end) if lines[index] == heading), None
        )
        if subsection_start is None:
            continue
        subsection_end = next(
            (
                index
                for index in range(subsection_start + 1, end)
                if lines[index].startswith("### ") or lines[index].startswith("## ")
            ),
            end,
        )
        ranges.append((subsection_start + 2, subsection_end))
    return ranges


def crl_line_ranges(text: str, identifiers: frozenset[str]) -> list[tuple[int, int]]:
    """Return one-based, inclusive full-section line ranges for selected CRLs."""
    lines = text.splitlines()
    starts = [(index, match.group(1)) for index, line in enumerate(lines) if (match := CRL_HEADING.match(line))]
    return [
        (start + 1, starts[position + 1][0] if position + 1 < len(starts) else len(lines))
        for position, (start, identifier) in enumerate(starts)
        if identifier in identifiers
    ]


def line_range_is_within(
    start: int, count: int, allowed_ranges: list[tuple[int, int]]
) -> bool:
    if count == 0:
        return True
    end = start + count - 1
    cursor = start
    for allowed_start, allowed_end in sorted(allowed_ranges):
        if allowed_end < cursor:
            continue
        if allowed_start > cursor:
            return False
        cursor = allowed_end + 1
        if cursor > end:
            return True
    return False


def staged_ledger_scope_issues(root: Path, selected_ids: frozenset[str]) -> list[str]:
    """Require every staged ledger hunk to remain inside one selected CRL section."""
    try:
        before = run_git(root, "show", f"HEAD:{LEDGER_RELATIVE_PATH.as_posix()}")
        staged = run_git(root, "show", f":{LEDGER_RELATIVE_PATH.as_posix()}")
        assert isinstance(before, str) and isinstance(staged, str)
        before_ranges = crl_line_ranges(before, selected_ids)
        staged_ranges = crl_line_ranges(staged, selected_ids)
        diff = run_git(root, "diff", "--cached", "--unified=0", "--", LEDGER_RELATIVE_PATH.as_posix())
        assert isinstance(diff, str)
    except GitError:
        return ["Unable to verify staged ledger CRL scope."]
    errors: list[str] = []
    if len(staged_ranges) != len(selected_ids):
        errors.append("Staged ledger is missing a selected CRL section.")
    for line in diff.splitlines():
        match = DIFF_HUNK_HEADER.match(line)
        if not match:
            continue
        old_count = int(match.group("old_count") or "1")
        new_count = int(match.group("new_count") or "1")
        if not line_range_is_within(int(match.group("old_start")), old_count, before_ranges):
            errors.append("Staged ledger changes a line outside selected CRL sections.")
        if not line_range_is_within(int(match.group("new_start")), new_count, staged_ranges):
            errors.append("Staged ledger adds a line outside selected CRL sections.")
    return errors


def receipt_only_issues(
    root: Path, selected_sections: list[CrlSection], selected_identities: frozenset[str]
) -> list[str]:
    """Allow a ledger-only stage only for a verified receipt in selected Release Attempts."""
    errors: list[str] = []
    selected_ids = frozenset(section.identifier for section in selected_sections)
    try:
        before = run_git(root, "show", f"HEAD:{LEDGER_RELATIVE_PATH.as_posix()}")
        staged = run_git(root, "show", f":{LEDGER_RELATIVE_PATH.as_posix()}")
        assert isinstance(before, str) and isinstance(staged, str)
        before_ranges = subsection_line_ranges(before, selected_ids, "### Release Attempts")
        staged_ranges = subsection_line_ranges(staged, selected_ids, "### Release Attempts")
        diff = run_git(
            root,
            "diff",
            "--cached",
            "--unified=0",
            "--",
            LEDGER_RELATIVE_PATH.as_posix(),
        )
        assert isinstance(diff, str)
    except (GitError, ValueError):
        return ["Unable to verify the staged ledger-only Release Attempt receipt."]
    if len(before_ranges) != len(selected_ids) or len(staged_ranges) != len(selected_ids):
        errors.append("Ledger-only receipt requires a Release Attempts subsection in every selected CRL.")
    for line in diff.splitlines():
        match = DIFF_HUNK_HEADER.match(line)
        if not match:
            continue
        old_count = int(match.group("old_count") or "1")
        new_count = int(match.group("new_count") or "1")
        if not line_range_is_within(int(match.group("old_start")), old_count, before_ranges):
            errors.append("Ledger-only receipt changes a line outside selected CRL Release Attempts.")
        if not line_range_is_within(int(match.group("new_start")), new_count, staged_ranges):
            errors.append("Ledger-only receipt adds a line outside selected CRL Release Attempts.")
    attempts = [attempt for section in selected_sections for attempt in parse_attempts(section)]
    exact_attempts = [attempt for attempt in attempts if attempt.selected_identities == selected_identities]
    if not exact_attempts:
        return errors + ["Ledger-only receipt has no Release Attempt bound to exactly the selected canonical CRL identities."]
    attempt = exact_attempts[-1]
    if historical_receipt_enabled(attempt):
        return errors + historical_receipt_precommit_issues(
            root, attempt, selected_sections, selected_identities
        )
    if leading_status(field_value(attempt, "Technical state"), ("committed", "pushed", "merged", "deployed")) is None:
        errors.append("Ledger-only receipt must record a committed-or-later technical state.")
    if leading_status(field_value(attempt, "Independent review"), ("go",)) != "go":
        errors.append("Ledger-only receipt requires independent-review GO evidence.")
    candidate_match = SHA.search(field_value(attempt, "Commit SHA"))
    base_match = SHA.search(field_value(attempt, "Base"))
    patch_match = SHA.search(field_value(attempt, "Candidate patch SHA-256"))
    if not candidate_match or not base_match or not patch_match:
        errors.append("Ledger-only receipt requires parseable base, candidate patch, and content commit evidence.")
        return errors
    try:
        base = resolve_ref(root, base_match.group(0))
        candidate = resolve_ref(root, candidate_match.group(0))
        head = resolve_ref(root, "HEAD")
    except GitError:
        return errors + ["Ledger-only receipt records a base or content commit that cannot be resolved."]
    if not is_ancestor(root, base, candidate) or not is_ancestor(root, candidate, head):
        errors.append("Ledger-only receipt content commit is not inside the current base...HEAD ancestry.")
    elif content_patch_sha256(root, base, candidate) != patch_match.group(0).lower():
        errors.append("Ledger-only receipt candidate patch fingerprint does not match its recorded content commit.")
    if not selected_scope_hunks(selected_sections):
        errors.append("Ledger-only receipt requires an existing selected content-hunk scope.")
    return errors


def content_patch_sha256(root: Path, base: str, head: str) -> str:
    output = run_git(
        root,
        "diff",
        "--binary",
        f"{base}...{head}",
        "--",
        ".",
        ":(exclude)docs/change-release-ledger.md",
        ":(exclude)docs/change-release-ledger.d/**",
        text=False,
    )
    assert isinstance(output, bytes)
    return hashlib.sha256(output).hexdigest()


def staged_content_patch_sha256(root: Path) -> str:
    output = run_git(
        root,
        "diff",
        "--cached",
        "--binary",
        "--",
        ".",
        ":(exclude)docs/change-release-ledger.md",
        ":(exclude)docs/change-release-ledger.d/**",
        text=False,
    )
    assert isinstance(output, bytes)
    return hashlib.sha256(output).hexdigest()


def indexed_content_patch_sha256(root: Path, base: str) -> str:
    output = run_git(
        root,
        "diff",
        "--cached",
        "--binary",
        base,
        "--",
        ".",
        ":(exclude)docs/change-release-ledger.md",
        ":(exclude)docs/change-release-ledger.d/**",
        text=False,
    )
    assert isinstance(output, bytes)
    return hashlib.sha256(output).hexdigest()


def historical_receipt_enabled(attempt: ReleaseAttempt) -> bool:
    return leading_status(field_value(attempt, "Historical receipt"), ("true", "false")) == "true"


def historical_source_issues(
    root: Path,
    attempt: ReleaseAttempt,
    selected_sections: list[CrlSection],
    selected_identities: frozenset[str],
    current_boundary: str,
) -> list[str]:
    """Verify that a ledger-only receipt points to a prior, scoped source Attempt."""
    errors: list[str] = []
    source_identifier = field_value(attempt, "Historical source attempt").strip().strip("`")
    if not source_identifier:
        return ["Historical receipt has no Historical source attempt."]
    if not re.fullmatch(r"RA-\d{8}-\d{3}", source_identifier):
        return ["Historical source attempt must name exactly one Release Attempt ID."]
    if source_identifier == attempt.identifier:
        return ["Historical receipt cannot use itself as its Historical source attempt."]
    source_candidates = [
        (section, candidate)
        for section in selected_sections
        for candidate in parse_attempts(section)
        if candidate.identifier == source_identifier
        and candidate.selected_identities == selected_identities
    ]
    if not source_candidates:
        return [
            "Historical source attempt is missing or does not bind exactly the selected canonical CRL identities."
        ]
    if len(source_candidates) != 1:
        return ["Historical source attempt is ambiguous across the selected CRL sections."]
    source_section, source_attempt = source_candidates[0]
    source_repositories = {identity.split("/", 1)[0] for identity in selected_identities}
    if len(source_repositories) != 1 or leading_status(
        field_value(source_attempt, "Repository"), ("root", "mobile")
    ) != next(iter(source_repositories)):
        errors.append("Historical source attempt Repository does not match its selected canonical CRL identity.")
    try:
        boundary_sections = ledger_sections_at_ref(root, current_boundary)
    except GitError:
        return errors + ["Unable to read the receipt base ledger for historical-source verification."]
    boundary_section = boundary_sections.get(source_section.identifier)
    boundary_attempts = [] if boundary_section is None else [
        candidate
        for candidate in parse_attempts(boundary_section)
        if candidate.identifier == source_identifier
        and candidate.selected_identities == selected_identities
    ]
    if len(boundary_attempts) != 1:
        errors.append("Historical source attempt must already exist exactly once in the receipt base ledger.")
    else:
        boundary_block = release_attempt_block(boundary_section, source_identifier)
        current_block = release_attempt_block(source_section, source_identifier)
        if boundary_block is None or current_block is None or boundary_block != current_block:
            errors.append("Historical source attempt must remain byte-for-byte unchanged from the receipt base ledger.")
    if historical_receipt_enabled(source_attempt):
        errors.append("Historical source attempt must be a normal source Attempt, not another historical receipt.")
    source_base_field = field_value(source_attempt, "Base")
    source_base_match = SHA.search(source_base_field)
    source_commit_match = SHA.search(field_value(source_attempt, "Commit SHA"))
    source_patch_match = SHA.search(field_value(source_attempt, "Candidate patch SHA-256"))
    if not source_base_match or "fetched at" not in source_base_field.lower():
        errors.append("Historical source attempt requires a parseable Base SHA with fetch-time evidence.")
    if not source_commit_match:
        errors.append("Historical source attempt requires a parseable content Commit SHA.")
    if not source_patch_match:
        errors.append("Historical source attempt requires a parseable Candidate patch SHA-256.")
    if errors:
        return errors
    assert source_base_match and source_commit_match and source_patch_match
    try:
        source_base = resolve_ref(root, source_base_match.group(0))
        source_commit = resolve_ref(root, source_commit_match.group(0))
    except GitError:
        return ["Historical source attempt records a base or content commit that cannot be resolved."]
    if not is_ancestor(root, source_base, source_commit):
        errors.append("Historical source content commit is not descended from its recorded source base.")
    if not is_ancestor(root, source_commit, current_boundary):
        errors.append("Historical source content commit is not an ancestor of the current receipt boundary.")
    if content_patch_sha256(root, source_base, source_commit) != source_patch_match.group(0).lower():
        errors.append("Historical source candidate patch fingerprint does not match its recorded source content commit.")
    source_technical = leading_status(
        field_value(source_attempt, "Technical state"),
        ("committed", "pushed", "merged", "deployed"),
    )
    if source_technical is None:
        errors.append("Historical source attempt is not recorded as committed or later.")
    if leading_status(field_value(source_attempt, "Independent review"), ("go",)) != "go":
        errors.append("Historical source attempt has no independent-review GO evidence.")
    try:
        source_paths = range_paths(root, source_base, source_commit)
        source_hunks: set[tuple[str, str]] = set()
        non_text_paths: list[str] = []
        for path in source_paths:
            if path == LEDGER_RELATIVE_PATH.as_posix():
                continue
            fingerprints = diff_hunk_fingerprints(root, path, f"{source_base}...{source_commit}")
            if not fingerprints:
                non_text_paths.append(path)
            source_hunks.update(fingerprints)
    except GitError:
        return errors + ["Unable to inspect the historical source Attempt range."]
    declared_hunks = selected_scope_hunks(selected_sections)
    if non_text_paths:
        errors.append("Historical source range contains a path without a supported content fingerprint.")
    if source_hunks != declared_hunks:
        errors.append("Historical source hunk fingerprints do not exactly match the selected CRL Staged Commit Scope.")
    if generated_paths(source_paths):
        errors.append("Historical source range contains generated files.")
    if sensitive_categories(root, source_base, source_commit, source_paths):
        errors.append("Historical source range has sensitive-file or credential-pattern risk.")
    return errors


def historical_receipt_precommit_issues(
    root: Path,
    attempt: ReleaseAttempt,
    selected_sections: list[CrlSection],
    selected_identities: frozenset[str],
) -> list[str]:
    """Allow the first ledger-only historical receipt commit before its SHA exists."""
    errors: list[str] = []
    action = leading_status(field_value(attempt, "Intended action"), ("commit", "push"))
    if action != "commit":
        errors.append("Initial historical receipt candidate must declare Intended action: commit.")
    authorization = leading_status(
        field_value(attempt, "User authorization"),
        ("selected-for-commit", "approved-for-push", "not-selected"),
    )
    if authorization not in {"selected-for-commit", "approved-for-push"}:
        errors.append("Initial historical receipt candidate has no selected-for-commit authorization.")
    base_field = field_value(attempt, "Base")
    try:
        current_head = resolve_ref(root, "HEAD")
    except GitError:
        return errors + ["Unable to resolve HEAD for the historical receipt candidate."]
    if current_head not in base_field.lower() or "fetched at" not in base_field.lower():
        errors.append("Historical receipt candidate Base must record the current HEAD SHA and fetch-time evidence.")
    commit_field = field_value(attempt, "Commit SHA")
    if SHA.search(commit_field):
        errors.append("Initial historical receipt candidate must record Commit SHA as not committed.")
    recorded_patch = SHA.search(field_value(attempt, "Candidate patch SHA-256"))
    if not recorded_patch or recorded_patch.group(0).lower() != staged_content_patch_sha256(root):
        errors.append("Historical receipt candidate patch fingerprint does not match the staged ledger-only content.")
    errors.extend(
        historical_source_issues(root, attempt, selected_sections, selected_identities, current_head)
    )
    return errors


def generated_paths(paths: list[str]) -> list[str]:
    generated: list[str] = []
    for path in paths:
        parts = Path(path).parts
        if {"dist", "build", ".next", "coverage"}.intersection(parts) or path.endswith(
            ".map"
        ):
            generated.append(path)
    return generated


def sensitive_categories(root: Path, base: str, head: str, paths: list[str]) -> list[str]:
    categories: set[str] = set()
    for path in paths:
        name = Path(path).name.lower()
        if name == ".env" or name.startswith(".env.") or name.endswith((".pem", ".key", ".p12")):
            categories.add("sensitive-file-path")
    output = run_git(root, "diff", "--unified=0", f"{base}...{head}")
    assert isinstance(output, str)
    added = "\n".join(
        line[1:] for line in output.splitlines() if line.startswith("+") and not line.startswith("+++")
    )
    patterns = {
        "private-key-material": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
        "aws-access-key": r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b",
        "github-token": r"\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}\b",
        "slack-token": r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b",
        "credential-assignment": r"(?im)^\s*(?:database_url|password|secret|api[_-]?key|token)\s*=\s*[^\s#]{8,}",
    }
    for category, pattern in patterns.items():
        if re.search(pattern, added):
            categories.add(category)
    return sorted(categories)


def safe_text(value: str, limit: int = 240) -> str:
    if not value:
        return "not recorded"
    if re.search(r"-----BEGIN|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:ghp|github_pat)_", value):
        return "[redacted potential sensitive evidence]"
    return " ".join(value.split())[:limit]


def check_item(name: str, result: str, evidence: str) -> dict[str, str]:
    return {"gate": name, "result": result, "evidence": safe_text(evidence)}


def build_pre_commit_report(
    root: Path, expected_repository: str, repository: str, crl_ids: list[str]
) -> dict[str, Any]:
    errors: list[str] = []
    missing: list[str] = []
    checks: list[dict[str, str]] = []
    selected_ids = frozenset(crl_ids)
    report: dict[str, Any] = {
        "repository": repository,
        "expected_repository": expected_repository,
        "crl_ids": sorted(selected_ids),
        "crl_identities": [
            canonical_crl_identity(repository, identifier) for identifier in sorted(selected_ids)
        ],
        "staged_files": [],
        "untracked_files": [],
        "unselected_staged_files": [],
        "unexpected_hunks": [],
        "missing_hunks": [],
        "checks": checks,
    }
    if repository != expected_repository:
        errors.append(f"Repository must be `{expected_repository}`, not `{repository}`.")
        checks.append(
            check_item(
                "repository boundary", "FAIL", "Pre-commit repository does not match this audit script."
            )
        )
    else:
        checks.append(check_item("repository boundary", "PASS", "Repository matches this audit script."))
    try:
        sections, registrations = repository_crl_sections(
            root, expected_repository
        )
    except ValueError as error:
        errors.append(str(error))
        checks.append(check_item("ledger structure", "FAIL", str(error)))
        return finalize_report(report, errors, missing)
    unavailable = sorted(selected_ids - sections.keys())
    if unavailable:
        errors.append(f"Selected CRL IDs are missing from this ledger: {', '.join(unavailable)}.")
        checks.append(check_item("selected CRLs", "FAIL", "A requested CRL is not in this repository ledger."))
        return finalize_report(report, errors, missing)
    selected_sections = [sections[identifier] for identifier in selected_ids]
    incremental_selected = sorted(selected_ids & registrations.keys())
    if incremental_selected and len(selected_ids) != 1:
        errors.append(
            "An incremental registration must be audited as one exact CRL, without combining other units."
        )
        checks.append(
            check_item(
                "incremental registration boundary",
                "FAIL",
                "Incremental registration cannot be combined with another selected CRL.",
            )
        )
        return finalize_report(report, errors, missing)
    identity_errors, identity_missing = selected_identity_issues(selected_sections, expected_repository)
    errors.extend(identity_errors)
    missing.extend(identity_missing)
    checks.append(
        check_item(
            "canonical CRL identity",
            "FAIL" if identity_errors else "NOT VERIFIED" if identity_missing else "PASS",
            "; ".join(identity_errors + identity_missing) or ", ".join(report["crl_identities"]),
        )
    )
    scope_errors, scope_missing = selected_scope_issues(selected_sections, expected_repository)
    errors.extend(scope_errors)
    missing.extend(scope_missing)
    checks.append(
        check_item(
            "staged commit scope",
            "FAIL" if scope_errors else "NOT VERIFIED" if scope_missing else "PASS",
            "; ".join(scope_errors + scope_missing) or "Selected CRL scopes are prepared.",
        )
    )
    try:
        staged = staged_paths(root)
        untracked = untracked_paths(root)
        report["staged_files"] = staged
        report["untracked_files"] = untracked
        if not staged:
            missing.append("No staged candidate files are present.")
            checks.append(check_item("staged candidate", "NOT VERIFIED", "No staged files."))
        else:
            checks.append(check_item("staged candidate", "PASS", f"{len(staged)} staged file(s)."))
        selected_files = set().union(*(section.files for section in selected_sections))
        candidate_paths = list(staged)
        incremental_base: str | None = None
        incremental_attempt: ReleaseAttempt | None = None
        if incremental_selected:
            attempts = parse_attempts(selected_sections[0])
            incremental_attempt = attempts[-1] if attempts else None
            base_match = (
                None
                if incremental_attempt is None
                else SHA.search(field_value(incremental_attempt, "Base"))
            )
            if base_match is None:
                errors.append("Incremental registration has no parseable Base SHA.")
            else:
                incremental_base = resolve_ref(root, base_match.group(0))
                candidate_paths = sorted(
                    git_paths(
                        root,
                        "diff",
                        "--cached",
                        "--name-only",
                        incremental_base,
                    )
                    | git_paths(
                        root,
                        "diff",
                        "--cached",
                        "--name-only",
                        "--no-renames",
                        incremental_base,
                    )
                )
        unselected = sorted(set(candidate_paths) - selected_files)
        report["unselected_staged_files"] = unselected
        if unselected:
            errors.append("Staged candidate contains files outside the selected CRL file lists.")
            checks.append(check_item("staged path coverage", "FAIL", f"{len(unselected)} unselected staged file(s)."))
        else:
            checks.append(check_item("staged path coverage", "PASS", "Every staged path is selected."))
        if untracked:
            errors.append(
                "Untracked files are present; prepare the candidate in a clean worktree instead of the Legacy frozen workspace."
            )
            checks.append(check_item("untracked files", "FAIL", f"{len(untracked)} untracked file(s)."))
        else:
            checks.append(check_item("untracked files", "PASS", "No untracked files."))
        if LEDGER_RELATIVE_PATH.as_posix() in staged:
            ledger_scope_errors = staged_ledger_scope_issues(root, selected_ids)
            if ledger_scope_errors:
                errors.extend(ledger_scope_errors)
                checks.append(check_item("staged ledger CRL scope", "FAIL", "; ".join(ledger_scope_errors)))
            else:
                checks.append(check_item("staged ledger CRL scope", "PASS", "Every staged ledger hunk remains inside a selected CRL."))
        receipt_only = staged == [LEDGER_RELATIVE_PATH.as_posix()]
        actual_hunks: set[tuple[str, str]] = set()
        non_text_hunk_paths: list[str] = []
        for path in candidate_paths:
            if is_ledger_metadata_path(path):
                continue
            range_args = (
                ("--cached", incremental_base)
                if incremental_base is not None
                else ("--cached",)
            )
            fingerprints = diff_hunk_fingerprints(root, path, *range_args)
            if not fingerprints:
                non_text_hunk_paths.append(path)
            actual_hunks.update(fingerprints)
        if receipt_only:
            receipt_errors = receipt_only_issues(
                root,
                selected_sections,
                frozenset(report["crl_identities"]),
            )
            if receipt_errors:
                errors.extend(receipt_errors)
                checks.append(
                    check_item(
                        "ledger-only receipt",
                        "FAIL",
                        "; ".join(receipt_errors),
                    )
                )
            else:
                checks.append(
                    check_item(
                        "ledger-only receipt",
                        "PASS",
                        "Only selected Release Attempt receipt lines changed with verified content-commit evidence.",
                    )
                )
        elif non_text_hunk_paths:
            errors.append("Staged candidate contains a path without a supported content fingerprint.")
            checks.append(check_item("staged hunk fingerprints", "FAIL", ", ".join(non_text_hunk_paths)))
        else:
            declared_hunks = selected_scope_hunks(selected_sections)
            unexpected_hunks = sorted(actual_hunks - declared_hunks)
            missing_hunks = sorted(declared_hunks - actual_hunks)
            report["unexpected_hunks"] = [f"{path}#{fingerprint}" for path, fingerprint in unexpected_hunks]
            report["missing_hunks"] = [f"{path}#{fingerprint}" for path, fingerprint in missing_hunks]
            if unexpected_hunks or missing_hunks:
                errors.append("Staged hunk fingerprints do not exactly match the selected CRL Staged Commit Scope.")
                checks.append(
                    check_item(
                        "staged hunk fingerprints",
                        "FAIL",
                        f"unexpected={len(unexpected_hunks)}, missing={len(missing_hunks)}",
                    )
                )
            else:
                checks.append(
                    check_item(
                        "staged hunk fingerprints",
                        "PASS",
                        f"{len(actual_hunks)} non-ledger hunk(s) match scope.",
                    )
                )
        if incremental_selected and incremental_attempt is not None and incremental_base is not None:
            actual_patch = indexed_content_patch_sha256(root, incremental_base)
            recorded_patch = SHA.search(
                field_value(incremental_attempt, "Candidate patch SHA-256")
            )
            if recorded_patch is None or recorded_patch.group(0).lower() != actual_patch:
                errors.append(
                    "Incremental registration candidate patch fingerprint does not match the exact indexed candidate."
                )
                checks.append(
                    check_item(
                        "incremental candidate fingerprint",
                        "FAIL",
                        "Recorded and computed hashes differ.",
                    )
                )
            else:
                checks.append(
                    check_item(
                        "incremental candidate fingerprint", "PASS", actual_patch
                    )
                )
    except GitError:
        errors.append("Unable to inspect staged or untracked Git state.")
        checks.append(check_item("local Git state", "FAIL", "Git inspection failed."))
    return finalize_report(report, errors, missing)


def build_release_report(
    root: Path,
    expected_repository: str,
    repository: str,
    base_reference: str,
    head_reference: str,
    crl_ids: list[str],
) -> dict[str, Any]:
    errors: list[str] = []
    missing: list[str] = []
    checks: list[dict[str, str]] = []
    report: dict[str, Any] = {
        "repository": repository,
        "expected_repository": expected_repository,
        "crl_ids": sorted(set(crl_ids)),
        "crl_identities": [],
        "base": {"input": base_reference, "sha": None, "origin_dev_sha": None},
        "head": {"input": head_reference, "sha": None},
        "git_worktree_state": "not inspected",
        "candidate_content_commit_sha": None,
        "release_attempt": None,
        "branch": None,
        "dependencies": "not recorded",
        "dependency_references": [],
        "changed_files": [],
        "selected_files": [],
        "unselected_changed_files": [],
        "shared_files": [],
        "unexpected_hunks": [],
        "missing_hunks": [],
        "generated_files": [],
        "sensitive_information": [],
        "validation": {},
        "review": {},
        "authorization": "not recorded",
        "checks": checks,
    }
    selected_ids = frozenset(crl_ids)
    selected_identities = frozenset(
        canonical_crl_identity(repository, identifier) for identifier in selected_ids
    )
    report["crl_identities"] = sorted(selected_identities)
    if repository != expected_repository:
        errors.append(f"Repository must be `{expected_repository}`, not `{repository}`.")
        checks.append(check_item("repository boundary", "FAIL", "Report repository does not match this audit script."))
    else:
        checks.append(check_item("repository boundary", "PASS", "Repository matches this audit script."))
    try:
        base = resolve_ref(root, base_reference)
        head = resolve_ref(root, head_reference)
        report["base"]["sha"] = base
        report["head"]["sha"] = head
        checks.append(check_item("git references", "PASS", "Base and head resolve to commits."))
    except GitError:
        errors.append("Base or head is not a valid commit reference.")
        checks.append(check_item("git references", "FAIL", "Base or head could not be resolved."))
        return finalize_report(report, errors, missing)
    if not is_ancestor(root, base, head):
        errors.append("Base is not an ancestor of head.")
        checks.append(check_item("exact range", "FAIL", "The supplied range is not base...head."))
    else:
        checks.append(check_item("exact range", "PASS", "Base is an ancestor of head."))
    try:
        status_output = run_git(root, "status", "--porcelain=v1", "-uall")
        assert isinstance(status_output, str)
        if status_output.strip():
            report["git_worktree_state"] = "dirty"
            errors.append(
                "PR range audit requires a clean checked-out Git worktree; historical Legacy worktrees are outside this audit."
            )
            checks.append(
                check_item(
                    "checked-out Git state",
                    "FAIL",
                    "Working tree has local staged, unstaged, or untracked paths.",
                )
            )
        else:
            report["git_worktree_state"] = "clean"
            checks.append(check_item("checked-out Git state", "PASS", "Working tree is clean."))
        checkout_head = resolve_ref(root, "HEAD")
        if checkout_head != head:
            errors.append("Checked-out HEAD does not match the supplied audit head.")
            checks.append(
                check_item(
                    "checked-out audit head",
                    "FAIL",
                    "Release metadata must be loaded from the exact audited head.",
                )
            )
        else:
            checks.append(
                check_item("checked-out audit head", "PASS", checkout_head)
            )
    except GitError:
        errors.append("Unable to inspect the checked-out Git worktree state.")
        checks.append(check_item("checked-out Git state", "FAIL", "Git status inspection failed."))
    try:
        origin_dev = resolve_ref(root, "origin/Dev")
        report["base"]["origin_dev_sha"] = origin_dev
        if origin_dev != base:
            errors.append("Locally fetched origin/Dev does not match the supplied base SHA.")
            checks.append(check_item("base freshness", "FAIL", "origin/Dev differs from the requested base."))
        else:
            checks.append(check_item("base freshness", "PASS", "Locally fetched origin/Dev matches base."))
    except GitError:
        missing.append("Locally fetched origin/Dev is unavailable, so base freshness is not verified.")
        checks.append(check_item("base freshness", "NOT VERIFIED", "origin/Dev is unavailable locally; report never fetches."))
    try:
        sections, registrations = repository_crl_sections(
            root, expected_repository
        )
    except ValueError as error:
        errors.append(str(error))
        checks.append(check_item("ledger structure", "FAIL", str(error)))
        return finalize_report(report, errors, missing)
    structure_errors = published_crl_update_errors(sections)
    if structure_errors:
        errors.extend(structure_errors)
        checks.append(check_item("ledger structure", "FAIL", "; ".join(structure_errors)))
        return finalize_report(report, errors, missing)
    try:
        lineage_errors = remote_lineage_errors(root, sections)
        lineage_errors.extend(
            incremental_remote_lineage_errors(
                root, registrations, expected_repository
            )
        )
    except GitError:
        missing.append("Locally fetched origin/Dev ledger is unavailable, so immutable CRL lineage is not verified.")
        checks.append(check_item("remote ledger lineage", "NOT VERIFIED", "origin/Dev ledger is unavailable locally; report never fetches."))
    except ValueError as error:
        errors.append(str(error))
        checks.append(check_item("remote ledger lineage", "FAIL", str(error)))
        return finalize_report(report, errors, missing)
    else:
        if lineage_errors:
            errors.extend(lineage_errors)
            checks.append(check_item("remote ledger lineage", "FAIL", "; ".join(lineage_errors)))
            return finalize_report(report, errors, missing)
        checks.append(check_item("remote ledger lineage", "PASS", "Current CRL identities preserve the fetched origin/Dev ledger."))
    unavailable = sorted(selected_ids - sections.keys())
    if unavailable:
        errors.append(f"Selected CRL IDs are missing from this ledger: {', '.join(unavailable)}.")
        checks.append(check_item("selected CRLs", "FAIL", "A requested CRL is not in this repository ledger."))
        return finalize_report(report, errors, missing)
    selected_sections = [sections[identifier] for identifier in selected_ids]
    incremental_selected = sorted(selected_ids & registrations.keys())
    if incremental_selected and len(selected_ids) != 1:
        errors.append(
            "An incremental registration must be audited as one exact CRL, without combining other units."
        )
        checks.append(
            check_item(
                "incremental registration boundary",
                "FAIL",
                "Incremental registration cannot be combined with another selected CRL.",
            )
        )
        return finalize_report(report, errors, missing)
    identity_errors, identity_missing = selected_identity_issues(
        selected_sections, expected_repository
    )
    errors.extend(identity_errors)
    missing.extend(identity_missing)
    checks.append(
        check_item(
            "canonical CRL identity",
            "FAIL" if identity_errors else "NOT VERIFIED" if identity_missing else "PASS",
            "; ".join(identity_errors + identity_missing) or ", ".join(report["crl_identities"]),
        )
    )
    selected_files = set().union(*(section.files for section in selected_sections))
    report["selected_files"] = sorted(selected_files)
    attempts = [attempt for section in selected_sections for attempt in parse_attempts(section)]
    exact_attempts = [
        attempt for attempt in attempts if attempt.selected_identities == selected_identities
    ]
    if not exact_attempts:
        missing.append("No Release Attempt binds exactly the selected canonical CRL identities.")
        checks.append(
            check_item("release attempt", "NOT VERIFIED", "No exact canonical-identity attempt record exists.")
        )
        return finalize_report(report, errors, missing)
    attempt = exact_attempts[-1]
    report["release_attempt"] = attempt.identifier
    historical_receipt = historical_receipt_enabled(attempt)
    report["historical_receipt"] = historical_receipt
    checks.append(check_item("release attempt", "PASS", f"Using {attempt.identifier}."))
    attempt_repository = leading_status(field_value(attempt, "Repository"), ("root", "mobile"))
    if attempt_repository != expected_repository:
        errors.append("Release Attempt repository does not match this audit script.")
        checks.append(check_item("attempt repository", "FAIL", field_value(attempt, "Repository")))
    else:
        checks.append(check_item("attempt repository", "PASS", attempt_repository))
    base_field = field_value(attempt, "Base")
    if base.lower() not in base_field.lower():
        errors.append("Release Attempt Base field does not contain the resolved base SHA.")
        checks.append(check_item("attempt base", "FAIL", base_field))
    elif "fetched at" not in base_field.lower():
        missing.append("Release Attempt Base field has no fetch-time evidence.")
        checks.append(check_item("attempt base", "NOT VERIFIED", base_field))
    else:
        checks.append(check_item("attempt base", "PASS", base_field))
    branch = field_value(attempt, "Branch")
    report["branch"] = safe_text(branch)
    if not branch or "not created" in branch.lower():
        missing.append("Release Attempt branch is not recorded.")
        checks.append(check_item("branch", "NOT VERIFIED", branch))
    else:
        checks.append(check_item("branch", "PASS", branch))
    report["dependencies"] = safe_text(field_value(attempt, "Dependencies"))
    dependency_references, dependency_errors, dependency_missing, dependency_checks = dependency_issues(
        root,
        attempt,
        expected_repository,
        head,
        sections,
    )
    report["dependency_references"] = [
        dependency_reference_text(reference) for reference in dependency_references
    ]
    errors.extend(dependency_errors)
    missing.extend(dependency_missing)
    checks.extend(dependency_checks)
    report["validation"] = {
        "required_validation": safe_text(field_value(attempt, "Required validation")),
        "ledger_validation_entries": [safe_text(line) for line in selected_sections[0].validation_lines if line.strip()],
    }
    validation = leading_status(field_value(attempt, "Required validation"), ("pass", "fail", "not verified"))
    if validation == "pass":
        checks.append(check_item("required validation", "PASS", field_value(attempt, "Required validation")))
    elif validation == "fail":
        errors.append("Release Attempt records failed required validation.")
        checks.append(check_item("required validation", "FAIL", field_value(attempt, "Required validation")))
    else:
        missing.append("Release Attempt has no PASS required-validation evidence.")
        checks.append(check_item("required validation", "NOT VERIFIED", field_value(attempt, "Required validation")))
    review = field_value(attempt, "Independent review")
    review_status = leading_status(review, ("go", "no-go", "needs owner", "not run"))
    report["review"] = {"status": review_status or "not recorded", "evidence": safe_text(review)}
    if review_status == "go":
        checks.append(check_item("independent review", "PASS", review))
    elif review_status in {"no-go", "needs owner"}:
        errors.append("Independent review did not approve this attempt.")
        checks.append(check_item("independent review", "FAIL", review))
    else:
        missing.append("Independent review GO evidence is missing.")
        checks.append(check_item("independent review", "NOT VERIFIED", review))
    authorization = leading_status(
        field_value(attempt, "User authorization"),
        ("approved-for-push", "selected-for-commit", "not-selected"),
    )
    report["authorization"] = authorization or "not recorded"
    action = leading_status(field_value(attempt, "Intended action"), ("push", "commit"))
    if action == "push":
        checks.append(check_item("intended action", "PASS", "Attempt is evaluating push."))
        if authorization == "approved-for-push":
            checks.append(check_item("push authorization", "PASS", field_value(attempt, "User authorization")))
        else:
            missing.append("Explicit approved-for-push authorization is missing.")
            checks.append(check_item("push authorization", "NOT VERIFIED", field_value(attempt, "User authorization")))
    elif action == "commit":
        checks.append(check_item("intended action", "PASS", "Attempt is evaluating commit."))
        if authorization in {"selected-for-commit", "approved-for-push"}:
            checks.append(check_item("commit authorization", "PASS", field_value(attempt, "User authorization")))
        else:
            missing.append("Selected-for-commit authorization is missing.")
            checks.append(check_item("commit authorization", "NOT VERIFIED", field_value(attempt, "User authorization")))
    else:
        missing.append("Release Attempt has no supported intended action.")
        checks.append(check_item("intended action", "NOT VERIFIED", field_value(attempt, "Intended action")))
    technical = leading_status(
        field_value(attempt, "Technical state"),
        ("committed", "pushed", "merged", "deployed", "verified", "candidate"),
    )
    if technical in {"committed", "pushed", "merged", "deployed"}:
        checks.append(check_item("technical state", "PASS", technical))
    else:
        missing.append("Release Attempt is not recorded as committed or later.")
        checks.append(check_item("technical state", "NOT VERIFIED", field_value(attempt, "Technical state")))
    action_conclusion = leading_status(
        field_value(attempt, "Action conclusion"),
        ("go", "blocked", "not verified"),
    )
    blockers_value = field_value(attempt, "Action conclusion").lower()
    if action_conclusion == "go" and "blockers: none" in blockers_value:
        checks.append(
            check_item(
                "recorded action conclusion",
                "PASS",
                field_value(attempt, "Action conclusion"),
            )
        )
    elif action_conclusion == "blocked":
        errors.append("Release Attempt records a BLOCKED action conclusion.")
        checks.append(
            check_item(
                "recorded action conclusion",
                "FAIL",
                field_value(attempt, "Action conclusion"),
            )
        )
    else:
        missing.append("Release Attempt does not record GO with blockers: none.")
        checks.append(
            check_item(
                "recorded action conclusion",
                "NOT VERIFIED",
                field_value(attempt, "Action conclusion"),
            )
        )
    commit_field = field_value(attempt, "Commit SHA")
    commit_match = SHA.search(commit_field)
    if not commit_match:
        missing.append("Candidate content commit SHA is missing.")
        checks.append(check_item("candidate content commit", "NOT VERIFIED", commit_field))
    else:
        try:
            candidate_commit = resolve_ref(root, commit_match.group(0))
            report["candidate_content_commit_sha"] = candidate_commit
            if not is_ancestor(root, base, candidate_commit) or not is_ancestor(root, candidate_commit, head):
                errors.append("Candidate content commit is not inside the exact base...head range.")
                checks.append(check_item("candidate content commit", "FAIL", "Recorded commit is outside the report range."))
            else:
                checks.append(check_item("candidate content commit", "PASS", candidate_commit))
                recorded_candidate_patch = SHA.search(
                    field_value(attempt, "Candidate patch SHA-256")
                )
                actual_candidate_patch = content_patch_sha256(
                    root, base, candidate_commit
                )
                if (
                    recorded_candidate_patch is None
                    or recorded_candidate_patch.group(0).lower()
                    != actual_candidate_patch
                ):
                    errors.append(
                        "Candidate content commit fingerprint does not match the recorded candidate patch."
                    )
                    checks.append(
                        check_item(
                            "candidate content commit fingerprint",
                            "FAIL",
                            "Recorded and content-commit hashes differ.",
                        )
                    )
                else:
                    checks.append(
                        check_item(
                            "candidate content commit fingerprint",
                            "PASS",
                            actual_candidate_patch,
                        )
                    )
        except GitError:
            errors.append("Recorded candidate content commit SHA cannot be resolved.")
            checks.append(check_item("candidate content commit", "FAIL", "Recorded commit cannot be resolved."))
    try:
        changed = range_paths(root, base, head)
        report["changed_files"] = changed
        if incremental_selected:
            registration_path = registrations[incremental_selected[0]].source_path
            if registration_path not in changed:
                errors.append(
                    "Selected incremental registration is not part of the exact audited range."
                )
                checks.append(
                    check_item(
                        "incremental registration range",
                        "FAIL",
                        registration_path,
                    )
                )
            else:
                checks.append(
                    check_item(
                        "incremental registration range", "PASS", registration_path
                    )
                )
        unselected = sorted(set(changed) - selected_files)
        report["unselected_changed_files"] = unselected
        if unselected:
            errors.append("Exact range contains files outside the selected CRL file lists.")
            checks.append(check_item("selected range coverage", "FAIL", f"{len(unselected)} unselected changed file(s)."))
        else:
            checks.append(check_item("selected range coverage", "PASS", f"{len(changed)} changed file(s) are selected."))
        if historical_receipt:
            if changed != [LEDGER_RELATIVE_PATH.as_posix()]:
                errors.append("Historical receipt exact range must change only docs/change-release-ledger.md.")
                checks.append(check_item("historical receipt boundary", "FAIL", ", ".join(changed) or "no changed files"))
            else:
                checks.append(check_item("historical receipt boundary", "PASS", "Exact range is ledger-only."))
            historical_errors = historical_source_issues(
                root, attempt, selected_sections, selected_identities, base
            )
            if historical_errors:
                errors.extend(historical_errors)
                checks.append(check_item("historical source proof", "FAIL", "; ".join(historical_errors)))
            else:
                checks.append(check_item("historical source proof", "PASS", field_value(attempt, "Historical source attempt")))
        scope_errors, scope_missing = selected_scope_issues(
            selected_sections, expected_repository
        )
        errors.extend(scope_errors)
        missing.extend(scope_missing)
        checks.append(
            check_item(
                "committed hunk scope",
                "FAIL" if scope_errors else "NOT VERIFIED" if scope_missing else "PASS",
                "; ".join(scope_errors + scope_missing) or "Selected CRL scopes are prepared.",
            )
        )
        actual_hunks: set[tuple[str, str]] = set()
        non_text_hunk_paths: list[str] = []
        for path in changed:
            if is_ledger_metadata_path(path):
                continue
            fingerprints = diff_hunk_fingerprints(root, path, f"{base}...{head}")
            if not fingerprints:
                non_text_hunk_paths.append(path)
            actual_hunks.update(fingerprints)
        if historical_receipt:
            report["unexpected_hunks"] = []
            report["missing_hunks"] = []
            checks.append(check_item("committed hunk fingerprints", "PASS", "Historical source hunk scope was verified separately."))
        elif non_text_hunk_paths:
            errors.append("Exact range contains a path without a supported content fingerprint.")
            checks.append(check_item("committed hunk fingerprints", "FAIL", ", ".join(non_text_hunk_paths)))
        elif "hunk_layers" in attempt.fields:
            layer_errors = layered_hunk_scope_issues(
                root, base, head, report["candidate_content_commit_sha"], selected_sections,
                field_value(attempt, "Hunk layers"), expected_repository,
            )
            errors.extend(layer_errors)
            checks.append(check_item(
                "committed hunk fingerprints", "FAIL" if layer_errors else "PASS",
                "; ".join(layer_errors)
                or f"All ordered layers match their selected CRLs; final range has {len(actual_hunks)} textual hunks.",
            ))
        else:
            declared_hunks = selected_scope_hunks(selected_sections)
            unexpected_hunks = sorted(actual_hunks - declared_hunks)
            missing_hunks = sorted(declared_hunks - actual_hunks)
            report["unexpected_hunks"] = [f"{path}#{fingerprint}" for path, fingerprint in unexpected_hunks]
            report["missing_hunks"] = [f"{path}#{fingerprint}" for path, fingerprint in missing_hunks]
            if unexpected_hunks or missing_hunks:
                errors.append("Committed hunk fingerprints do not exactly match the selected CRL Staged Commit Scope.")
                checks.append(
                    check_item(
                        "committed hunk fingerprints",
                        "FAIL",
                        f"unexpected={len(unexpected_hunks)}, missing={len(missing_hunks)}",
                    )
                )
            else:
                checks.append(
                    check_item(
                        "committed hunk fingerprints",
                        "PASS",
                        f"{len(actual_hunks)} non-ledger hunk(s) match scope.",
                    )
                )
        shared = sorted(
            selected_files.intersection(
                set().union(
                    *(section.files for identifier, section in sections.items() if identifier not in selected_ids)
                )
            )
        )
        report["shared_files"] = shared
        shared_review = leading_status(field_value(attempt, "Shared-hunk review"), ("pass", "not applicable", "not verified"))
        if shared and shared_review != "pass":
            missing.append("Selected files are shared with unselected CRLs without PASS shared-hunk evidence.")
            checks.append(check_item("shared-file hunks", "NOT VERIFIED", f"{len(shared)} shared file(s)."))
        else:
            evidence = "No shared files." if not shared else field_value(attempt, "Shared-hunk review")
            checks.append(check_item("shared-file hunks", "PASS", evidence))
        generated = generated_paths(changed)
        report["generated_files"] = generated
        generated_review = leading_status(field_value(attempt, "Generated-file review"), ("pass", "not applicable", "not verified"))
        if generated and generated_review != "pass":
            missing.append("Generated files require PASS generated-file review evidence.")
            checks.append(check_item("generated files", "NOT VERIFIED", f"{len(generated)} generated file(s)."))
        else:
            evidence = "No generated files." if not generated else field_value(attempt, "Generated-file review")
            checks.append(check_item("generated files", "PASS", evidence))
        actual_patch = content_patch_sha256(root, base, head)
        recorded_patch = SHA.search(field_value(attempt, "Candidate patch SHA-256"))
        report["candidate_patch_sha256"] = {
            "recorded": recorded_patch.group(0).lower() if recorded_patch else None,
            "actual": actual_patch,
            "ledger_excluded": (
                f"{LEDGER_RELATIVE_PATH}; {INCREMENTAL_LEDGER_RELATIVE_DIR}/**"
            ),
        }
        if not recorded_patch:
            missing.append("Candidate patch SHA-256 is missing.")
            checks.append(check_item("candidate patch fingerprint", "NOT VERIFIED", "No recorded SHA-256."))
        elif recorded_patch.group(0).lower() != actual_patch:
            errors.append("Candidate patch SHA-256 does not match the exact range content excluding ledger metadata.")
            checks.append(check_item("candidate patch fingerprint", "FAIL", "Recorded and computed hashes differ."))
        else:
            checks.append(check_item("candidate patch fingerprint", "PASS", actual_patch))
        sensitive = sensitive_categories(root, base, head, changed)
        report["sensitive_information"] = sensitive
        if sensitive:
            errors.append("Sensitive-file or credential-pattern risk is present in the exact range.")
            checks.append(check_item("sensitive information", "FAIL", ", ".join(sensitive)))
        else:
            checks.append(check_item("sensitive information", "PASS", "No configured sensitive categories detected."))
    except GitError:
        errors.append("Unable to inspect the exact Git range.")
        checks.append(check_item("exact range inspection", "FAIL", "Git diff inspection failed."))
    return finalize_report(report, errors, missing)


def finalize_report(report: dict[str, Any], errors: list[str], missing: list[str]) -> dict[str, Any]:
    conclusion = "BLOCKED" if errors else "NOT VERIFIED" if missing else "GO"
    report["conclusion"] = conclusion
    report["blockers"] = errors
    report["missing_evidence"] = missing
    return report


def markdown_report(report: dict[str, Any]) -> str:
    def cell(value: Any) -> str:
        return str(value).replace("|", "\\|").replace("\n", " ")

    lines = [
        "# Release Attempt Report",
        "",
        f"- Repository: `{report['repository']}`",
        f"- Release Attempt: `{report['release_attempt'] or 'not recorded'}`",
        f"- CRLs: {', '.join(report['crl_ids']) or 'none'}",
        f"- Base: `{report['base']['sha'] or report['base']['input']}`",
        f"- Head: `{report['head']['sha'] or report['head']['input']}`",
        f"- Checked-out Git state: `{report['git_worktree_state']}`",
        f"- Candidate content commit: `{report['candidate_content_commit_sha'] or 'not recorded'}`",
        f"- Branch: `{report['branch'] or 'not recorded'}`",
        f"- Dependencies: {report['dependencies']}",
        f"- Authorization: `{report['authorization']}`",
        f"- Conclusion: **{report['conclusion']}**",
        "",
        "## Gate checks",
        "",
        "| Gate | Result | Evidence |",
        "| --- | --- | --- |",
    ]
    lines.extend(f"| {cell(item['gate'])} | {cell(item['result'])} | {cell(item['evidence'])} |" for item in report["checks"])
    lines.extend(["", "## Exact range", ""])
    lines.append("Changed files: " + (", ".join(f"`{path}`" for path in report["changed_files"]) or "none"))
    lines.append("Shared files: " + (", ".join(f"`{path}`" for path in report["shared_files"]) or "none"))
    lines.append("Unselected changed files: " + (", ".join(f"`{path}`" for path in report["unselected_changed_files"]) or "none"))
    lines.append("Generated files: " + (", ".join(f"`{path}`" for path in report["generated_files"]) or "none"))
    lines.append("Sensitive-information categories: " + (", ".join(report["sensitive_information"]) or "none"))
    lines.extend(["", "## Evidence gaps / blockers", ""])
    for item in report["blockers"] + report["missing_evidence"]:
        lines.append(f"- {item}")
    if not report["blockers"] and not report["missing_evidence"]:
        lines.append("- None.")
    return "\n".join(lines)


def markdown_pre_commit_report(report: dict[str, Any]) -> str:
    def file_list(paths: list[str]) -> str:
        return ", ".join(f"`{path}`" for path in paths) or "none"

    lines = [
        "# Pre-commit Ledger Gate",
        "",
        f"- Repository: `{report['repository']}`",
        f"- CRL identities: {', '.join(report['crl_identities']) or 'none'}",
        f"- Conclusion: **{report['conclusion']}**",
        "",
        "## Gate checks",
        "",
        "| Gate | Result | Evidence |",
        "| --- | --- | --- |",
    ]
    lines.extend(
        f"| {item['gate']} | {item['result']} | {item['evidence']} |"
        for item in report["checks"]
    )
    lines.extend(["", "## Local candidate", ""])
    lines.append("Staged files: " + file_list(report["staged_files"]))
    lines.append("Untracked files: " + file_list(report["untracked_files"]))
    lines.append("Unselected staged files: " + file_list(report["unselected_staged_files"]))
    lines.append("Unexpected hunks: " + file_list(report["unexpected_hunks"]))
    lines.append("Missing hunks: " + file_list(report["missing_hunks"]))
    lines.extend(["", "## Evidence gaps / blockers", ""])
    for item in report["blockers"] + report["missing_evidence"]:
        lines.append(f"- {item}")
    if not report["blockers"] and not report["missing_evidence"]:
        lines.append("- None.")
    return "\n".join(lines)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--pre-commit",
        action="store_true",
        help="Audit the local staged candidate, untracked paths, CRL identity, and hunk scope without changing Git or the ledger.",
    )
    parser.add_argument("--release-report", action="store_true", help="Audit one exact Release Attempt without changing Git or the ledger.")
    parser.add_argument("--repo", choices=("root", "mobile"), help="Repository boundary for --pre-commit or --release-report.")
    parser.add_argument("--base", help="Exact base commit or ref for --release-report.")
    parser.add_argument("--head", help="Exact head commit or ref for --release-report.")
    parser.add_argument("--crl", action="append", default=[], help="Selected CRL ID; repeat for each selected unit.")
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown", help="Output format for --release-report.")
    args = parser.parse_args(argv)
    if args.pre_commit and args.release_report:
        parser.error("--pre-commit and --release-report are mutually exclusive.")
    if args.pre_commit:
        if not args.repo or not args.crl:
            parser.error("--pre-commit requires --repo and at least one --crl.")
        if args.base or args.head:
            parser.error("--base and --head require --release-report.")
    elif args.release_report:
        absent = [name for name in ("repo", "base", "head") if not getattr(args, name)]
        if absent or not args.crl:
            parser.error("--release-report requires --repo, --base, --head, and at least one --crl.")
    else:
        if args.repo or args.crl:
            parser.error("--repo and --crl require --release-report.")
        if bool(args.base) != bool(args.head):
            parser.error("--base and --head must be supplied together for pull-request range coverage.")
    return args


def main(argv: list[str] | None = None, root: Path = ROOT, expected_repository: str = "root") -> int:
    args = parse_args(argv)
    if args.pre_commit:
        report = build_pre_commit_report(
            root=root,
            expected_repository=expected_repository,
            repository=args.repo,
            crl_ids=args.crl,
        )
        if args.format == "json":
            print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
        else:
            print(markdown_pre_commit_report(report))
        return {"GO": 0, "BLOCKED": 1, "NOT VERIFIED": 2}[report["conclusion"]]
    if not args.release_report:
        return (
            range_coverage_audit(
                root,
                args.base,
                args.head,
                expected_repository=expected_repository,
            )
            if args.base
            else coverage_audit(root, expected_repository=expected_repository)
        )
    report = build_release_report(
        root=root,
        expected_repository=expected_repository,
        repository=args.repo,
        base_reference=args.base,
        head_reference=args.head,
        crl_ids=args.crl,
    )
    if args.format == "json":
        print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
    else:
        print(markdown_report(report))
    return {"GO": 0, "BLOCKED": 1, "NOT VERIFIED": 2}[report["conclusion"]]


if __name__ == "__main__":
    raise SystemExit(main())
