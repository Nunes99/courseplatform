import json
import os
import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from urllib.parse import urlsplit
from unittest.mock import patch

import psycopg
from psycopg.rows import dict_row

from backend.courseplatform.contracts import ApiError, iso
from backend.courseplatform.db import EXPECTED_SCHEMA_VERSION
from backend.courseplatform.domains import editorial, platform
from backend.courseplatform.security import hash_secret
from scripts import export_institution
from scripts.export_institution import collect_institution_records, create_export, verify_export


ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "supabase" / "migrations"
TEST_DATABASE_URL = os.getenv("COURSEPLATFORM_TEST_DATABASE_URL", "")
UPGRADE_START = "20260913120000"
RUNTIME_ROLE_VERSION = "20260913131500"
ENROLLMENT_POLICY_VERSION = "20261231040000"


def migration_files():
    return sorted(MIGRATIONS.glob("*.sql"))


@unittest.skipUnless(TEST_DATABASE_URL, "COURSEPLATFORM_TEST_DATABASE_URL não configurada")
class PostgresMigrationIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        parsed = urlsplit(TEST_DATABASE_URL)
        if parsed.hostname not in {"127.0.0.1", "localhost"} or "test" not in parsed.path.lower():
            raise unittest.SkipTest("O teste destrutivo só aceita uma base local cujo nome contenha 'test'.")
        with psycopg.connect(TEST_DATABASE_URL, autocommit=True) as conn:
            conn.execute("drop schema if exists courseplatform cascade")
            conn.execute("drop schema if exists realtime cascade")
            conn.execute("drop schema if exists storage cascade")
            conn.execute("drop schema if exists extensions cascade")
            conn.execute("drop schema if exists public cascade")
            conn.execute("create schema public")
            conn.execute(
                """
                do $$
                begin
                  if exists (select 1 from pg_roles where rolname = 'courseplatform_api') then
                    if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
                      revoke courseplatform_runtime from courseplatform_api;
                    end if;
                    drop role courseplatform_api;
                  end if;
                  if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
                    revoke connect on database postgres from courseplatform_runtime;
                    drop role courseplatform_runtime;
                  end if;
                end
                $$;
                """
            )

    def setUp(self):
        self.conn = psycopg.connect(TEST_DATABASE_URL, autocommit=True)
        self.conn.execute("drop schema if exists courseplatform cascade")
        self.conn.execute("drop schema if exists realtime cascade")
        self.conn.execute("drop schema if exists storage cascade")
        self.conn.execute("drop schema if exists extensions cascade")
        self.conn.execute("drop schema if exists public cascade")
        self.conn.execute("create schema public")
        self._drop_runtime_roles()
        self._bootstrap_supabase_contracts()

    def _drop_runtime_roles(self):
        self.conn.execute(
            """
            do $$
            begin
              if exists (select 1 from pg_roles where rolname = 'courseplatform_api') then
                if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
                  revoke courseplatform_runtime from courseplatform_api;
                end if;
                drop role courseplatform_api;
              end if;
              if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
                revoke connect on database postgres from courseplatform_runtime;
                drop role courseplatform_runtime;
              end if;
            end
            $$;
            """
        )

    def tearDown(self):
        self.conn.close()

    def _bootstrap_supabase_contracts(self):
        self.conn.execute(
            """
            do $$
            begin
              if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
              if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
              if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
            end
            $$;
            create schema extensions;
            create schema realtime;
            create schema storage;
            create table storage.buckets (
              id text primary key,
              name text not null,
              public boolean not null default false
            );
            create table realtime.messages (
              id bigint generated always as identity primary key,
              extension text not null default 'broadcast',
              private boolean not null default true
            );
            alter table realtime.messages enable row level security;
            create function realtime.topic() returns text language sql stable as $$ select ''::text $$;
            create function realtime.send(jsonb, text, text, boolean) returns void language plpgsql as $$ begin return; end $$;
            """
        )

    def _apply(self, paths):
        for path in paths:
            with self.conn.transaction():
                self.conn.execute(path.read_text(encoding="utf-8"))

    def _runtime_roles_exist(self):
        return bool(
            self.conn.execute(
                "select 1 from pg_roles where rolname = 'courseplatform_runtime'"
            ).fetchone()
        )

    def test_m5_editorial_publication_is_tenant_scoped_and_explicit(self):
        self._apply(migration_files())
        self.conn.execute("""
            update courseplatform.organizations set public_listing_status = 'PUBLISHED'
            where organization_id = 'ORG-LMTWEBNAIRS';
            insert into courseplatform.organizations (organization_id, slug, display_name)
            values ('ORG-M5-B', 'm5-b', 'Instituição B');
            insert into courseplatform.admins (admin_id, full_name, email, role)
            values ('ADMIN-M5', 'Editor', 'editor-m5@example.test', 'OWNER');
            insert into courseplatform.courses (course_id, course_code, title, organization_id)
            values ('COURSE-M5-A', 'M5-A', 'Curso A', 'ORG-LMTWEBNAIRS'),
                   ('COURSE-M5-B', 'M5-B', 'Curso B', 'ORG-M5-B');
            insert into courseplatform.course_versions
              (course_version_id, course_id, version_number, status, title, description, total_hours, published_at)
            values ('VERSION-M5-A', 'COURSE-M5-A', 1, 'PUBLISHED', 'Curso A', 'Descrição pública', 12, now()),
                   ('VERSION-M5-B', 'COURSE-M5-B', 1, 'PUBLISHED', 'Curso B', 'Privado B', 8, now());
        """)

        def db_connection():
            return psycopg.connect(TEST_DATABASE_URL, row_factory=dict_row)

        with patch.object(editorial, "connection", side_effect=db_connection), patch.object(
            editorial, "_admin", return_value=({"admin_id": "ADMIN-M5"}, "ORG-LMTWEBNAIRS")
        ):
            self.assertEqual([], editorial.list_public_entries()["data"]["entries"])
            with self.assertRaises(ApiError):
                editorial.create_entry("token", {"courseId": "COURSE-M5-B",
                    "courseVersionId": "VERSION-M5-B", "slug": "curso-b"})
            created = editorial.create_entry("token", {"courseId": "COURSE-M5-A",
                "courseVersionId": "VERSION-M5-A", "slug": "curso-a", "summary": "Resumo A"})["data"]["entry"]
            entry_id = created["entryId"]
            self.assertEqual("DRAFT", created["status"])
            self.assertEqual([], editorial.list_public_entries()["data"]["entries"])
            with patch.object(editorial, "_admin", return_value=({"admin_id": "ADMIN-M5"}, "ORG-M5-B")):
                other = editorial.create_entry("token", {"courseId": "COURSE-M5-B",
                    "courseVersionId": "VERSION-M5-B", "slug": "curso-b"})["data"]["entry"]
            with self.assertRaises(ApiError):
                editorial.preview_entry("token", other["entryId"])
            with self.assertRaises(ApiError):
                editorial.update_entry("token", other["entryId"], {"slug": "curso-b-alterado",
                    "expectedUpdatedAt": other["updatedAt"]})
            with self.assertRaises(ApiError):
                editorial.transition_entry("token", other["entryId"], {"action": "SUBMIT",
                    "expectedUpdatedAt": other["updatedAt"]})
            submitted = editorial.transition_entry("token", entry_id, {"action": "SUBMIT",
                "expectedUpdatedAt": created["updatedAt"]})["data"]["entry"]
            published = editorial.transition_entry("token", entry_id, {"action": "PUBLISH",
                "expectedUpdatedAt": submitted["updatedAt"]})["data"]["entry"]
            self.assertEqual("PUBLISHED", published["status"])
            public = editorial.list_public_entries()["data"]["entries"]
            self.assertEqual(1, len(public))
            self.assertEqual("Resumo A", public[0]["summary"])
            self.assertNotIn("courseId", public[0])
            self.assertNotIn("email", str(public[0]).lower())
            self.assertEqual(public[0], editorial.get_public_entry("lmtwebnairs", "curso-a")["data"]["entry"])
            second = editorial.create_entry("token", {"courseId": "COURSE-M5-A",
                "courseVersionId": "VERSION-M5-A", "slug": "curso-a-2"})["data"]["entry"]
            second_review = editorial.transition_entry("token", second["entryId"], {"action": "SUBMIT",
                "expectedUpdatedAt": second["updatedAt"]})["data"]["entry"]
            second_published = editorial.transition_entry("token", second["entryId"], {"action": "PUBLISH",
                "expectedUpdatedAt": second_review["updatedAt"]})["data"]["entry"]
            for ordering in ("catalog", "name", "newest", "relevance"):
                first_search = editorial.search_public_entries(limit=1, query="curso", sort=ordering)["data"]
                second_search = editorial.search_public_entries(
                    limit=1, query="curso", sort=ordering,
                    cursor=first_search["nextCursor"])["data"]
                self.assertEqual({"curso-a", "curso-a-2"},
                                 {first_search["entries"][0]["slug"],
                                  second_search["entries"][0]["slug"]})
                self.assertIsNone(second_search["nextCursor"])
            self.assertEqual(2, len(editorial.search_public_entries(
                language="pt", min_hours=12, max_hours=12)["data"]["entries"]))
            self.assertEqual([], editorial.search_public_entries(
                modality="presencial")["data"]["entries"])
            self.assertEqual([], editorial.search_public_entries(
                organization_slug="m5-b")["data"]["entries"])
            first_page = editorial.list_public_entries(limit=1)["data"]
            second_page = editorial.list_public_entries(limit=1, cursor=first_page["nextCursor"])["data"]
            self.assertEqual(["curso-a"], [item["slug"] for item in first_page["entries"]])
            self.assertEqual(["curso-a-2"], [item["slug"] for item in second_page["entries"]])
            self.assertIsNone(second_page["nextCursor"])
            second_withdrawn = editorial.transition_entry("token", second["entryId"], {"action": "WITHDRAW",
                "expectedUpdatedAt": second_published["updatedAt"]})["data"]["entry"]
            withdrawn = editorial.transition_entry("token", entry_id, {"action": "WITHDRAW",
                "expectedUpdatedAt": published["updatedAt"]})["data"]["entry"]
            self.assertEqual("WITHDRAWN", withdrawn["status"])
            self.assertEqual([], editorial.list_public_entries()["data"]["entries"])
            self.assertEqual([], editorial.search_public_entries(query="curso", sort="relevance")["data"]["entries"])
            with self.assertRaises(ApiError):
                editorial.get_public_entry("lmtwebnairs", "curso-a")
            reopened = editorial.transition_entry("token", second["entryId"], {"action": "REOPEN",
                "expectedUpdatedAt": second_withdrawn["updatedAt"]})["data"]["entry"]
            renamed = editorial.update_entry("token", second["entryId"], {"slug": "curso-a-novo",
                "expectedUpdatedAt": reopened["updatedAt"]})["data"]["entry"]
            reviewed_again = editorial.transition_entry("token", second["entryId"], {"action": "SUBMIT",
                "expectedUpdatedAt": renamed["updatedAt"]})["data"]["entry"]
            editorial.transition_entry("token", second["entryId"], {"action": "PUBLISH",
                "expectedUpdatedAt": reviewed_again["updatedAt"]})
            self.assertEqual("curso-a-novo", editorial.get_public_entry("lmtwebnairs", "curso-a-2")["data"]["redirectSlug"])
            self.assertEqual("curso-a-novo", editorial.get_public_entry("lmtwebnairs", "curso-a-novo")["data"]["entry"]["slug"])

        stored = self.conn.execute("select published_snapshot_json, publication_number from courseplatform.catalog_entries where entry_id = %s", (entry_id,)).fetchone()
        self.assertEqual("Resumo A", stored[0]["summary"])
        self.assertEqual(1, stored[1])
        self.assertEqual(4, self.conn.execute("select count(*) from courseplatform.catalog_publication_log where entry_id = %s", (entry_id,)).fetchone()[0])
        self.assertEqual(1, self.conn.execute("select count(*) from courseplatform.catalog_entries where organization_id = 'ORG-M5-B'").fetchone()[0])
        self.conn.execute("update courseplatform.courses set description = 'Alteração posterior' where course_id = 'COURSE-M5-A'")
        unchanged = self.conn.execute("select published_snapshot_json from courseplatform.catalog_entries where entry_id = %s", (entry_id,)).fetchone()[0]
        self.assertEqual(stored[0], unchanged)

    def test_institution_export_follows_ownership_without_crossing_tenants(self):
        self._apply(migration_files())
        self.conn.execute(
            """
            insert into courseplatform.organizations
              (organization_id, slug, display_name, status)
            values ('ORG-EXPORT-B', 'export-b', 'Instituição B', 'SUSPENDED');
            insert into courseplatform.courses
              (course_id, course_code, title, organization_id)
            values
              ('COURSE-EXPORT-A', 'EXPORT-A', 'Curso A', 'ORG-LMTWEBNAIRS'),
              ('COURSE-EXPORT-B', 'EXPORT-B', 'Curso B', 'ORG-EXPORT-B');
            insert into courseplatform.lessons (lesson_id, course_id, title)
            values
              ('LESSON-EXPORT-A', 'COURSE-EXPORT-A', 'Aula A'),
              ('LESSON-EXPORT-B', 'COURSE-EXPORT-B', 'Aula B');
            """
        )
        with psycopg.connect(TEST_DATABASE_URL, row_factory=dict_row) as scoped:
            rows = collect_institution_records(scoped, "ORG-EXPORT-B")
        self.assertEqual(["ORG-EXPORT-B"], [row["organization_id"] for row in rows["organizations"]])
        self.assertEqual(["COURSE-EXPORT-B"], [row["course_id"] for row in rows["courses"]])
        self.assertEqual(["LESSON-EXPORT-B"], [row["lesson_id"] for row in rows["lessons"]])

    def test_institution_export_package_is_audited_and_excludes_other_tenant(self):
        self._apply(migration_files())
        self.conn.execute(
            """
            create table storage.objects (bucket_id text not null, name text not null);
            insert into storage.objects (bucket_id, name)
            values
              ('courseplatform-submissions', 'ORG-EXPORT-B/submission/test/content.pdf'),
              ('courseplatform-submissions', 'ORG-LMTWEBNAIRS/submission/test/content.pdf');
            insert into courseplatform.organizations
              (organization_id, slug, display_name, status)
            values ('ORG-EXPORT-B', 'export-b', 'Instituição B', 'SUSPENDED');
            insert into courseplatform.courses
              (course_id, course_code, title, organization_id)
            values
              ('COURSE-EXPORT-A', 'EXPORT-A', 'Curso A', 'ORG-LMTWEBNAIRS'),
              ('COURSE-EXPORT-B', 'EXPORT-B', 'Curso B', 'ORG-EXPORT-B');
            insert into courseplatform.students
              (student_id, full_name, email, status, email_verified_at)
            values ('STU-EXPORT-OP', 'Operador', 'export@example.test', 'ACTIVE', now());
            insert into courseplatform.platform_operators
              (operator_id, student_id, operator_role, status)
            values ('POP-EXPORT', 'STU-EXPORT-OP', 'GLOBAL_OWNER', 'ACTIVE');
            """
        )
        self.conn.execute(
            """
            insert into courseplatform.platform_sessions
              (session_token, operator_id, expires_at, active)
            values (%s, 'POP-EXPORT', now() + interval '1 hour', true)
            """,
            (hash_secret("export-local-token"),),
        )
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "instituicao-b.zip"
            with patch.dict(os.environ, {"COURSEPLATFORM_EXPORT_DATABASE_URL": TEST_DATABASE_URL}), \
                 self.assertRaisesRegex(ValueError, "sessão ativa"):
                create_export("ORG-EXPORT-B", "token-invalido", destination)
            self.assertFalse(destination.exists())
            with patch.dict(os.environ, {"COURSEPLATFORM_EXPORT_DATABASE_URL": TEST_DATABASE_URL}), \
                 patch.object(export_institution, "download_private_object", return_value=b"%PDF-test") as download:
                manifest = create_export("ORG-EXPORT-B", "export-local-token", destination)
            self.assertTrue(destination.is_file())
            self.assertEqual(1, len(manifest["objects"]))
            self.assertEqual("ORG-EXPORT-B/submission/test/content.pdf", manifest["objects"][0]["path"])
            self.assertEqual("courseplatform-submissions", download.call_args.args[0])
            self.assertEqual("ORG-EXPORT-B", verify_export(destination)["organizationId"])
            with zipfile.ZipFile(destination) as archive:
                courses = archive.read("records/courses.jsonl").decode("utf-8")
                self.assertIn("COURSE-EXPORT-B", courses)
                self.assertNotIn("COURSE-EXPORT-A", courses)
            count = self.conn.execute(
                "select count(*) from courseplatform.platform_audit_log "
                "where action = 'ORGANIZATION_EXPORT_CREATED' and entity_id = 'ORG-EXPORT-B'"
            ).fetchone()[0]
            self.assertEqual(1, count)

    def test_organization_draft_configuration_is_audited_without_activation(self):
        self._apply(migration_files())
        self.conn.execute(
            """
            insert into courseplatform.students
              (student_id, full_name, email, status, email_verified_at)
            values ('STU-DRAFT-OP', 'Operador', 'draft@example.test', 'ACTIVE', now());
            insert into courseplatform.platform_operators
              (operator_id, student_id, operator_role, status)
            values ('POP-DRAFT', 'STU-DRAFT-OP', 'GLOBAL_OWNER', 'ACTIVE');
            """
        )
        self.conn.execute(
            """
            insert into courseplatform.platform_sessions
              (session_token, operator_id, expires_at, active)
            values (%s, 'POP-DRAFT', now() + interval '1 hour', true)
            """,
            (hash_secret("draft-local-token"),),
        )
        current = self.conn.execute(
            "select updated_at from courseplatform.organizations "
            "where organization_id = 'ORG-LMTWEBNAIRS'"
        ).fetchone()[0]
        def db_connection():
            return psycopg.connect(TEST_DATABASE_URL, row_factory=dict_row)
        with patch.object(platform, "connection", side_effect=db_connection):
            result = platform.update_organization_draft_configuration(
                "draft-local-token", "ORG-LMTWEBNAIRS", {
                    "expectedUpdatedAt": iso(current), "confirmation": "lmtwebnairs",
                    "reason": "Proposta institucional em revisão.",
                    "features": {"chat": True}, "limits": {"students": 100},
                    "branding": {"primaryColor": "#00365B"},
                    "domains": ["escola.example"],
                },
            )
        self.assertFalse(result["data"]["unchanged"])
        row = self.conn.execute(
            "select settings_json, status from courseplatform.organizations "
            "where organization_id = 'ORG-LMTWEBNAIRS'"
        ).fetchone()
        self.assertEqual("ACTIVE", row[1])
        self.assertEqual(["escola.example"], row[0]["draftConfiguration"]["domains"])
        audit = self.conn.execute(
            "select details_json from courseplatform.platform_audit_log "
            "where action = 'ORGANIZATION_DRAFT_CONFIGURATION_UPDATED'"
        ).fetchone()[0]
        self.assertFalse(audit["runtimeActivated"])

    def test_empty_database_receives_full_chain_and_repeat_preserves_data(self):
        files = migration_files()
        self._apply(files)
        self.conn.execute(
            "insert into courseplatform.students (student_id, full_name, email) values ('STU-TEST', 'Test Student', 'student@example.test')"
        )
        runtime_role_migration = next(
            path for path in files if path.name.startswith(RUNTIME_ROLE_VERSION)
        )
        with self.assertRaises(psycopg.errors.RaiseException):
            self._apply([runtime_role_migration])
        repeatable = [
            path for path in files
            if path.name.startswith((
                "20261001120000",
                "20261003060000",
                "20261003120000",
                "20261004063506",
            ))
        ]
        self._apply(repeatable)
        count = self.conn.execute(
            "select count(*) from courseplatform.students where student_id = 'STU-TEST'"
        ).fetchone()[0]
        version = self.conn.execute(
            "select version from courseplatform.schema_versions where component = 'application'"
        ).fetchone()[0]
        self.assertEqual(1, count)
        self.assertEqual(EXPECTED_SCHEMA_VERSION, version)

    def test_m4_provision_owner_activation_and_suspension_are_isolated(self):
        self._apply(migration_files())
        self.conn.execute(
            """
            insert into courseplatform.students
              (student_id, full_name, email, status, email_verified_at)
            values
              ('STU-M4-OP', 'Operador Global', 'operator-m4@example.test', 'ACTIVE', now()),
              ('STU-M4-OWNER', 'Responsável M4', 'owner-m4@example.test', 'ACTIVE', now());
            insert into courseplatform.platform_operators
              (operator_id, student_id, operator_role, status)
            values ('POP-M4', 'STU-M4-OP', 'GLOBAL_OWNER', 'ACTIVE');
            """
        )
        token = "temporary-m4-integration-token"
        self.conn.execute(
            """
            insert into courseplatform.platform_sessions
              (session_token, operator_id, expires_at)
            values (%s, 'POP-M4', now() + interval '1 hour')
            """,
            (hash_secret(token),),
        )
        self.conn.execute(
            """
            insert into courseplatform.organization_onboarding_requests
              (request_id, idempotency_key, requested_slug, display_name,
               contact_name, contact_email, status)
            values ('ONB-M4', 'm4-test-key', 'm4-local', 'Instituição M4',
                    'Contacto M4', 'contact-m4@example.test', 'READY_FOR_PROVISIONING')
            """
        )
        self.conn.execute(
            """
            insert into courseplatform.platform_audit_log
              (event_id, operator_id, action, entity_type, entity_id, details_json)
            values ('PAU-M4', 'POP-M4', 'ONBOARDING_STATUS_CHANGED',
                    'ONBOARDING_REQUEST', 'ONB-M4', %s::jsonb)
            """,
            (json.dumps({
                "to": "READY_FOR_PROVISIONING",
                "reviewChecklist": {key: True for key in platform.ONBOARDING_REVIEW_CHECKS},
            }),),
        )

        def db_connection():
            return psycopg.connect(TEST_DATABASE_URL, row_factory=dict_row)

        request_stamp = iso(self.conn.execute(
            "select updated_at from courseplatform.organization_onboarding_requests where request_id = 'ONB-M4'"
        ).fetchone()[0])
        with patch.object(platform, "connection", side_effect=db_connection):
            barrier = Barrier(2)

            def provision_concurrently(_attempt):
                barrier.wait(timeout=10)
                return platform.provision_organization(token, "ONB-M4", {
                    "expectedUpdatedAt": request_stamp,
                    "confirmation": "m4-local", "reason": "Aprovação institucional concluída.",
                })

            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(provision_concurrently, range(2)))
            self.assertEqual([False, True], sorted(
                result["data"]["replayed"] for result in results
            ))
            provisioned = next(result for result in results if not result["data"]["replayed"])
            organization = provisioned["data"]["organization"]
            organization_id = organization["organizationId"]
            self.assertEqual("SUSPENDED", organization["status"])
            listing = self.conn.execute(
                "select public_listing_status from courseplatform.organizations where organization_id = %s",
                (organization_id,),
            ).fetchone()[0]
            self.assertEqual("HIDDEN", listing)
            replay = platform.provision_organization(token, "ONB-M4", {
                "expectedUpdatedAt": request_stamp,
                "confirmation": "m4-local", "reason": "Aprovação institucional concluída.",
            })
            self.assertTrue(replay["data"]["replayed"])

            platform.assign_first_owner(token, organization_id, {
                "email": "owner-m4@example.test", "expectedUpdatedAt": organization["updatedAt"],
                "confirmation": "m4-local", "reason": "Responsável institucional verificado.",
            })
            initial_staff_access = self.conn.execute(
                """
                select count(*) from courseplatform.organization_memberships m
                join courseplatform.admins a on a.admin_id = m.admin_id
                where a.student_id = 'STU-M4-OWNER'
                  and m.organization_id = 'ORG-LMTWEBNAIRS'
                """
            ).fetchone()[0]
            self.assertEqual(0, initial_staff_access)
            owner_stamp = iso(self.conn.execute(
                "select updated_at from courseplatform.organizations where organization_id = %s",
                (organization_id,),
            ).fetchone()[0])
            activated = platform.change_organization_status(token, organization_id, {
                "status": "ACTIVE", "expectedUpdatedAt": owner_stamp,
                "confirmation": "m4-local", "reason": "Responsável validado e ativação aprovada.",
            })
            self.assertEqual("ACTIVE", activated["data"]["organization"]["status"])
            self.conn.execute(
                """
                insert into courseplatform.sessions
                  (session_token, subject_id, expires_at, organization_id)
                values ('SES-M4', 'STU-M4-OWNER', now() + interval '1 hour', %s)
                """,
                (organization_id,),
            )
            suspended = platform.change_organization_status(token, organization_id, {
                "status": "SUSPENDED",
                "expectedUpdatedAt": activated["data"]["organization"]["updatedAt"],
                "confirmation": "m4-local", "reason": "Suspensão operacional aprovada.",
            })
            self.assertEqual("SUSPENDED", suspended["data"]["organization"]["status"])
            reactivated = platform.change_organization_status(token, organization_id, {
                "status": "ACTIVE",
                "expectedUpdatedAt": suspended["data"]["organization"]["updatedAt"],
                "confirmation": "m4-local", "reason": "Reativação operacional autorizada.",
            })
            self.assertEqual("ACTIVE", reactivated["data"]["organization"]["status"])
            suspended_again = platform.change_organization_status(token, organization_id, {
                "status": "SUSPENDED",
                "expectedUpdatedAt": reactivated["data"]["organization"]["updatedAt"],
                "confirmation": "m4-local", "reason": "Encerramento operacional aprovado.",
            })
            archived = platform.change_organization_status(token, organization_id, {
                "status": "ARCHIVED",
                "expectedUpdatedAt": suspended_again["data"]["organization"]["updatedAt"],
                "confirmation": "m4-local", "reason": "Arquivo institucional autorizado.",
            })
            self.assertEqual("ARCHIVED", archived["data"]["organization"]["status"])
            with self.assertRaises(ApiError) as terminal:
                platform.change_organization_status(token, organization_id, {
                    "status": "ACTIVE",
                    "expectedUpdatedAt": archived["data"]["organization"]["updatedAt"],
                    "confirmation": "m4-local", "reason": "Tentativa de reversão do arquivo.",
                })
            self.assertEqual("INVALID_ORGANIZATION_TRANSITION", terminal.exception.code)

        session_active = self.conn.execute(
            "select active from courseplatform.sessions where session_token = 'SES-M4'"
        ).fetchone()[0]
        self.assertFalse(session_active)
        organization_count = self.conn.execute(
            "select count(*) from courseplatform.organizations where slug = 'm4-local'"
        ).fetchone()[0]
        self.assertEqual(1, organization_count)
        owner_still_exists = self.conn.execute(
            "select count(*) from courseplatform.students where student_id = 'STU-M4-OWNER'"
        ).fetchone()[0]
        self.assertEqual(1, owner_still_exists)

    def test_multi_tenant_foundation_backfills_without_recreating_identities(self):
        self._apply(migration_files())
        self.conn.execute(
            """
            insert into courseplatform.students (student_id, full_name, email, organization)
            values ('STU-TENANT', 'Tenant Student', 'tenant@example.test', 'Employer Profile');
            insert into courseplatform.courses (course_id, course_code, title)
            values ('COURSE-TENANT', 'TENANT', 'Tenant Course');
            """
        )

        student = self.conn.execute(
            "select student_id, organization from courseplatform.students where student_id = 'STU-TENANT'"
        ).fetchone()
        membership = self.conn.execute(
            """
            select organization_id, membership_role, status
            from courseplatform.organization_memberships
            where student_id = 'STU-TENANT'
            """
        ).fetchone()
        course_organization = self.conn.execute(
            "select organization_id from courseplatform.courses where course_id = 'COURSE-TENANT'"
        ).fetchone()[0]

        self.assertEqual(('STU-TENANT', 'Employer Profile'), student)
        self.assertEqual(('ORG-LMTWEBNAIRS', 'STUDENT', 'ACTIVE'), membership)
        self.assertEqual('ORG-LMTWEBNAIRS', course_organization)

        migration = MIGRATIONS / "20261004063506_add_multi_tenant_foundation.sql"
        self._apply([migration])
        membership_count = self.conn.execute(
            """
            select count(*)
            from courseplatform.organization_memberships
            where student_id = 'STU-TENANT'
              and organization_id = 'ORG-LMTWEBNAIRS'
              and membership_role = 'STUDENT'
            """
        ).fetchone()[0]
        self.assertEqual(1, membership_count)

    def test_previous_schema_upgrade_preserves_related_learning_records(self):
        files = migration_files()
        previous = [path for path in files if path.name.split("_", 1)[0] < UPGRADE_START]
        if self._runtime_roles_exist():
            previous = [path for path in previous if not path.name.startswith(RUNTIME_ROLE_VERSION)]
        upgrade = [path for path in files if path.name.split("_", 1)[0] >= UPGRADE_START]
        self._apply(previous)
        self.conn.execute(
            """
            insert into courseplatform.students (student_id, full_name, email)
            values ('STU-HISTORY', 'History Student', 'history@example.test');
            insert into courseplatform.courses (course_id, course_code, title)
            values ('COURSE-HISTORY', 'HISTORY', 'History Course');
            insert into courseplatform.enrollments (enrollment_id, student_id, course_id, progress_percent)
            values ('ENR-HISTORY', 'STU-HISTORY', 'COURSE-HISTORY', 75);
            """
        )
        self._apply(upgrade)
        row = self.conn.execute(
            """
            select s.student_id, e.progress_percent
            from courseplatform.students s
            join courseplatform.enrollments e on e.student_id = s.student_id
            where s.student_id = 'STU-HISTORY'
            """
        ).fetchone()
        self.assertEqual(("STU-HISTORY", 75), row)

        enrollment = self.conn.execute(
            """
            select offering_id, course_version_id
            from courseplatform.enrollments
            where enrollment_id = 'ENR-HISTORY'
            """
        ).fetchone()
        self.assertTrue(enrollment[0])
        self.assertTrue(enrollment[1])

    def test_same_student_can_join_two_offerings_without_changing_first_certificate(self):
        files = migration_files()
        self._apply(files)
        self.conn.execute(
            """
            insert into courseplatform.students (student_id, full_name, email)
            values ('STU-EDITION', 'Edition Student', 'edition@example.test');
            insert into courseplatform.courses (course_id, course_code, title, total_hours)
            values ('COURSE-EDITION', 'EDITION', 'Edition Course', 12);
            """
        )
        initial_version = self.conn.execute(
            """
            insert into courseplatform.course_versions
              (course_version_id, course_id, version_number, status, title, total_hours,
               passing_score, content_snapshot_json, published_at)
            values ('CRSV-EDITION-1', 'COURSE-EDITION', 1, 'PUBLISHED', 'Edition Course',
                    12, 60, '{"lessons": []}'::jsonb, now())
            returning course_version_id
            """
        ).fetchone()[0]
        self.conn.execute(
            """
            insert into courseplatform.course_offerings
              (offering_id, course_id, course_version_id, offering_code, name, status)
            values ('COFF-EDITION-1', 'COURSE-EDITION', %s, 'EDITION-001', 'Primeira edição', 'ACTIVE')
            """,
            (initial_version,),
        )
        self.conn.execute(
            """
            insert into courseplatform.enrollments
              (enrollment_id, student_id, course_id, course_version_id, offering_id,
               status, progress_percent, final_score)
            values ('ENR-EDITION-1', 'STU-EDITION', 'COURSE-EDITION', %s,
                    'COFF-EDITION-1', 'COMPLETED', 100, 88)
            """,
            (initial_version,),
        )
        self.conn.execute(
            """
            insert into courseplatform.certificates
              (certificate_id, student_id, course_id, enrollment_id, offering_id,
               course_version_id, certificate_number, verification_code, final_score)
            values ('CERT-EDITION-1', 'STU-EDITION', 'COURSE-EDITION', 'ENR-EDITION-1',
                    'COFF-EDITION-1', %s, 'LSS-TEST-1', 'LSSVERIFY1', 88)
            """,
            (initial_version,),
        )
        self.conn.execute(
            """
            insert into courseplatform.course_versions
              (course_version_id, course_id, version_number, status, title, total_hours,
               passing_score, content_snapshot_json, published_at)
            values ('CRSV-EDITION-2', 'COURSE-EDITION', 2, 'PUBLISHED', 'Edition Course v2',
                    20, 70, '{"lessons": []}'::jsonb, now());
            insert into courseplatform.course_offerings
              (offering_id, course_id, course_version_id, offering_code, name, status)
            values ('COFF-EDITION-2', 'COURSE-EDITION', 'CRSV-EDITION-2',
                    'EDITION-002', 'Segunda edição', 'OPEN');
            insert into courseplatform.enrollments
              (enrollment_id, student_id, course_id, course_version_id, offering_id,
               status, progress_percent)
            values ('ENR-EDITION-2', 'STU-EDITION', 'COURSE-EDITION', 'CRSV-EDITION-2',
                    'COFF-EDITION-2', 'ACTIVE', 0);
            """
        )
        rows = self.conn.execute(
            "select enrollment_id from courseplatform.enrollments where student_id = 'STU-EDITION' order by enrollment_id"
        ).fetchall()
        certificate = self.conn.execute(
            "select enrollment_id, course_version_id, final_score from courseplatform.certificates where certificate_id = 'CERT-EDITION-1'"
        ).fetchone()
        self.assertEqual([("ENR-EDITION-1",), ("ENR-EDITION-2",)], rows)
        self.assertEqual(("ENR-EDITION-1", "CRSV-EDITION-1", 88), certificate)

    def test_offering_enrollment_policy_is_additive_and_enforces_agreed_rules(self):
        files = migration_files()
        migration = next(path for path in files if path.name.startswith(ENROLLMENT_POLICY_VERSION))
        self._apply(files[:files.index(migration)])
        self.conn.execute(
            """
            insert into courseplatform.students (student_id, full_name, email)
            values ('STU-POLICY', 'Policy Student', 'policy@example.test');
            insert into courseplatform.courses (course_id, course_code, title)
            values ('COURSE-POLICY', 'POLICY', 'Policy Course');
            insert into courseplatform.course_versions
              (course_version_id, course_id, version_number, status, title,
               content_snapshot_json, published_at)
            values ('CRSV-POLICY', 'COURSE-POLICY', 1, 'PUBLISHED', 'Policy Course',
                    '{"lessons": []}'::jsonb, now());
            insert into courseplatform.course_offerings
              (offering_id, course_id, course_version_id, offering_code, name, status)
            values ('COFF-POLICY', 'COURSE-POLICY', 'CRSV-POLICY', 'POLICY-001', 'Turma', 'ACTIVE');
            insert into courseplatform.enrollments
              (enrollment_id, student_id, course_id, course_version_id, offering_id)
            values ('ENR-POLICY', 'STU-POLICY', 'COURSE-POLICY', 'CRSV-POLICY', 'COFF-POLICY');
            """
        )

        self._apply(files[files.index(migration):])
        self._apply([migration])

        self.assertEqual(
            (None, False, None, None),
            self.conn.execute(
                """select enrollment_policy, public_visible, price_kind, external_enrollment_url
                     from courseplatform.course_offerings where offering_id = 'COFF-POLICY'"""
            ).fetchone(),
        )
        self.assertEqual(
            ("STAFF",),
            self.conn.execute(
                "select enrollment_source from courseplatform.enrollments where enrollment_id = 'ENR-POLICY'"
            ).fetchone(),
        )

        columns = ("enrollment_policy", "public_visible", "enrollment_opens_at", "enrollment_closes_at",
                   "external_enrollment_url", "price_kind", "price_amount", "price_currency")
        update = ("update courseplatform.course_offerings set "
                  + ", ".join(f"{column} = %({column})s" for column in columns)
                  + " where offering_id = 'COFF-POLICY'")

        def save(**values):
            # A role da API tem de conseguir gravar os campos novos.
            with self.conn.transaction():
                self.conn.execute("set local role courseplatform_runtime")
                return self.conn.execute(
                    update, {**dict.fromkeys(columns), "public_visible": False, **values}
                ).rowcount

        url = "https://inscricoes.example.test/curso"
        paid = {"price_kind": "PAID", "price_amount": 2500, "price_currency": "MZN"}
        accepted = (
            {"enrollment_policy": "OPEN", "price_kind": "FREE", "public_visible": True},
            {"enrollment_policy": "INVITE_ONLY", "public_visible": True, **paid},
            {"enrollment_policy": "EXTERNAL", "external_enrollment_url": url, "public_visible": True, **paid},
            {"enrollment_policy": "INVITE_ONLY", "price_kind": "ON_REQUEST", "public_visible": True},
            {"enrollment_opens_at": "2027-02-01T00:00Z", "enrollment_closes_at": "2027-02-20T00:00Z"},
            {},
        )
        for values in accepted:
            with self.subTest(accepted=values):
                self.assertEqual(1, save(**values))

        rejected = (
            {"enrollment_policy": "OPEN", **paid},
            {"enrollment_policy": "OPEN", "price_kind": "ON_REQUEST"},
            {"enrollment_policy": "OPEN"},
            {"enrollment_policy": "WAITLIST", "price_kind": "FREE"},
            {"enrollment_policy": "EXTERNAL", "price_kind": "FREE"},
            {"enrollment_policy": "EXTERNAL", "external_enrollment_url": "http://example.test"},
            {"enrollment_policy": "EXTERNAL", "external_enrollment_url": "https://"},
            {"enrollment_policy": "INVITE_ONLY", "external_enrollment_url": url},
            {"external_enrollment_url": url},
            {"price_kind": "PAID"},
            {"price_kind": "PAID", "price_amount": 0, "price_currency": "MZN"},
            {"price_kind": "PAID", "price_amount": float("nan"), "price_currency": "MZN"},
            {"price_kind": "PAID", "price_amount": 2500},
            {"price_kind": "FREE", "price_amount": 2500, "price_currency": "MZN"},
            {"price_amount": 2500, "price_currency": "MZN"},
            {"public_visible": True},
            {"public_visible": True, "enrollment_policy": "INVITE_ONLY"},
            {"public_visible": True, "price_kind": "FREE"},
            {"enrollment_opens_at": "2027-02-20T00:00Z", "enrollment_closes_at": "2027-02-01T00:00Z"},
        )
        for values in rejected:
            with self.subTest(rejected=values), self.assertRaises(psycopg.errors.CheckViolation):
                save(**values)

        with self.assertRaises(psycopg.errors.CheckViolation):
            self.conn.execute(
                "update courseplatform.enrollments set enrollment_source = 'OTHER' where enrollment_id = 'ENR-POLICY'"
            )
        self.assertEqual(
            (int(ENROLLMENT_POLICY_VERSION),),
            self.conn.execute(
                "select version from courseplatform.schema_versions where component = 'enrollment'"
            ).fetchone(),
        )

    def test_published_version_and_enrolled_offering_are_immutable(self):
        self._apply(migration_files())
        self.conn.execute(
            """
            insert into courseplatform.students (student_id, full_name, email)
            values ('STU-LOCK', 'Lock Student', 'lock@example.test');
            insert into courseplatform.courses (course_id, course_code, title)
            values ('COURSE-LOCK', 'LOCK', 'Locked Course');
            insert into courseplatform.course_versions
              (course_version_id, course_id, version_number, status, title,
               content_snapshot_json, published_at)
            values ('CRSV-LOCK-1', 'COURSE-LOCK', 1, 'PUBLISHED', 'Locked Course',
                    '{"lessons": []}'::jsonb, now());
            insert into courseplatform.course_offerings
              (offering_id, course_id, course_version_id, offering_code, name, status)
            values ('COFF-LOCK-1', 'COURSE-LOCK', 'CRSV-LOCK-1', 'LOCK-001',
                    'Locked Offering', 'ACTIVE');
            insert into courseplatform.enrollments
              (enrollment_id, student_id, course_id, course_version_id, offering_id)
            values ('ENR-LOCK-1', 'STU-LOCK', 'COURSE-LOCK', 'CRSV-LOCK-1', 'COFF-LOCK-1');
            """
        )
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.conn.execute(
                "update courseplatform.course_versions set title = 'Alterado' where course_version_id = %s",
                ("CRSV-LOCK-1",),
            )
        self.conn.rollback()
        self.conn.execute(
            """
            insert into courseplatform.course_versions
              (course_version_id, course_id, version_number, status, title,
               content_snapshot_json, published_at)
            values ('CRSV-LOCK-2', 'COURSE-LOCK', 2, 'PUBLISHED', 'Locked Course v2',
                    '{"lessons": []}'::jsonb, now())
            """
        )
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.conn.execute(
                """
                update courseplatform.course_offerings
                set course_version_id = 'CRSV-LOCK-2'
                where offering_id = 'COFF-LOCK-1'
                """
            )


if __name__ == "__main__":
    unittest.main()
