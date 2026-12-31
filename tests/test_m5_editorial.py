import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.courseplatform.app import app
from backend.courseplatform import actions
from backend.courseplatform.contracts import ApiError
from backend.courseplatform.domains import catalog, editorial
from backend.courseplatform.api.editorial import CreateEntryRequest, UpdateEntryRequest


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
            {"slug": "curso-teste", "draft_json": {"summary": "Resumo", "language": "pt",
                                                 "learningOutcomes": "Planear operações",
                                                 "programOverview": "Módulo 1 | Introdução"}},
            {"title": "Curso", "course_id": "COURSE-SECRET", "email": "private@example.test"},
            {"version_number": 2, "title": "Versão", "description": "Descrição", "total_hours": 12,
             "content_snapshot_json": {"lessons": [{"answers": ["segredo"]}]}},
            {"slug": "instituicao", "display_name": "Instituição", "contact_email": "secret@example.test"},
        )
        self.assertEqual("Versão", snapshot["title"])
        self.assertEqual("Resumo", snapshot["summary"])
        self.assertEqual("Planear operações", snapshot["learningOutcomes"])
        self.assertEqual("Módulo 1 | Introdução", snapshot["programOverview"])
        self.assertNotIn("COURSE-SECRET", str(snapshot))
        self.assertNotIn("secret@example.test", str(snapshot))
        self.assertNotIn("lessons", str(snapshot))

    def test_public_editorial_area_and_access_are_validated(self):
        create = CreateEntryRequest.model_validate({"courseId": "COURSE-A", "courseVersionId": "VERSION-A",
                                                    "slug": "curso-a", "area": "Logística", "accessType": "FREE"})
        update = UpdateEntryRequest.model_validate({"expectedUpdatedAt": "2026-01-01",
                                                    "area": "Gestão", "accessType": "PAID"})
        self.assertEqual("Logística", create.action_payload()["area"])
        self.assertEqual("FREE", create.action_payload()["accessType"])
        self.assertEqual("PAID", update.action_payload()["accessType"])
        self.assertEqual("Módulo 1", CreateEntryRequest.model_validate({
            "courseId": "COURSE-A", "courseVersionId": "VERSION-A", "slug": "curso-a",
            "programOverview": "Módulo 1"}).action_payload()["programOverview"])
        self.assertEqual("Logística", editorial._draft({"area": "Logística"})["area"])
        self.assertEqual("FREE", editorial._draft({"accessType": "FREE"})["accessType"])
        for field in ({"area": "Outro"}, {"accessType": "UNPAID"}):
            with self.assertRaises(ApiError):
                editorial._draft(field)
        for field in ({"area": "Outro"}, {"access_type": "UNPAID"}, {"start_month": "2026-99"}):
            with self.assertRaises(ApiError):
                editorial.search_public_entries(**field)

    def test_paid_course_cannot_use_free_enrollment_endpoint(self):
        class FakeResult:
            def __init__(self, value):
                self.value = value

            def fetchone(self):
                return self.value

        class FakeConnection:
            def execute(self, query, params=()):
                if "schema_versions" in query:
                    return FakeResult({"version": editorial.EDITORIAL_VERSION})
                return FakeResult({"course_id": "COURSE-A", "course_version_id": "VERSION-A",
                                   "organization_id": "ORG-A", "published_snapshot_json": {"accessType": "PAID"}})

        @contextmanager
        def fake_connection():
            yield FakeConnection()

        with patch.object(editorial, "connection", fake_connection), patch.object(
            actions, "student_context_with_conn", return_value=(
                {"organization_id": "ORG-A"}, {"student_id": "STUDENT-A", "email_verified_at": "2026-01-01"}
            )
        ):
            with self.assertRaises(ApiError) as error:
                editorial.enroll_free_entry("token", "instituicao", "curso-a", "OFFER-A")
        self.assertEqual("PUBLIC_ENROLLMENT_UNAVAILABLE", error.exception.code)

    def test_cross_institution_enrollment_needs_confirmation(self):
        class FakeResult:
            def __init__(self, value):
                self.value = value

            def fetchone(self):
                return self.value

        class FakeConnection:
            def execute(self, query, params=()):
                if "schema_versions" in query:
                    return FakeResult({"version": editorial.EDITORIAL_VERSION})
                return FakeResult({"course_id": "COURSE-B", "course_version_id": "VERSION-B",
                                   "organization_id": "ORG-B", "published_snapshot_json": {"accessType": "FREE"}})

        @contextmanager
        def fake_connection():
            yield FakeConnection()

        with patch.object(editorial, "connection", fake_connection), patch.object(
            actions, "student_context_with_conn", return_value=(
                {"organization_id": "ORG-A"}, {"student_id": "STUDENT-A", "email_verified_at": "2026-01-01"}
            )
        ):
            with self.assertRaises(ApiError) as error:
                editorial.enroll_free_entry("token", "instituicao-b", "curso-b", "OFFER-B")
        self.assertEqual("ORGANIZATION_ASSOCIATION_CONFIRMATION_REQUIRED", error.exception.code)

    def test_editorial_routes_are_typed_and_separate_from_public_catalog(self):
        paths = TestClient(app).get("/openapi.json").json()["paths"]
        self.assertIn("/api/v1/admin/catalog-entries", paths)
        self.assertIn("/api/v1/admin/catalog-entries/{entry_id}/preview", paths)
        self.assertIn("/api/v1/admin/catalog-entries/{entry_id}/transitions", paths)
        self.assertIn("/api/v1/catalog/entries", paths)
        self.assertIn("/api/v1/catalog/areas", paths)
        self.assertIn("/api/v1/catalog/institutions/{organization_slug}/entries/{entry_slug}/enroll", paths)
        self.assertIn("/api/v1/catalog/institutions/{organization_slug}/entries/{entry_slug}", paths)

    def test_public_home_and_login_have_distinct_routes(self):
        client = TestClient(app)
        home = client.get("/")
        login = client.get("/entrar")
        self.assertEqual(200, home.status_code)
        self.assertEqual(200, login.status_code)
        self.assertIn("Encontre o curso certo", home.text)
        self.assertIn('id="app"', login.text)
        self.assertNotIn('id="app"', home.text)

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

    def test_search_cursor_is_bound_to_filters_and_publication_rules(self):
        class FakeResult:
            def fetchall(self):
                return [
                    {"organization_slug": "instituicao", "entry_slug": slug,
                     "published_snapshot_json": {"slug": slug}, "title_sort": slug,
                     "published_at": "2026-01-01T00:00:00Z", "relevance_score": 1}
                    for slug in ("curso-a", "curso-b")
                ]

            def fetchone(self):
                return {"version": editorial.EDITORIAL_VERSION}

        class FakeConnection:
            def __init__(self):
                self.queries = []

            def execute(self, query, params=()):
                self.queries.append((query, params))
                return FakeResult()

        fake = FakeConnection()

        @contextmanager
        def fake_connection():
            yield fake

        with patch.object(editorial, "connection", fake_connection):
            first = editorial.search_public_entries(limit=1, query="curso", language="pt",
                                                   sort="name")["data"]
            self.assertEqual(["curso-a"], [item["slug"] for item in first["entries"]])
            self.assertTrue(first["nextCursor"])
            editorial.search_public_entries(limit=1, cursor=first["nextCursor"],
                                            query="curso", language="pt", sort="name")
            with self.assertRaises(ApiError) as changed:
                editorial.search_public_entries(limit=1, cursor=first["nextCursor"],
                                                query="outro", language="pt", sort="name")
            self.assertEqual("CATALOG_CURSOR_INVALID", changed.exception.code)
        sql, params = next((sql, params) for sql, params in fake.queries
                           if "from visible where" in sql)
        self.assertIn("e.status = 'PUBLISHED'", sql)
        self.assertIn("o.public_listing_status = 'PUBLISHED'", sql)
        self.assertIn("published_snapshot_json->>'organizationName'", sql)
        self.assertNotIn("o.display_name", sql)
        self.assertIn("(title_sort, organization_slug, entry_slug) >", sql)
        self.assertEqual(["curso-a", "instituicao", "curso-a"], params[-4:-1])

    def test_search_filters_validate_bounds_and_api_contract(self):
        for filters in ({"limit": 0}, {"sort": "private"}, {"min_hours": 20, "max_hours": 10},
                        {"query": "x" * 101}, {"min_hours": float("nan")}):
            with self.subTest(filters=filters), self.assertRaises(ApiError):
                editorial.search_public_entries(**filters)
        client = TestClient(app)
        invalid = client.get("/api/v1/catalog/entries?sort=private")
        self.assertEqual(422, invalid.status_code)
        with patch.object(editorial, "search_public_entries", return_value={
            "success": True, "data": {"entries": [], "nextCursor": None}
        }) as search:
            response = client.get("/api/v1/catalog/entries?q=curso&language=pt&minHours=2&sort=relevance")
        self.assertEqual(200, response.status_code)
        search.assert_called_once_with(24, "", "", "curso", "pt", "", "", "", "", 2.0, None, "relevance")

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
