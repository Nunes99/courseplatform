import inspect
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.courseplatform.app import app
from backend.courseplatform.contracts import ApiError
from backend.courseplatform.domains import platform


ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "supabase" / "migrations" / "20261012120000_add_platform_onboarding_foundation.sql"
COMPLETION_MIGRATION = ROOT / "supabase" / "migrations" / "20261013090000_complete_m4_platform_management.sql"


class M4MigrationContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = MIGRATION.read_text(encoding="utf-8").lower()

    def test_global_identity_and_sessions_are_separate_from_tenant_admin(self):
        self.assertIn("create table if not exists courseplatform.platform_operators", self.sql)
        self.assertIn("create table if not exists courseplatform.platform_sessions", self.sql)
        self.assertIn("student_id text not null unique", self.sql)
        self.assertNotIn("insert into courseplatform.platform_operators", self.sql)

    def test_onboarding_cannot_provision_an_organization_in_this_phase(self):
        self.assertIn("organization_onboarding_not_provisioned_check", self.sql)
        self.assertIn("check (provisioned_organization_id is null)", self.sql)
        self.assertNotIn("insert into courseplatform.organizations\n", self.sql)
        self.assertIn("'ready_for_provisioning'", self.sql)

    def test_client_roles_have_no_direct_access(self):
        self.assertIn("from public, anon, authenticated", self.sql)
        self.assertIn("enable row level security", self.sql)
        self.assertIn("values ('application', 20261012120000, now())", self.sql)

    def test_completion_migration_preserves_data_and_requires_explicit_provisioning(self):
        sql = COMPLETION_MIGRATION.read_text(encoding="utf-8").lower()
        self.assertIn("'provisioned'", sql)
        self.assertIn("organization_onboarding_provisioned_consistency_check", sql)
        self.assertIn("uq_onboarding_provisioned_organization", sql)
        self.assertIn("default_membership_exempt boolean not null default false", sql)
        self.assertIn("if new.default_membership_exempt then", sql)
        self.assertNotIn("insert into courseplatform.organizations", sql)
        self.assertIn("values ('application', 20261013090000, now())", sql)


class M4DomainContractTests(unittest.TestCase):
    def test_review_transitions_cannot_provision_by_themselves(self):
        self.assertIn(
            "READY_FOR_PROVISIONING",
            platform.ONBOARDING_TRANSITIONS["UNDER_REVIEW"],
        )
        self.assertNotIn("ACTIVE", platform.ONBOARDING_STATUSES)
        self.assertIn("PROVISIONED", platform.ONBOARDING_STATUSES)
        self.assertNotIn("PROVISIONED", platform.ONBOARDING_TRANSITIONS["READY_FOR_PROVISIONING"])
        self.assertEqual(frozenset(), platform.ONBOARDING_TRANSITIONS["PROVISIONED"])

    def test_only_global_write_roles_can_review_requests(self):
        self.assertEqual(
            {"GLOBAL_OWNER", "PLATFORM_ADMIN"},
            set(platform.PLATFORM_WRITE_ROLES),
        )
        source = inspect.getsource(platform.update_onboarding_request)
        self.assertIn("PLATFORM_WRITE_ROLES", source)
        self.assertIn("for update", source.lower())
        self.assertIn("ONBOARDING_STATUS_CHANGED", source)

    def test_dashboard_does_not_query_academic_rows(self):
        source = inspect.getsource(platform.platform_dashboard).lower()
        self.assertIn("courseplatform.organizations", source)
        self.assertIn("organization_onboarding_requests", source)
        self.assertNotIn("courseplatform.attempts", source)
        self.assertNotIn("courseplatform.answers", source)
        self.assertNotIn("courseplatform.lesson_progress", source)

    def test_readiness_requires_complete_checklist_and_slug_confirmation(self):
        current = {
            "status": "UNDER_REVIEW",
            "requested_slug": "instituicao-teste",
            "updated_at": datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc),
        }
        payload = {
            "status": "READY_FOR_PROVISIONING",
            "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
            "readinessConfirmation": "instituicao-teste",
            "reviewChecklist": {
                key: True for key in platform.ONBOARDING_REVIEW_CHECKS
            },
        }
        status, checklist = platform._validate_onboarding_review(current, payload)
        self.assertEqual("READY_FOR_PROVISIONING", status)
        self.assertTrue(all(checklist.values()))

        with self.assertRaises(ApiError) as incomplete:
            platform._validate_onboarding_review(
                current,
                {**payload, "reviewChecklist": {}},
            )
        self.assertEqual("ONBOARDING_CHECKLIST_INCOMPLETE", incomplete.exception.code)

        with self.assertRaises(ApiError) as unconfirmed:
            platform._validate_onboarding_review(
                current,
                {**payload, "readinessConfirmation": "outro-slug"},
            )
        self.assertEqual("ONBOARDING_CONFIRMATION_REQUIRED", unconfirmed.exception.code)

    def test_sensitive_decisions_require_notes_and_detect_stale_writes(self):
        current = {
            "status": "UNDER_REVIEW",
            "requested_slug": "instituicao-teste",
            "updated_at": datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc),
        }
        with self.assertRaises(ApiError) as missing_notes:
            platform._validate_onboarding_review(
                current,
                {"status": "REJECTED", "reviewNotes": "curta"},
            )
        self.assertEqual("ONBOARDING_REVIEW_NOTES_REQUIRED", missing_notes.exception.code)

        with self.assertRaises(ApiError) as stale:
            platform._validate_onboarding_review(
                current,
                {
                    "status": "UNDER_REVIEW",
                    "expectedUpdatedAt": "2026-10-12T12:01:00+00:00",
                },
            )
        self.assertEqual("ONBOARDING_REQUEST_CHANGED", stale.exception.code)


class M4TypedRouteTests(unittest.TestCase):
    client = TestClient(app)

    def test_openapi_exposes_global_routes_separately(self):
        paths = self.client.get("/openapi.json").json()["paths"]
        self.assertIn("/api/v1/platform/auth/sessions", paths)
        self.assertIn("/api/v1/platform/auth/sessions/current", paths)
        self.assertIn("/api/v1/platform/onboarding-requests", paths)
        self.assertIn("/api/v1/platform/dashboard", paths)
        self.assertIn("/api/v1/platform/onboarding-requests/{request_id}", paths)

    def test_platform_login_uses_dedicated_domain(self):
        result = {
            "success": True,
            "data": {
                "platformToken": "token",
                "expiresAt": "2026-10-12T12:00:00+00:00",
                "operator": {"operatorId": "POP-1"},
            },
        }
        with patch.object(platform, "create_platform_session", return_value=result) as action:
            response = self.client.post(
                "/api/v1/platform/auth/sessions",
                json={"email": "operator@example.test", "password": "password"},
            )
        self.assertEqual(200, response.status_code)
        self.assertEqual(result, response.json())
        payload = action.call_args.args[0]
        self.assertEqual("operator@example.test", payload["email"])
        self.assertNotIn("organizationId", payload)

    def test_public_onboarding_is_strict_and_idempotent(self):
        result = {"success": True, "data": {"request": {"requestId": "ONB-1"}, "replayed": False}}
        payload = {
            "idempotencyKey": "f0cb59d2-78b1-4ed4-9a95-5a9949a7fd60",
            "requestedSlug": "instituicao-teste",
            "displayName": "Instituição Teste",
            "contactName": "Responsável",
            "contactEmail": "contact@example.test",
        }
        with patch.object(platform, "submit_onboarding_request", return_value=result) as action:
            response = self.client.post("/api/v1/platform/onboarding-requests", json=payload)
        self.assertEqual(200, response.status_code)
        self.assertEqual(payload["idempotencyKey"], action.call_args.args[0]["idempotencyKey"])

        invalid = self.client.post(
            "/api/v1/platform/onboarding-requests",
            json={**payload, "unexpected": True},
        )
        self.assertEqual(422, invalid.status_code)

        invalid_url = self.client.post(
            "/api/v1/platform/onboarding-requests",
            json={**payload, "websiteUrl": "javascript:alert(1)"},
        )
        self.assertEqual(422, invalid_url.status_code)

    def test_review_route_accepts_auditable_decision_contract(self):
        result = {
            "success": True,
            "data": {"request": {"requestId": "ONB-1"}, "provisioningEnabled": False},
        }
        payload = {
            "status": "UNDER_REVIEW",
            "reviewNotes": "Validação documental iniciada.",
            "reviewChecklist": {"institutionIdentity": True},
            "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
            "readinessConfirmation": "",
        }
        with patch.object(platform, "update_onboarding_request", return_value=result) as action:
            response = self.client.patch(
                "/api/v1/platform/onboarding-requests/ONB-1",
                headers={"X-Platform-Token": "platform-token"},
                json=payload,
            )
        self.assertEqual(200, response.status_code)
        self.assertEqual(payload, action.call_args.args[2])

    def test_platform_ui_keeps_provisioning_as_a_separate_action(self):
        source = (ROOT / "public" / "platform.js").read_text(encoding="utf-8")
        self.assertIn("reviewChecklistLabels", source)
        self.assertIn("Não cria instituição, utilizadores, domínios ou convites.", source)
        self.assertIn("openProvisionDialog", source)
        self.assertIn("openOrganizationDialog", source)

    def test_completion_actions_require_global_write_role_and_separate_steps(self):
        provision = inspect.getsource(platform.provision_organization).lower()
        owner = inspect.getsource(platform.assign_first_owner).lower()
        status = inspect.getsource(platform.change_organization_status).lower()
        for action in (provision, owner, status):
            self.assertIn("platform_write_roles", action)
            self.assertIn("for update", action)
            self.assertIn("conn.commit()", action)
        self.assertIn("'suspended'", provision)
        self.assertIn("'hidden'", provision)
        self.assertIn("email_verified_at", owner)
        self.assertNotIn("insert into courseplatform.students", owner)
        self.assertIn("update courseplatform.sessions", status)
        self.assertIn("organization_owner_required", status)

    def test_draft_configuration_is_validated_without_runtime_activation(self):
        draft = platform._validate_draft_configuration({
            "features": {"chat": True}, "limits": {"students": 100},
            "branding": {"primaryColor": "#00365B"},
            "domains": [" Escola.Example "]
        })
        self.assertEqual(["escola.example"], draft["domains"])
        self.assertEqual({"chat": True}, draft["features"])
        for invalid in (
            {"features": {"chat": "yes"}},
            {"limits": {"students": -1}},
            {"branding": {"logoUrl": "http://example.test/logo.png"}},
            {"branding": {"logoUrl": "https://[invalido"}},
            {"features": {"unknown key": True}},
            {"domains": ["example.test", "example.test"]},
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ApiError):
                platform._validate_draft_configuration(invalid)

    def test_draft_configuration_is_global_only_audited_and_preserves_settings(self):
        stamp = datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc)
        current = {
            "organization_id": "ORG-1", "slug": "instituicao-teste",
            "status": "SUSPENDED", "updated_at": stamp,
            "settings_json": {"planCode": "STANDARD", "onboardingRequestId": "ONB-1"},
        }
        updated = {**current, "settings_json": {
            **current["settings_json"], "draftConfiguration": {
                "features": {"chat": True}, "limits": {}, "branding": {}, "domains": []
            },
        }}
        conn = _FakeConnection([current, updated])
        payload = {
            "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
            "confirmation": "instituicao-teste", "reason": "Revisão do plano institucional.",
            "features": {"chat": True}, "limits": {}, "branding": {}, "domains": [],
        }
        with patch.object(platform, "connection", return_value=conn), \
             patch.object(platform, "_platform_context_with_conn", return_value=(
                 {}, {"operator_id": "POP-1", "operator_role": "GLOBAL_OWNER"}
             )) as context, \
             patch.object(platform, "_require_m4_schema"), \
             patch.object(platform, "_platform_audit") as audit:
            result = platform.update_organization_draft_configuration("token", "ORG-1", payload)
        self.assertEqual(platform.PLATFORM_WRITE_ROLES, context.call_args.args[2])
        saved = json.loads(conn.queries[1][1][0])
        self.assertEqual("ONB-1", saved["onboardingRequestId"])
        self.assertTrue(saved["draftConfiguration"]["features"]["chat"])
        self.assertFalse(audit.call_args.args[5]["runtimeActivated"])
        self.assertEqual(1, conn.commits)
        self.assertEqual("ORG-1", result["data"]["organization"]["organizationId"])

    def test_confirmation_and_concurrency_guards(self):
        current = {
            "slug": "instituicao-teste",
            "updated_at": datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc),
        }
        payload = {
            "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
            "confirmation": "instituicao-teste",
            "reason": "Aprovação documental concluída.",
        }
        platform._require_current_version(current, payload)
        self.assertEqual(payload["reason"], platform._require_confirmation(current, payload))
        with self.assertRaises(ApiError) as stale:
            platform._require_current_version(current, {**payload, "expectedUpdatedAt": ""})
        self.assertEqual("PLATFORM_RECORD_CHANGED", stale.exception.code)
        with self.assertRaises(ApiError) as wrong:
            platform._require_confirmation(current, {**payload, "confirmation": "outra"})
        self.assertEqual("PLATFORM_CONFIRMATION_REQUIRED", wrong.exception.code)


class _FakeResult:
    def __init__(self, row):
        self.row = row

    def fetchone(self):
        return self.row


class _FakeConnection:
    def __init__(self, responses):
        self.responses = list(responses)
        self.queries = []
        self.commits = 0

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, query, params=()):
        self.queries.append((query.lower(), params))
        return _FakeResult(self.responses.pop(0))

    def commit(self):
        self.commits += 1


class M4ManagementGuardTests(unittest.TestCase):
    client = TestClient(app)

    @staticmethod
    def _context():
        return ({}, {"operator_id": "POP-1", "operator_role": "GLOBAL_OWNER"})

    def test_completion_actions_wait_for_migration(self):
        conn = _FakeConnection([{"version": 20261012120000}])
        with self.assertRaises(ApiError) as pending:
            platform._require_m4_schema(conn)
        self.assertEqual("DATABASE_MIGRATION_REQUIRED", pending.exception.code)
        current = _FakeConnection([{"version": 20261013090000}])
        platform._require_m4_schema(current)

    def test_provision_is_suspended_hidden_and_separate_from_activation(self):
        stamp = datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc)
        request = {
            "request_id": "ONB-1", "status": "READY_FOR_PROVISIONING",
            "requested_slug": "instituicao-teste", "display_name": "Instituição Teste",
            "legal_name": "Instituição Teste", "plan_code": "STANDARD", "updated_at": stamp,
        }
        review = {"details_json": {
            "to": "READY_FOR_PROVISIONING",
            "reviewChecklist": {key: True for key in platform.ONBOARDING_REVIEW_CHECKS},
        }}
        organization = {
            "organization_id": "ORG-1", "slug": "instituicao-teste",
            "status": "SUSPENDED", "public_listing_status": "HIDDEN",
        }
        conn = _FakeConnection([request, review, organization, None])
        payload = {
            "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
            "confirmation": "instituicao-teste", "reason": "Aprovação documental concluída.",
        }
        with patch.object(platform, "connection", return_value=conn), \
             patch.object(platform, "_platform_context_with_conn", return_value=self._context()), \
             patch.object(platform, "_require_m4_schema"), \
             patch.object(platform, "_platform_audit") as audit:
            result = platform.provision_organization("token", "ONB-1", payload)
        self.assertEqual("ORG-1", result["data"]["organization"]["organizationId"])
        self.assertFalse(result["data"]["replayed"])
        self.assertEqual(1, conn.commits)
        self.assertIn("'suspended'", conn.queries[2][0])
        self.assertIn("'hidden'", conn.queries[2][0])
        self.assertIn("status = 'provisioned'", conn.queries[3][0])
        audit.assert_called_once()

    def test_first_owner_rejects_unverified_identity(self):
        stamp = datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc)
        conn = _FakeConnection([
            {"organization_id": "ORG-1", "slug": "instituicao-teste", "status": "SUSPENDED", "updated_at": stamp},
            None,
            {"student_id": "STU-1", "status": "ACTIVE", "email_verified_at": None},
        ])
        payload = {"email": "owner@example.test", "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
                   "confirmation": "instituicao-teste", "reason": "Responsável institucional verificado."}
        with patch.object(platform, "connection", return_value=conn), \
             patch.object(platform, "_platform_context_with_conn", return_value=self._context()), \
             patch.object(platform, "_require_m4_schema"):
            with self.assertRaises(ApiError) as rejected:
                platform.assign_first_owner("token", "ORG-1", payload)
        self.assertEqual("VERIFIED_OWNER_REQUIRED", rejected.exception.code)
        self.assertEqual(0, conn.commits)

    def test_first_owner_profile_does_not_inherit_initial_institution_access(self):
        stamp = datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc)
        conn = _FakeConnection([
            {"organization_id": "ORG-1", "slug": "instituicao-teste", "status": "SUSPENDED", "updated_at": stamp},
            None,
            {"student_id": "STU-1", "full_name": "Responsável", "email": "owner@example.test",
             "status": "ACTIVE", "email_verified_at": stamp},
            None,
            {"admin_id": "ADM-1", "student_id": "STU-1", "role": "OWNER", "status": "ACTIVE"},
            None, None, None,
        ])
        payload = {"email": "owner@example.test", "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
                   "confirmation": "instituicao-teste", "reason": "Responsável institucional verificado."}
        with patch.object(platform, "connection", return_value=conn), \
             patch.object(platform, "_platform_context_with_conn", return_value=self._context()), \
             patch.object(platform, "_require_m4_schema"), \
             patch.object(platform, "_platform_audit") as audit:
            result = platform.assign_first_owner("token", "ORG-1", payload)
        self.assertTrue(result["data"]["ownerAssigned"])
        self.assertEqual(1, conn.commits)
        self.assertIn("default_membership_exempt", conn.queries[4][0])
        self.assertIn("'owner', 'active', true", conn.queries[4][0])
        self.assertEqual("ORG-1", conn.queries[6][1][1])
        audit.assert_called_once()

    def test_activation_requires_existing_verified_owner(self):
        stamp = datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc)
        conn = _FakeConnection([
            {"organization_id": "ORG-1", "slug": "instituicao-teste", "status": "SUSPENDED", "updated_at": stamp},
            None,
        ])
        payload = {"status": "ACTIVE", "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
                   "confirmation": "instituicao-teste", "reason": "Responsável institucional verificado."}
        with patch.object(platform, "connection", return_value=conn), \
             patch.object(platform, "_platform_context_with_conn", return_value=self._context()), \
             patch.object(platform, "_require_m4_schema"):
            with self.assertRaises(ApiError) as rejected:
                platform.change_organization_status("token", "ORG-1", payload)
        self.assertEqual("ORGANIZATION_OWNER_REQUIRED", rejected.exception.code)
        self.assertEqual(0, conn.commits)

    def test_idempotency_conflict_and_rate_limit_are_explicit_contracts(self):
        source = inspect.getsource(platform.submit_onboarding_request)
        self.assertIn("IDEMPOTENCY_KEY_CONFLICT", source)
        self.assertIn("ONBOARDING_RATE_LIMITED", source)
        self.assertIn("interval '24 hours'", source)

    def test_platform_page_is_a_separate_static_entrypoint(self):
        response = self.client.get("/platform")
        self.assertEqual(200, response.status_code)
        self.assertIn("Operação da plataforma", response.text)
        self.assertIn("platform.js", response.text)

    def test_completion_routes_are_typed_and_independent(self):
        paths = self.client.get("/openapi.json").json()["paths"]
        self.assertIn("/api/v1/platform/onboarding-requests/{request_id}/provision", paths)
        self.assertIn("/api/v1/platform/organizations/{organization_id}/first-owner", paths)
        self.assertIn("/api/v1/platform/organizations/{organization_id}/status", paths)
        self.assertIn("/api/v1/platform/organizations/{organization_id}/draft-configuration", paths)
        payload = {
            "expectedUpdatedAt": "2026-10-12T12:00:00+00:00",
            "confirmation": "instituicao-teste",
            "reason": "Aprovação documental concluída.",
        }
        draft_payload = {
            **payload, "features": {"chat": True}, "limits": {"students": 100},
            "branding": {"primaryColor": "#00365B"}, "domains": ["escola.example"],
        }
        with patch.object(platform, "update_organization_draft_configuration", return_value={
            "success": True, "data": {"unchanged": False}
        }) as draft_action:
            draft_response = self.client.patch(
                "/api/v1/platform/organizations/ORG-1/draft-configuration",
                headers={"X-Platform-Token": "platform-token"}, json=draft_payload,
            )
        self.assertEqual(200, draft_response.status_code)
        self.assertEqual(draft_payload, draft_action.call_args.args[2])
        with patch.object(platform, "provision_organization", return_value={"success": True, "data": {"replayed": False}}) as action:
            response = self.client.post(
                "/api/v1/platform/onboarding-requests/ONB-1/provision",
                headers={"X-Platform-Token": "token"}, json=payload,
            )
        self.assertEqual(200, response.status_code)
        self.assertEqual("ONB-1", action.call_args.args[1])
        invalid = self.client.post(
            "/api/v1/platform/onboarding-requests/ONB-1/provision",
            headers={"X-Platform-Token": "token"}, json={**payload, "unexpected": True},
        )
        self.assertEqual(422, invalid.status_code)


if __name__ == "__main__":
    unittest.main()
