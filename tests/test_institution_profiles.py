import base64
import json
import unittest
from unittest.mock import patch

import psycopg
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from backend.courseplatform import actions, db
from backend.courseplatform.app import app
from backend.courseplatform.contracts import ApiError
from backend.courseplatform.domains import institutions
from backend.courseplatform.security import hash_secret
from tests import test_migration_postgres_integration as postgres


PNG = b"\x89PNG\r\n\x1a\n" + b"logo-"
LEGACY = "ORG-LMTWEBNAIRS"
PROFILE = "/api/v1/admin/institution-profile"


def png(name: str) -> tuple[bytes, str]:
    content = PNG + name.encode()
    return content, "data:image/png;base64," + base64.b64encode(content).decode()


class InstitutionProfileValidationTests(unittest.TestCase):
    def test_website_must_be_plain_https(self):
        for value in ("http://a.test", "javascript:alert(1)", "https://", "https://u:p@a.test", "https://a b.test"):
            with self.subTest(value), self.assertRaises(ApiError):
                institutions._validated_profile({"websiteUrl": value})
        self.assertEqual("https://a.test", institutions._validated_profile({"websiteUrl": "https://a.test"})["websiteUrl"])

    def test_invalid_cursors_are_rejected(self):
        for value in ("***", "e30", base64.urlsafe_b64encode(b'["a"]').decode().rstrip("=")):
            with self.subTest(value), self.assertRaises(ApiError):
                institutions._decode_cursor(value)

    def test_request_cannot_name_an_institution_or_identity_fields(self):
        client = TestClient(app)
        for field in ("organizationId", "displayName", "logoUrl", "listingStatus"):
            with self.subTest(field):
                response = client.patch(PROFILE, headers={"X-Admin-Token": "t"},
                                        json={"expectedUpdatedAt": "x", field: "ORG-B"})
                self.assertEqual(422, response.status_code)


@unittest.skipUnless(postgres.TEST_DATABASE_URL, "COURSEPLATFORM_TEST_DATABASE_URL não configurada")
class InstitutionProfileIsolationTests(unittest.TestCase):
    """Real sessions and requests, executed with the least-privileged API role."""

    @classmethod
    def setUpClass(cls):
        postgres.PostgresMigrationIntegrationTests.setUpClass()

    def setUp(self):
        self.schema = postgres.PostgresMigrationIntegrationTests()
        self.schema.setUp()
        self.addCleanup(self.schema.tearDown)
        self.schema._apply(postgres.migration_files())
        self.conn = self.schema.conn
        self.conn.execute("""
            insert into courseplatform.organizations (organization_id, slug, display_name, status)
            values ('ORG-B', 'escola-b', 'Escola B', 'ACTIVE'), ('ORG-C', 'escola-c', 'Escola C', 'SUSPENDED');
            update courseplatform.organizations set public_listing_status = 'PUBLISHED'
             where organization_id = 'ORG-C';
            update courseplatform.organizations set public_listing_status = 'HIDDEN'
             where organization_id = 'ORG-LMTWEBNAIRS';
            insert into courseplatform.courses (course_id, course_code, title, organization_id)
            values ('COURSE-A', 'A', 'Curso A', 'ORG-LMTWEBNAIRS'), ('COURSE-B', 'B', 'Curso B', 'ORG-B');
        """)
        for key, organization, role in (("a", LEGACY, "OWNER"), ("b", "ORG-B", "ADMIN"),
                                        ("reviewer", "ORG-B", "REVIEWER")):
            self._admin_session(key, organization, role)

        def connect():
            conn = psycopg.connect(postgres.TEST_DATABASE_URL, row_factory=dict_row, autocommit=True)
            conn.execute("set role courseplatform_runtime")
            conn.autocommit = False
            return conn

        for target in (patch.object(db, "_connect", side_effect=connect),
                       patch.object(actions, "require_application_schema")):
            target.start()
            self.addCleanup(target.stop)
        self.client = TestClient(app)

    def _admin_session(self, key, organization, role):
        self.conn.execute(
            """insert into courseplatform.admins (admin_id, full_name, email, role, status)
               values (%s, %s, %s, %s, 'ACTIVE')""",
            (f"ADMIN-{key}", key, f"{key}@example.test", role))
        self.conn.execute(
            """insert into courseplatform.organization_memberships
                 (membership_id, organization_id, admin_id, membership_role, status)
               values (%s, %s, %s, %s, 'ACTIVE') on conflict do nothing""",
            (f"MEM-{key}", organization, f"ADMIN-{key}", role))
        self.conn.execute(
            """insert into courseplatform.sessions
                 (session_token, subject_id, organization_id, expires_at, active)
               values (%s, %s, %s, now() + interval '1 hour', true)""",
            (hash_secret(f"token-{key}"), f"ADMIN:ADMIN-{key}", organization))

    def _call(self, method, path, key, payload=None):
        return self.client.request(method, path, headers={"X-Admin-Token": f"token-{key}"}, json=payload)

    def _profile(self, key):
        response = self._call("GET", PROFILE, key)
        self.assertEqual(200, response.status_code, response.text)
        return response.json()["data"]["profile"]

    def _save(self, key, **values):
        response = self._call("PATCH", PROFILE, key,
                              {**values, "expectedUpdatedAt": self._profile(key)["updatedAt"]})
        self.assertEqual(200, response.status_code, response.text)

    def _listing(self, key, action):
        return self._call("POST", PROFILE + "/listing", key,
                          {"action": action, "expectedUpdatedAt": self._profile(key)["updatedAt"]})

    def _directory(self, **params):
        response = self.client.get("/api/v1/catalog/institutions", params=params)
        self.assertEqual(200, response.status_code, response.text)
        return response.json()["data"]

    def test_profile_changes_stay_inside_the_session_institution(self):
        self._save("a", description="Descrição A")
        self._save("b", headline="Frase B", description="Descrição B", websiteUrl="https://b.example.test")
        self.assertEqual("Descrição A", self._profile("a")["description"])
        self.assertEqual("Descrição B", self._profile("b")["description"])
        self.assertEqual("escola-b", self._profile("b")["slug"])
        logged = self.conn.execute(
            "select organization_id, entity_id from courseplatform.audit_log "
            "where action = 'INSTITUTION_PROFILE_UPDATED' order by organization_id").fetchall()
        self.assertEqual([("ORG-B", "ORG-B"), (LEGACY, LEGACY)], logged)

    def test_reviewers_and_anonymous_users_cannot_manage_the_profile(self):
        self.assertEqual(403, self._call("GET", PROFILE, "reviewer").status_code)
        self.assertEqual(403, self._call("PATCH", PROFILE, "reviewer",
                                         {"expectedUpdatedAt": "x"}).status_code)
        self.assertEqual(401, self._call("GET", PROFILE, "unknown").status_code)
        self.assertEqual(422, self.client.get(PROFILE).status_code)

    def test_stale_edits_are_rejected(self):
        before = self._profile("b")["updatedAt"]
        self._save("b", description="Primeira")
        response = self._call("PATCH", PROFILE, "b", {"description": "Segunda", "expectedUpdatedAt": before})
        self.assertEqual(409, response.status_code)
        self.assertEqual("Primeira", self._profile("b")["description"])

    def test_directory_shows_only_published_active_institutions(self):
        self.assertEqual([], self._directory()["institutions"])
        self.assertEqual("INSTITUTION_PROFILE_INCOMPLETE",
                         self._listing("b", "PUBLISH").json()["error"]["code"])
        self._save("b", headline="Frase B", description="Descrição B")
        self.assertEqual([], self._directory()["institutions"])
        self.assertEqual(200, self._listing("b", "PUBLISH").status_code)

        listed = self._directory()["institutions"]
        self.assertEqual(["escola-b"], [item["slug"] for item in listed])
        self.assertEqual({"slug", "displayName", "headline", "description", "websiteUrl", "logoUrl",
                          "courseCount"}, set(listed[0]))
        self.assertEqual("HIDDEN", self._profile("a")["listingStatus"])
        self.assertEqual(200, self.client.get("/api/v1/catalog/institutions/escola-b").status_code)

        blank = self._call("PATCH", PROFILE, "b", {"expectedUpdatedAt": self._profile("b")["updatedAt"]})
        self.assertEqual("INSTITUTION_PROFILE_INCOMPLETE", blank.json()["error"]["code"])
        self.assertEqual(200, self._listing("b", "HIDE").status_code)
        self.assertEqual([], self._directory()["institutions"])
        self.assertEqual(404, self.client.get("/api/v1/catalog/institutions/escola-b").status_code)

    def test_directory_searches_and_pages_in_order(self):
        for key in ("a", "b"):
            self._save(key, description="Descrição")
            self._listing(key, "PUBLISH")
        first = self._directory(limit=1)
        second = self._directory(limit=1, cursor=first["nextCursor"])
        self.assertEqual({"escola-b", "lmtwebnairs"},
                         {first["institutions"][0]["slug"], second["institutions"][0]["slug"]})
        self.assertIsNone(second["nextCursor"])
        self.assertEqual(["escola-b"], [item["slug"] for item in self._directory(q="ESCOLA")["institutions"]])
        self.assertEqual([], self._directory(q="%")["institutions"])

    def test_logo_and_videos_belong_to_one_institution(self):
        legacy_bytes, legacy_logo = png("legacy")
        self.conn.execute(
            "insert into courseplatform.settings (key, value) values ('MEDIA_CONFIG', %s)",
            (json.dumps({"logoUrl": legacy_logo, "videos": [{"id": "VIDEO-A"}]}),))

        def media(key):
            result = actions.dispatch("adminGetMediaConfig", {"adminToken": f"token-{key}"})
            return result["data"]["mediaConfig"]

        self.assertEqual({"logoUrl": "", "videos": []}, media("b"))
        self.assertEqual(legacy_logo, media("a")["logoUrl"])

        logo_bytes, logo = png("b")
        # The default course belongs to A and must not block or redirect B's upload.
        actions.dispatch("adminUploadBrandLogo", {"adminToken": "token-b", "courseId": "COURSE-A",
                         "fileName": "b.png", "mimeType": "image/png", "dataUrl": logo})
        self.assertEqual({"logoUrl": logo, "videos": []}, media("b"))
        self.assertEqual({"logoUrl": legacy_logo, "videos": [{"id": "VIDEO-A"}]}, media("a"))
        actions.dispatch("adminSaveMediaConfig", {"adminToken": "token-b", "mediaConfig": {
            "logoUrl": logo, "videos": [{"id": "VIDEO-B"}]}})
        self.assertEqual([{"id": "VIDEO-A"}], media("a")["videos"])
        for course, expected in (("COURSE-A", legacy_logo), ("COURSE-B", "")):
            public = actions.dispatch("publicMediaConfig", {"courseId": course})["data"]["mediaConfig"]
            self.assertEqual({"logoUrl": expected, "videos": []}, public)

        path = "/api/v1/catalog/institutions/escola-b/logo"
        self.assertEqual(404, self.client.get(path).status_code)
        for key in ("a", "b"):
            self._save(key, description="Descrição")
            self._listing(key, "PUBLISH")
        public = actions.dispatch("publicMediaConfig", {"courseId": "COURSE-B"})["data"]["mediaConfig"]
        self.assertEqual({"logoUrl": logo, "videos": []}, public)
        response = self.client.get(path)
        self.assertEqual((200, "image/png", logo_bytes),
                         (response.status_code, response.headers["content-type"], response.content))
        self.assertEqual("nosniff", response.headers["x-content-type-options"])
        self.assertEqual(304, self.client.get(path, headers={"If-None-Match": response.headers["etag"]}).status_code)
        self.assertEqual(legacy_bytes, self.client.get("/api/v1/catalog/institutions/lmtwebnairs/logo").content)
        self.assertEqual({"escola-b": path, "lmtwebnairs": "/api/v1/catalog/institutions/lmtwebnairs/logo"},
                         {item["slug"]: item["logoUrl"] for item in self._directory()["institutions"]})
        profile = self.client.get("/api/v1/catalog/institutions/escola-b").json()["data"]["institution"]
        self.assertEqual(path, profile["logoUrl"])
        self._listing("b", "HIDE")
        self.assertEqual(404, self.client.get(path).status_code)

    def test_runtime_role_cannot_change_identity_or_lifecycle(self):
        with psycopg.connect(postgres.TEST_DATABASE_URL, autocommit=True) as conn:
            conn.execute("set role courseplatform_runtime")
            for column in ("status", "slug", "display_name", "settings_json"):
                with self.subTest(column), self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(f"update courseplatform.organizations set {column} = {column}")


if __name__ == "__main__":
    unittest.main()
