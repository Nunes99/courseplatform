import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.courseplatform.app import app
from backend.courseplatform.contracts import ApiError
from backend.courseplatform.domains import catalog, editorial


class EditorialContractTests(unittest.TestCase):
    def test_only_explicit_reviewed_draft_can_be_published(self):
        self.assertEqual("IN_REVIEW", editorial.next_status("DRAFT", "SUBMIT"))
        self.assertEqual("PUBLISHED", editorial.next_status("IN_REVIEW", "PUBLISH"))
        self.assertEqual("WITHDRAWN", editorial.next_status("PUBLISHED", "WITHDRAW"))
        self.assertEqual("DRAFT", editorial.next_status("WITHDRAWN", "REOPEN"))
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
        self.assertIn("/api/v1/catalog/entries", paths)
        self.assertIn("/api/v1/catalog/institutions/{organization_slug}/entries/{entry_slug}", paths)

    def test_public_page_is_cacheable_but_revalidated_after_withdrawal(self):
        client = TestClient(app)
        published = {"success": True, "data": {"entries": [{"slug": "curso-a", "title": "Curso A"}], "nextCursor": None}}
        withdrawn = {"success": True, "data": {"entries": [], "nextCursor": None}}
        with patch.object(editorial, "list_public_entries", side_effect=[published, published, withdrawn]):
            first = client.get("/api/v1/catalog/entries")
            self.assertEqual(200, first.status_code)
            self.assertIn("must-revalidate", first.headers["cache-control"])
            etag = first.headers["etag"]
            unchanged = client.get("/api/v1/catalog/entries", headers={"If-None-Match": etag})
            self.assertEqual(304, unchanged.status_code)
            changed = client.get("/api/v1/catalog/entries", headers={"If-None-Match": etag})
            self.assertEqual(200, changed.status_code)
            self.assertEqual([], changed.json()["data"]["entries"])
            self.assertNotEqual(etag, changed.headers["etag"])

    def test_old_slug_redirect_is_revalidated(self):
        with patch.object(editorial, "get_public_entry", return_value={
            "success": True, "data": {"redirectSlug": "curso-novo"}
        }):
            response = TestClient(app).get(
                "/api/v1/catalog/institutions/instituicao/entries/curso-antigo",
                follow_redirects=False,
            )
        self.assertEqual(308, response.status_code)
        self.assertEqual("/api/v1/catalog/institutions/instituicao/entries/curso-novo",
                         response.headers["location"])
        self.assertIn("must-revalidate", response.headers["cache-control"])

    def test_legacy_public_course_never_exposes_lessons(self):
        runtime = SimpleNamespace(
            fetch_one=lambda _query, _params: {"published_snapshot_json": {"title": "Curso A", "slug": "curso-a"}},
            get_settings=lambda: SimpleNamespace(default_course_id="COURSE-A"),
            success=lambda data: {"success": True, "data": data},
        )
        result = catalog.public_course_config_action({"courseId": "COURSE-A"}, runtime=runtime)
        self.assertEqual([], result["data"]["lessons"])
        self.assertEqual({"title": "Curso A", "slug": "curso-a"}, result["data"]["course"])

    def test_public_cursor_rejects_malformed_input(self):
        with self.assertRaises(ApiError):
            editorial._decode_public_cursor("!!!")
        encoded = editorial._public_cursor("institution-a", "curso-a")
        self.assertEqual(("institution-a", "curso-a"), editorial._decode_public_cursor(encoded))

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
