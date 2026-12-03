#!/usr/bin/env python3
"""Protect the event layering and paired-mobile contract of Root Quality Gate."""

from pathlib import Path
import json
import os
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/quality.yml"
PACKAGE = ROOT / "package.json"
RISK_CLASSIFIER = ROOT / "scripts/ci/classify_pr_risk.sh"
MOBILE_REF_RESOLVER = ROOT / "scripts/ci/resolve_mobile_ci_ref.sh"


def job_section(workflow: str, job: str, next_job: str | None = None) -> str:
    start = workflow.index(f"\n  {job}:\n")
    if next_job is None:
        return workflow[start:]
    return workflow[start:workflow.index(f"\n  {next_job}:\n", start)]


class RootQualityWorkflowContractTests(unittest.TestCase):
    def test_paired_mobile_uses_the_mobile_repository_canonical_full_gate(self) -> None:
        package = json.loads(PACKAGE.read_text(encoding="utf-8"))
        check_mobile = package["scripts"]["check:mobile"]
        self.assertIn("npm run check:full --prefix mz-cleaning-app-frontend", check_mobile)
        self.assertNotIn("npm run test --prefix mz-cleaning-app-frontend", check_mobile)

    def test_pull_requests_target_dev_while_integration_pushes_cover_dev_and_main(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        trigger = workflow[:workflow.index("\nconcurrency:")]
        self.assertIn("pull_request:\n    branches: [Dev]", trigger)
        self.assertNotIn("branches: [Dev, main]", trigger)
        self.assertIn("push:\n    branches:\n      - main\n      - Dev", trigger)

    def test_root_quality_check_is_a_lightweight_required_aggregator(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        check = job_section(workflow, "check")
        self.assertIn("name: Root Quality Check", check)
        self.assertIn("needs: [risk, ledger, registry, fast, full, mz034_sql]", check)
        self.assertIn("if: ${{ always() }}", check)
        self.assertNotIn("npm run check:backend", workflow)
        self.assertNotIn("npm run check:frontend", workflow)
        self.assertNotIn("npm ci", check)

    def test_code_events_run_fast_and_pull_requests_defer_full_until_integration(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        fast = job_section(workflow, "fast", "full")
        full = job_section(workflow, "full", "mz034_sql")
        self.assertIn("RUN_FAST: ${{ needs.risk.outputs.ledger_only != 'true' }}", fast)
        self.assertIn("Fast regression not required for a ledger-only pull request", fast)
        self.assertNotIn(
            "RUN_FAST: ${{ github.event_name == 'pull_request'",
            fast,
        )
        self.assertEqual(1, fast.count("npm run check:ci"))
        self.assertIn("RUN_FULL: ${{ github.event_name != 'pull_request' }}", full)
        self.assertIn("Full regression deferred until integration", full)
        self.assertEqual(1, full.count("npm run check:full"))

    def test_property_bills_regression_is_part_of_existing_required_fast_job(self) -> None:
        fast = job_section(WORKFLOW.read_text(encoding="utf-8"), "fast", "full")
        for item in ('name: Fast Regression', 'Verify regression classification ran',
                     'git rev-parse HEAD', 'scripts/mz124-bills-pilot-run.sh',
                     'scripts/ci/require_property_bills_pilot.sh'):
            self.assertIn(item, fast)
        self.assertEqual(2, fast.count('always()'))
        self.assertNotIn('secrets.', fast)

    def test_property_bills_job_pins_its_playwright_supported_runner(self) -> None:
        fast = job_section(WORKFLOW.read_text(encoding="utf-8"), "fast", "full")
        self.assertIn("    runs-on: ubuntu-24.04\n", fast)
        self.assertNotIn("ubuntu-latest\n", fast)

    def test_property_bills_scope_includes_dependencies_but_not_ledger_only(self) -> None:
        for file in ("frontend/src/app/finance/property-payables/PropertyBills.tsx",
                     "frontend/src/components/AdminLayout.tsx", "backend/src/auth.ts",
                     "scripts/mz124-bills-pilot-browser.cjs", ".github/workflows/quality.yml"):
            completed = subprocess.run(["bash", str(RISK_CLASSIFIER), "--stdin"],
                                       input=file+"\n", text=True, capture_output=True, check=True)
            self.assertIn("property_bills_required=true", completed.stdout, file)
        completed = subprocess.run(["bash", str(RISK_CLASSIFIER), "--stdin"],
                                   input="docs/change-release-ledger.md\n", text=True, capture_output=True, check=True)
        self.assertIn("property_bills_required=false", completed.stdout)

    def test_property_bills_required_result_rejects_fail_skip_and_wrong_revision(self) -> None:
        gate = ROOT / "scripts/ci/require_property_bills_pilot.sh"
        expected = "a"*40
        for status, observed, passed in (("success", expected, True), ("failure", expected, False),
                                          ("skipped", "", False), ("cancelled", expected, False),
                                          ("success", "", False), ("success", "b"*40, False)):
            completed = subprocess.run(["bash", str(gate), status, observed, expected],
                                       text=True, capture_output=True)
            self.assertEqual(passed, completed.returncode == 0, (status, observed))

    def test_guest_site_changes_require_focused_regression_without_changing_other_layers(self) -> None:
        for file, required in (
            ("booking-frontend/src/app/contact/ContactPage.tsx", True),
            ("frontend/src/app/guest-site/inquiries/page.tsx", True),
            ("frontend/src/lib/guestSiteInquiryProperty.test.ts", True),
            ("backend/src/modules/guest_site.ts", True),
            ("backend/scripts/migrations/20261202_guest_site_first_publication.sql", True),
            ("scripts/dev-preview-db.mjs", True),
            ("scripts/ci/run_guest_site.sh", True),
            ("docs/change-release-ledger.md", False),
            ("frontend/src/app/finance/index.tsx", False),
        ):
            classified = subprocess.run(["bash", str(RISK_CLASSIFIER), "--stdin"],
                                        input=file + "\n", text=True, capture_output=True, check=True)
            self.assertIn(f"guest_site_required={str(required).lower()}", classified.stdout, file)
        fast = job_section(WORKFLOW.read_text(encoding="utf-8"), "fast", "full")
        self.assertIn("GUEST_SITE_REQUIRED: ${{ needs.risk.outputs.guest_site_required }}", fast)
        self.assertIn("if: env.GUEST_SITE_REQUIRED == 'true'\n        run: npm ci --prefix booking-frontend", fast)
        self.assertIn('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"\n          bash scripts/ci/run_guest_site.sh', fast)
        self.assertIn("GUEST_SITE_OUTCOME: ${{ steps.guest-site.outcome }}", fast)
        self.assertIn("GUEST_SITE_VERIFIED_SHA: ${{ steps.guest-site.outputs.verified_sha }}", fast)
        self.assertIn('true) bash scripts/ci/require_guest_site.sh "$GUEST_SITE_OUTCOME" "$GUEST_SITE_VERIFIED_SHA" "$GITHUB_SHA"', fast)
        self.assertIn("GUEST_SITE_PG_BIN: /usr/lib/postgresql/16/bin", fast)
        guest_node = fast[fast.index("name: Setup Node for guest site"):fast.index("name: Install guest site dependencies")]
        self.assertIn("node-version: '22.18.0'", guest_node)
        self.assertIn("env.GUEST_SITE_REQUIRED == 'true'", guest_node)

    def test_required_guest_site_result_rejects_failure_skip_and_wrong_revision(self) -> None:
        gate = ROOT / "scripts/ci/require_guest_site.sh"
        expected = "a" * 40
        for status, observed, passed in (
            ("success", expected, True), ("failure", expected, False),
            ("skipped", "", False), ("cancelled", expected, False),
            ("success", "", False), ("success", "b" * 40, False),
        ):
            result = subprocess.run(["bash", str(gate), status, observed, expected],
                                    text=True, capture_output=True)
            self.assertEqual(passed, result.returncode == 0, (status, observed))

    def test_mz034_sql_uses_only_an_ephemeral_postgres_service(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        sql = job_section(workflow, "mz034_sql", "check")
        self.assertIn("needs: risk", sql)
        self.assertIn("image: postgres:16-alpine", sql)
        self.assertIn("POSTGRES_DB: mz034_ci", sql)
        self.assertIn("RUN_MZ034_SQL: ${{ needs.risk.outputs.ledger_only != 'true' }}", sql)
        self.assertIn("MZ034_SQL_INTEGRATION_WRITE: \"1\"", sql)
        self.assertIn("MZ034_SQL_INTEGRATION_CONFIRM_EPHEMERAL: \"1\"", sql)
        self.assertIn("npm run test:personnel-settlement-mz034:sql --prefix backend", sql)
        self.assertNotIn("${{ secrets.", sql)

    def test_ledger_only_pull_request_keeps_checks_without_installing_dependencies(self) -> None:
        classified = subprocess.run(
            ["bash", str(RISK_CLASSIFIER), "--stdin"],
            input="docs/change-release-ledger.md\n",
            check=True,
            capture_output=True,
            text=True,
        )
        self.assertIn("ledger_only=true", classified.stdout)
        self.assertIn("full_required=false", classified.stdout)

        workflow = WORKFLOW.read_text(encoding="utf-8")
        registry = job_section(workflow, "registry", "fast")
        fast = job_section(workflow, "fast", "full")
        sql = job_section(workflow, "mz034_sql", "check")
        self.assertIn("ledger_only", registry)
        self.assertIn("Registry audit not required for a ledger-only pull request", registry)
        self.assertIn("ledger_only", fast)
        self.assertIn("MZ-034 SQL integration not required for a ledger-only pull request", sql)
        self.assertIn("if: env.RUN_MZ034_SQL == 'true'\n        run: npm ci --prefix backend", sql)

    def test_code_change_is_not_classified_as_ledger_only(self) -> None:
        classified = subprocess.run(
            ["bash", str(RISK_CLASSIFIER), "--stdin"],
            input=".github/workflows/quality.yml\ndocs/change-release-ledger.md\n",
            check=True,
            capture_output=True,
            text=True,
        )
        self.assertIn("ledger_only=false", classified.stdout)
        self.assertIn("full_required=true", classified.stdout)

    def test_all_real_mobile_checkouts_use_the_resolved_ref(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        self.assertEqual(3, workflow.count("ref: ${{ steps.mobile-ref.outputs.ref }}"))
        self.assertEqual(3, workflow.count("resolve_mobile_ci_ref.sh"))

    def test_only_pr_jobs_pass_the_same_repository_sync_target(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        target = (
            "MOBILE_SYNC_TARGET_REF: ${{ github.event_name == 'pull_request' && "
            "github.event.pull_request.head.repo.full_name == github.repository && "
            "github.event.pull_request.base.ref || '' }}"
        )
        self.assertEqual(2, workflow.count(target))
        self.assertEqual(2, workflow.count('"$MOBILE_CANDIDATE_REF" "$MOBILE_SYNC_TARGET_REF"'))
        self.assertIn("MOBILE_CANDIDATE_REF: ''", workflow)

    def test_main_to_dev_sync_does_not_select_same_named_app_main(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            fake_git = Path(temporary) / "git"
            fake_git.write_text(
                "#!/usr/bin/env bash\ncase \"$*\" in *refs/heads/main) exit 0 ;; *) exit 2 ;; esac\n",
                encoding="utf-8",
            )
            fake_git.chmod(0o755)
            environment = {**os.environ, "PATH": f"{temporary}:{os.environ['PATH']}"}
            for arguments, expected in [
                (["main", "Dev"], "Dev"),
                (["main", "main"], "main"),
                (["main", ""], "main"),
                (["missing-branch", "Dev"], "Dev"),
                ([""], "Dev"),
            ]:
                with self.subTest(arguments=arguments):
                    resolved = subprocess.run(
                        ["bash", str(MOBILE_REF_RESOLVER), *arguments],
                        check=True,
                        capture_output=True,
                        text=True,
                        env=environment,
                    )
                    self.assertEqual(expected, resolved.stdout.strip())

    def test_resolver_prefers_a_matching_branch_and_falls_back_to_dev(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            fake_git = Path(temporary) / "git"
            fake_git.write_text(
                "#!/usr/bin/env bash\ncase \"$*\" in *matching-branch*) exit 0 ;; *) exit 2 ;; esac\n",
                encoding="utf-8",
            )
            fake_git.chmod(0o755)
            environment = {**os.environ, "PATH": f"{temporary}:{os.environ['PATH']}"}
            matching = subprocess.run(
                ["bash", str(MOBILE_REF_RESOLVER), "matching-branch"],
                check=True,
                capture_output=True,
                text=True,
                env=environment,
            )
            fallback = subprocess.run(
                ["bash", str(MOBILE_REF_RESOLVER), "missing-branch"],
                check=True,
                capture_output=True,
                text=True,
                env=environment,
            )
        self.assertEqual("matching-branch", matching.stdout.strip())
        self.assertEqual("Dev", fallback.stdout.strip())

    def test_resolver_fails_closed_when_branch_lookup_errors(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            fake_git = Path(temporary) / "git"
            fake_git.write_text(
                "#!/usr/bin/env bash\necho 'simulated remote failure' >&2\nexit 128\n",
                encoding="utf-8",
            )
            fake_git.chmod(0o755)
            environment = {**os.environ, "PATH": f"{temporary}:{os.environ['PATH']}"}
            failed = subprocess.run(
                ["bash", str(MOBILE_REF_RESOLVER), "matching-branch"],
                check=False,
                capture_output=True,
                text=True,
                env=environment,
            )
        self.assertEqual(128, failed.returncode)
        self.assertEqual("", failed.stdout)
        self.assertIn("simulated remote failure", failed.stderr)
        self.assertIn("Unable to resolve matching mobile branch", failed.stderr)


if __name__ == "__main__":
    unittest.main()
