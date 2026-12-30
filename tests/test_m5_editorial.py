import unittest
from contextlib import contextmanager
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.courseplatform.app import app
from backend.courseplatform.contracts import ApiError
from backend.courseplatform.domains import editorial


class EditorialContractTests(unittest.TestCase):
    def test_only_explicit_reviewed_draft_can_be_published(self):
        self.assertEqual("IN_REVIEW", editorial.next_status("DRAFT", "SUBMIT"))
        self.assertEqual("PUBLISHED", editorial.next_status("IN_REVIEW", "PUBLISH"))
        self.assertEqual("WITHDRAWN", editorial.next_status("PUBLISHED", "WITHDRAW"))
        with self.assertRaises(ApiError):
            editorial.next_status("DRAFT", "PUBLISH")
        with self.assertRaises(ApiError):
            editorial.next_status("WITHDRAWN", "PUBLISH")

    def test_public_snapshot_has_no_internal_ids_or_lesson_content(self):
        snapshot = editorial.public_snapshot(
            {"slug": "curso-teste", "draft_json": {"summary": "Resumo", "language": "pt"}},
            {"title": "Curso", "course_id": "COURSE-SECRET", "email": "private@example.test"},
            {"version_number": 2, "title": "Versão", "description": "Descrição", "total_hours": 12,
             "content_snapshot_json": {"lessons": [{"answers": ["segredo"]}]}},
            {"slug": "instituicao", "display_name": "Instituição", "contact_email": "secret@example.test"},
        )
        self.assertEqual("Versão", snapshot["title"])
        self.assertEqual("Resumo", snapshot["summary"])
        self.assertNotIn("COURSE-SECRET", str(snapshot))
        self.assertNotIn("secret@example.test", str(snapshot))
        self.assertNotIn("lessons", str(snapshot))

    def test_editorial_routes_are_typed_and_separate_from_public_catalog(self):
        paths = TestClient(app).get("/openapi.json").json()["paths"]
        self.assertIn("/api/v1/admin/catalog-entries", paths)
        self.assertIn("/api/v1/admin/catalog-entries/{entry_id}/preview", paths)
        self.assertIn("/api/v1/admin/catalog-entries/{entry_id}/transitions", paths)

    def test_editorial_write_requires_admin_session_and_valid_transition(self):
        client = TestClient(app)
        missing_session = client.post("/api/v1/admin/catalog-entries", json={
            "courseId": "COURSE-A", "courseVersionId": "VERSION-A", "slug": "curso-a"
        })
        self.assertEqual(422, missing_session.status_code)
        invalid_action = client.post(
            "/api/v1/admin/catalog-entries/CAT-A/transitions",
            headers={"X-Admin-Token": "session"},
            json={"action": "PUBLISH_DIRECTLY", "expectedUpdatedAt": "2026-01-01T00:00:00Z"},
        )
        self.assertEqual(422, invalid_action.status_code)

    def test_create_rejects_slug_reserved_by_redirect_in_same_institution(self):
        class FakeResult:
            def __init__(self, value):
                self.value = value

            def fetchone(self):
                return self.value

        class FakeConnection:
            def __init__(self):
                self.queries = []

            def execute(self, query, params=()):
                self.queries.append((query, params))
                if "catalog_slug_redirects" in query:
                    return FakeResult({"entry_id": "CAT-OLD"})
                if "from courseplatform.courses" in query:
                    return FakeResult({"course_id": "COURSE-A"})
                if "schema_versions" in query:
                    return FakeResult({"version": editorial.EDITORIAL_VERSION})
                raise AssertionError("Uma entrada não deve ser criada com slug reservado.")

        fake = FakeConnection()

        @contextmanager
        def fake_connection():
            yield fake

        with patch.object(editorial, "connection", fake_connection), patch.object(
            editorial, "_admin", return_value=({"admin_id": "ADMIN-A"}, "ORG-A")
        ):
            with self.assertRaises(ApiError) as rejected:
                editorial.create_entry("token", {
                    "courseId": "COURSE-A", "courseVersionId": "VERSION-A",
                    "slug": "slug-antigo", "summary": "Resumo",
                })
        self.assertEqual("CATALOG_SLUG_UNAVAILABLE", rejected.exception.code)
        self.assertTrue(all(params[0] == "ORG-A" for query, params in fake.queries
                            if "from courseplatform.courses" in query or "catalog_slug_redirects" in query))


if __name__ == "__main__":
    unittest.main()
