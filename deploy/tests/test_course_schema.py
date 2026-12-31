import importlib.util
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest
from unittest.mock import Mock, patch

script = Path(__file__).resolve().parent.parent / "apply-course-schema.py"
spec = importlib.util.spec_from_file_location("course_schema", script)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class MigrationTest(unittest.TestCase):
    def test_ssh_retry_only_retries_transport_failures(self):
        bash = shutil.which("bash")
        if os.name == "nt":
            bash = str(Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Git/bin/bash.exe")
        if not bash or not Path(bash).exists():
            self.skipTest("Bash is needed to exercise the deployment retry function")
        workflow = (script.parent.parent / ".github/workflows/deploy-production.yml").read_text(encoding="utf-8")
        function = textwrap.dedent(workflow[workflow.index("          retry_ssh() {"):
                                           workflow.index("          retry_scp() {")])
        for failure, expected_attempts in ((1, 1), (255, 3), (0, 1)):
            with self.subTest(failure=failure):
                test = f"""
                    attempts=0
                    ssh_opts=()
                    target=test-only
                    ssh() {{ attempts=$((attempts+1)); return {failure}; }}
                    sleep() {{ :; }}
                """
                result = subprocess.run([bash, "-c", textwrap.dedent(test) + function + """
                    retry_ssh true test-command
                    status=$?
                    printf '%s %s' "$status" "$attempts"
                """], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
                self.assertEqual(result.stdout.decode(), f"{failure} {expected_attempts}")

    @unittest.skipUnless(os.environ.get("MAVIS_TEST_PG_CONTAINER"),
                         "Set MAVIS_TEST_PG_CONTAINER to a disposable local PostgreSQL container")
    def test_v35_real_migration_matches_its_readiness_probe(self):
        container = os.environ["MAVIS_TEST_PG_CONTAINER"]
        version, probe = module.MIGRATIONS["V35__Course_Composition_Draft.sql"]
        self.assertEqual(version, 35)

        def sql(query):
            result = subprocess.run(
                ["docker", "exec", "-i", container, "psql", "-U", "test_only",
                 "-d", "test_only", "-XAtq", "-v", "ON_ERROR_STOP=1"],
                input=query.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
            self.assertEqual(result.returncode, 0, result.stderr.decode())
            return result.stdout.decode().strip()

        sql("""
            CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
            CREATE TABLE workspaces (id uuid PRIMARY KEY);
            CREATE TABLE assignments (id uuid PRIMARY KEY);
            CREATE TABLE users (id uuid PRIMARY KEY);
        """)
        self.assertEqual(sql(probe), "missing")
        migration = script.parent.parent / "MAVIS-Platform/mavis-be/mavis-bootstrap/src/main/resources/db/migration/V35__Course_Composition_Draft.sql"
        sql("BEGIN;\n" + migration.read_text(encoding="utf-8-sig") + "\nCOMMIT;")
        self.assertEqual(sql(probe), "ready")
        self.assertEqual(sql(probe), "ready", "A deployment retry must recognize an applied V35")

    def test_each_quiz_migration_uses_its_own_probe_and_transaction_lock(self):
        for filename, version, marker in (
            ("V27__Course_Quizzes.sql", 27, "course_quiz_attempts"),
            ("V28__Submission_Course_Quiz_Evidence.sql", 28, "course_quiz_evidence"),
            ("V29__Submission_Evidence_Package_Digest.sql", 29, "evidence_package_digest"),
            ("V30__Submission_Snapshot_Grades_And_Explanations.sql", 30, "snapshot_grades"),
            ("V31__WF01_Customer_Ready_Identity_And_Course.sql", 31, "refresh_sessions"),
            ("V32__Runtime_Studio_Control.sql", 32, "studio_control"),
            ("V33__Submission_Studio_Evidence.sql", 33, "studio_evidence"),
            ("V34__Assignment_Studio_Topology_Snapshot.sql", 34, "studio_topology_snapshot"),
            ("V35__Course_Composition_Draft.sql", 35, "course_definitions"),
            ("V36__Quiz_Authoring.sql", 36, "course_quiz_drafts"),
            ("V37__Runtime_Session_Assignment.sql", 37, "assignment_id"),
            ("V38__Submission_V2_Lab_Mode.sql", 38, "theory_evidence"),
            ("V42__Passkey_Crud_And_Essay_Submissions.sql", 42, "course_item_submissions"),
            ("V43__Seed_Three_Role_Accounts_And_Java_Course.sql", 43, "gv.java@mavis.edu.vn"),
            ("V44__Mavis_Announcements.sql", 44, "announcement_workspaces"),
            ("V45__Nullable_Quiz_Reference_Model.sql", 45, "reference_model_id"),
            ("V46__Nullable_Submission_Reference_Columns.sql", 46, "submission_snapshots"),
            ("V47__Course_Quiz_Assets.sql", 47, "course_quiz_assets"),
            ("V48__Allow_Inactive_Workspace_Status.sql", 48, "workspaces_status_check"),
            ("V49__Scope_And_Deduplicate_Notifications.sql", 49, "v49_notification_scope_dedupe"),
            ("V50__Lecturer_Submission_Notification_Workflow.sql", 50, "action_required"),
            ("V51__Persist_Inline_Quiz_Progress.sql", 51, "course_inline_quiz_progress"),
            ("V52__Backfill_Curated_Static_Diagram_Items.sql", 52, "mavis_v52_static_diagram_backfill_applied"),
            ("V53__Quiz_Pass_Threshold_Above_70.sql", 53, "mavis_deployment_schema_versions"),
            ("V54__Course_Pause_Lifecycle.sql", 54, "course_pause_reason"),
            ("V55__Fix_Course_Lifecycle_Notification_Trigger.sql", 55, "v_event_key"),
            ("V56__Disable_Runtime_Session_Notifications.sql", 56, "Deliberately no inbox notification"),
            ("V57__Quiz_Pass_Threshold_Gte_70.sql", 57, "mavis_deployment_schema_versions"),
            ("V58__Course_Lab_List.sql", 58, "course_lab_list_entries"),
            ("V59__Performance_Indexes_And_Trigger_Fix.sql", 59, "idx_runtime_sessions_active_status"),
            ("V60__Runner_Ownership_Fencing.sql", 60, "runner_lease_token"),
            ("V61__Refresh_Session_Families.sql", 61, "family_id"),
            ("V62__Theory_Asset_Source.sql", 62, "source_asset_id"),
            ("V63__Quiz_Asset_Source.sql", 63, "source_asset_id"),
        ):
            registered, probe = module.MIGRATIONS[filename]
            self.assertEqual(registered, version)
            client = module.PostgresClient({}, registered, probe)
            with self.subTest(migration=filename), tempfile.TemporaryDirectory() as tmp, patch.object(client, "run") as run:
                migration = Path(tmp) / filename
                migration.write_text("SELECT 1;", encoding="utf-8")
                run.return_value.stdout = b"missing\n"
                self.assertEqual(client.probe(), "missing")
                self.assertIn("-q", run.call_args.args)
                self.assertIn(marker, run.call_args.args[-1])
                if version == 49:
                    self.assertIn("Deliberately no inbox notification", run.call_args.args[-1])
                if version in (53, 57):
                    self.assertIn("CREATE TABLE IF NOT EXISTS mavis_deployment_schema_versions", run.call_args.args[-1])
                client.apply(migration)
                self.assertIn(f"pg_advisory_xact_lock(1296127049, {version})".encode(), run.call_args.kwargs["input_data"])
                if version in (53, 57):
                    self.assertIn(b"INSERT INTO mavis_deployment_schema_versions", run.call_args.kwargs["input_data"])

    def test_tls_url_preserves_connection_identity(self):
        env = module.connection({
            "MAVIS_DB_URL": "jdbc:postgresql://db.example.invalid:15432/app%5Fdb?sslmode=require",
            "MAVIS_DB_USERNAME": "app",
            "MAVIS_DB_PASSWORD": "fixture",
        })
        self.assertEqual((env["PGHOST"], env["PGPORT"], env["PGDATABASE"], env["PGSSLMODE"]),
                         ("db.example.invalid", "15432", "app_db", "require"))

    def test_non_tls_or_ambiguous_target_is_refused(self):
        for url in (
            "jdbc:postgresql://db/app?sslmode=disable",
            "jdbc:postgresql://db/app?currentSchema=other",
            "jdbc:postgresql://db,other/app",
            "jdbc:postgresql://db/app?sslmode=require&sslmode=disable",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                module.connection({"MAVIS_DB_URL": url})

    def test_ready_is_noop_and_partial_never_writes(self):
        client = Mock()
        client.probe.return_value = "ready"
        module.prepare(client, Path("migration.sql"), Path("backup.dump"))
        client.backup.assert_not_called()
        client.apply.assert_not_called()
        client.probe.return_value = "partial"
        with self.assertRaises(ValueError):
            module.prepare(client, Path("migration.sql"), Path("backup.dump"))
        client.backup.assert_not_called()
        client.apply.assert_not_called()

    def test_backup_failure_prevents_mutation(self):
        client = Mock()
        client.probe.return_value = "missing"
        client.backup.side_effect = subprocess.CalledProcessError(1, "pg_dump")
        with self.assertRaises(subprocess.CalledProcessError):
            module.prepare(client, Path("migration.sql"), Path("backup.dump"))
        client.apply.assert_not_called()

    def test_migration_requires_verified_schema(self):
        client = Mock()
        client.probe.side_effect = ["missing", "missing"]
        with self.assertRaises(ValueError):
            module.prepare(client, Path("migration.sql"), Path("backup.dump"))
        self.assertEqual([call[0] for call in client.method_calls],
                         ["probe", "backup", "apply", "probe"])

    def test_failed_archive_check_keeps_previous_backup(self):
        client = module.PostgresClient({})
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "before-v26.dump"
            destination.write_bytes(b"old backup")

            def command(*args, stdout=None, stdin=None):
                if args[0] == "pg_dump":
                    stdout.write(b"new backup")
                else:
                    self.assertEqual(stdin.read(), b"new backup")
                    raise subprocess.CalledProcessError(1, "pg_restore")

            with patch.object(client, "run", side_effect=command):
                with self.assertRaises(subprocess.CalledProcessError):
                    client.backup(destination)
            self.assertEqual(destination.read_bytes(), b"old backup")
            self.assertFalse(destination.with_suffix(".pending").exists())

    def test_backup_only_cli_mode_invokes_postgres_backup_without_migration(self):
        import io
        import json as _json

        compose_json = _json.dumps({
            "services": {
                "backend": {
                    "environment": {
                        "MAVIS_DB_URL": "jdbc:postgresql://db.example.invalid:5432/mavis?sslmode=require",
                        "MAVIS_DB_USERNAME": "app",
                        "MAVIS_DB_PASSWORD": "secret",
                    }
                }
            }
        })
        fake_client = Mock()
        with patch.object(module, "PostgresClient", return_value=fake_client) as client_cls:
            module.main(["--backup-only", "/tmp/daily-test.dump"], io.StringIO(compose_json))
        client_cls.assert_called_once()
        fake_client.backup.assert_called_once_with(Path("/tmp/daily-test.dump"))
        fake_client.apply.assert_not_called()
        fake_client.probe.assert_not_called()

    def test_shared_deploy_backup_runs_once_for_multiple_migrations(self):
        with tempfile.TemporaryDirectory() as tmp:
            shared = Path(tmp) / "pre-deploy-test.dump"
            backup1 = Path(tmp) / "before-v57.dump"
            backup2 = Path(tmp) / "before-v59.dump"
            client = Mock()
            client.probe.side_effect = ["missing", "ready", "missing", "ready"]
            client.backup.side_effect = lambda dest: dest.write_bytes(b"verified-dump")

            module.prepare(client, Path("v57.sql"), backup1, "V57", shared_backup=shared)
            module.prepare(client, Path("v59.sql"), backup2, "V59", shared_backup=shared)

            client.backup.assert_called_once_with(shared)
            self.assertEqual(client.apply.call_count, 2)

    def test_docker_network_resolves_edge_default_or_bridge_fallback(self):
        # 1. Explicit override takes precedence
        with patch.dict(os.environ, {"MAVIS_SCHEMA_DOCKER_NETWORK": "custom_net"}, clear=False), \
             patch.object(module.subprocess, "run") as run:
            run.return_value = Mock(returncode=0)
            client = module.PostgresClient({})
            client.run("psql", "-c", "SELECT 1")
            cmd = run.call_args.args[0]
            self.assertIn("--network", cmd)
            self.assertEqual(cmd[cmd.index("--network") + 1], "custom_net")

        # 2. Auto-detects mavis_edge when present
        def inspect_edge(cmd, **kwargs):
            if cmd[:3] == ["docker", "network", "inspect"]:
                return Mock(returncode=0 if cmd[3] == "mavis_edge" else 1)
            return Mock(returncode=0)

        with patch.dict(os.environ, {"MAVIS_SCHEMA_DOCKER_NETWORK": ""}, clear=False), \
             patch.object(module.subprocess, "run", side_effect=inspect_edge) as run:
            client = module.PostgresClient({})
            client.run("psql", "-c", "SELECT 1")
            cmd = run.call_args.args[0]
            self.assertEqual(cmd[cmd.index("--network") + 1], "mavis_edge")

        # 3. Falls back to Docker default bridge (omits --network) when neither mavis_edge nor mavis_default exists
        def inspect_none(cmd, **kwargs):
            if cmd[:3] == ["docker", "network", "inspect"]:
                return Mock(returncode=1)
            return Mock(returncode=0)

        with patch.dict(os.environ, {"MAVIS_SCHEMA_DOCKER_NETWORK": ""}, clear=False), \
             patch.object(module.subprocess, "run", side_effect=inspect_none) as run:
            client = module.PostgresClient({})
            client.run("psql", "-c", "SELECT 1")
            cmd = run.call_args.args[0]
            self.assertNotIn("--network", cmd)


if __name__ == "__main__":
    unittest.main()
