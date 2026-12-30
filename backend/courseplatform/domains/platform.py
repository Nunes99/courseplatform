import json
import re
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

from ..contracts import ApiError, database_api_error, iso, success
from ..db import EXPECTED_SCHEMA_VERSION, connection
from ..security import generate_id, generate_token, hash_secret, session_expiry


PLATFORM_OPERATOR_ROLES = frozenset(
    {"GLOBAL_OWNER", "PLATFORM_ADMIN", "SUPPORT", "AUDITOR"}
)
ONBOARDING_STATUSES = frozenset(
    {
        "SUBMITTED",
        "UNDER_REVIEW",
        "NEEDS_INFORMATION",
        "READY_FOR_PROVISIONING",
        "PROVISIONED",
        "REJECTED",
        "CANCELLED",
    }
)
ONBOARDING_TRANSITIONS = {
    "SUBMITTED": frozenset({"UNDER_REVIEW", "CANCELLED"}),
    "UNDER_REVIEW": frozenset(
        {"NEEDS_INFORMATION", "READY_FOR_PROVISIONING", "REJECTED", "CANCELLED"}
    ),
    "NEEDS_INFORMATION": frozenset({"UNDER_REVIEW", "CANCELLED"}),
    "READY_FOR_PROVISIONING": frozenset({"UNDER_REVIEW", "CANCELLED"}),
    "PROVISIONED": frozenset(),
    "REJECTED": frozenset(),
    "CANCELLED": frozenset(),
}
PLATFORM_WRITE_ROLES = frozenset({"GLOBAL_OWNER", "PLATFORM_ADMIN"})
SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
ONBOARDING_REVIEW_CHECKS = frozenset(
    {
        "institutionIdentity",
        "contactAuthority",
        "slugAvailability",
        "dataProtection",
        "commercialApproval",
    }
)
ONBOARDING_NOTE_REQUIRED_STATUSES = frozenset(
    {"NEEDS_INFORMATION", "REJECTED", "CANCELLED"}
)


def _normalize_email(value: Any) -> str:
    return str(value or "").strip().lower()


def _platform_audit(
    conn,
    operator_id: str | None,
    action: str,
    entity_type: str,
    entity_id: str,
    details: dict[str, Any] | None = None,
) -> None:
    conn.execute(
        """
        insert into courseplatform.platform_audit_log
          (event_id, operator_id, action, entity_type, entity_id, details_json, created_at)
        values (%s, %s, %s, %s, %s, %s, now())
        """,
        (
            generate_id("PEV"),
            operator_id,
            action,
            entity_type,
            entity_id,
            json.dumps(details or {}),
        ),
    )


def _serialize_operator(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "operatorId": row["operator_id"],
        "studentId": row.get("student_id"),
        "fullName": row.get("full_name") or "",
        "email": row.get("email") or "",
        "role": row.get("operator_role") or "",
        "status": row.get("operator_status") or row.get("status") or "",
    }


def _serialize_organization(row: dict[str, Any]) -> dict[str, Any]:
    settings = row.get("settings_json") or {}
    settings = settings if isinstance(settings, dict) else {}
    return {
        "organizationId": row["organization_id"],
        "slug": row.get("slug") or "",
        "displayName": row.get("display_name") or "",
        "legalName": row.get("legal_name") or "",
        "status": row.get("status") or "",
        "settings": settings,
        "draftConfiguration": settings.get("draftConfiguration") or {
            "features": {}, "limits": {}, "branding": {}, "domains": []
        },
        "memberCount": int(row.get("member_count") or 0),
        "courseCount": int(row.get("course_count") or 0),
        "ownerCount": int(row.get("owner_count") or 0),
        "createdAt": iso(row.get("created_at")),
        "updatedAt": iso(row.get("updated_at")),
    }


def _serialize_onboarding(row: dict[str, Any]) -> dict[str, Any]:
    review_details = row.get("review_details_json") or {}
    if not isinstance(review_details, dict):
        review_details = {}
    review_checklist = review_details.get("reviewChecklist") or {}
    if not isinstance(review_checklist, dict):
        review_checklist = {}
    return {
        "requestId": row["request_id"],
        "requestedSlug": row.get("requested_slug") or "",
        "displayName": row.get("display_name") or "",
        "legalName": row.get("legal_name") or "",
        "contactName": row.get("contact_name") or "",
        "contactEmail": row.get("contact_email") or "",
        "contactPhone": row.get("contact_phone") or "",
        "countryCode": row.get("country_code") or "",
        "websiteUrl": row.get("website_url") or "",
        "planCode": row.get("plan_code") or "STANDARD",
        "requestedFeatures": row.get("requested_features_json") or {},
        "branding": row.get("branding_json") or {},
        "domains": row.get("domains_json") or [],
        "status": row.get("status") or "",
        "provisionedOrganizationId": row.get("provisioned_organization_id") or "",
        "applicantNotes": row.get("applicant_notes") or "",
        "reviewNotes": row.get("review_notes") or "",
        "reviewChecklist": {
            key: bool(review_checklist.get(key)) for key in ONBOARDING_REVIEW_CHECKS
        },
        "submittedAt": iso(row.get("submitted_at")),
        "reviewedAt": iso(row.get("reviewed_at")),
        "updatedAt": iso(row.get("updated_at")),
    }


def _validate_onboarding_review(
    current: dict[str, Any], payload: dict[str, Any]
) -> tuple[str, dict[str, bool]]:
    target_status = str(payload.get("status") or "").strip().upper()
    if target_status not in ONBOARDING_STATUSES:
        raise ApiError("INVALID_ONBOARDING_STATUS", "Estado de onboarding inválido.")
    current_status = str(current.get("status") or "")
    if target_status != current_status and target_status not in ONBOARDING_TRANSITIONS[current_status]:
        raise ApiError("INVALID_ONBOARDING_TRANSITION", "Esta mudança de estado não é permitida.")

    expected_updated_at = str(payload.get("expectedUpdatedAt") or "").strip()
    if expected_updated_at and expected_updated_at != iso(current.get("updated_at")):
        raise ApiError(
            "ONBOARDING_REQUEST_CHANGED",
            "O pedido foi atualizado por outro operador. Recarregue os dados antes de continuar.",
        )

    notes = str(payload.get("reviewNotes") or "").strip()
    if target_status in ONBOARDING_NOTE_REQUIRED_STATUSES and len(notes) < 10:
        raise ApiError(
            "ONBOARDING_REVIEW_NOTES_REQUIRED",
            "Registe uma justificação com pelo menos 10 caracteres para esta decisão.",
        )

    supplied_checklist = payload.get("reviewChecklist") or {}
    if not isinstance(supplied_checklist, dict):
        supplied_checklist = {}
    unknown_checks = set(supplied_checklist) - ONBOARDING_REVIEW_CHECKS
    if unknown_checks:
        raise ApiError("INVALID_ONBOARDING_CHECKLIST", "A checklist de onboarding é inválida.")
    checklist = {
        key: bool(supplied_checklist.get(key)) for key in ONBOARDING_REVIEW_CHECKS
    }
    if target_status == "READY_FOR_PROVISIONING":
        if not all(checklist.values()):
            raise ApiError(
                "ONBOARDING_CHECKLIST_INCOMPLETE",
                "Conclua toda a checklist antes de preparar o provisionamento.",
            )
        confirmation = str(payload.get("readinessConfirmation") or "").strip().lower()
        if confirmation != str(current.get("requested_slug") or "").lower():
            raise ApiError(
                "ONBOARDING_CONFIRMATION_REQUIRED",
                "Confirme o identificador institucional para preparar o provisionamento.",
            )
    return target_status, checklist


def _require_current_version(current: dict[str, Any], payload: dict[str, Any]) -> None:
    if str(payload.get("expectedUpdatedAt") or "").strip() != iso(current.get("updated_at")):
        raise ApiError(
            "PLATFORM_RECORD_CHANGED",
            "O registo foi atualizado. Recarregue os dados antes de continuar.",
        )


def _require_confirmation(current: dict[str, Any], payload: dict[str, Any]) -> str:
    slug = str(current.get("requested_slug") or current.get("slug") or "").lower()
    if str(payload.get("confirmation") or "").strip().lower() != slug:
        raise ApiError("PLATFORM_CONFIRMATION_REQUIRED", "Confirme o identificador institucional.")
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 10:
        raise ApiError("PLATFORM_REASON_REQUIRED", "Registe um motivo com pelo menos 10 caracteres.")
    return reason


def _validate_draft_configuration(payload: dict[str, Any]) -> dict[str, Any]:
    features = payload.get("features") or {}
    limits = payload.get("limits") or {}
    branding = payload.get("branding") or {}
    domains = payload.get("domains") or []
    code = re.compile(r"^[a-z][a-z0-9_]{0,47}$")
    if len(features) > 40 or any(not isinstance(key, str) or not code.fullmatch(key) or type(value) is not bool
                                  for key, value in features.items()):
        raise ApiError("INVALID_DRAFT_FEATURES", "As funcionalidades em rascunho são inválidas.")
    if len(limits) > 20 or any(not isinstance(key, str) or not code.fullmatch(key) or type(value) is not int
                                or not 0 <= value <= 1_000_000_000
                                for key, value in limits.items()):
        raise ApiError("INVALID_DRAFT_LIMITS", "Os limites em rascunho são inválidos.")
    allowed_branding = {"displayName", "logoUrl", "primaryColor"}
    if set(branding) - allowed_branding or any(type(value) is not str or len(value) > 500
                                                for value in branding.values()):
        raise ApiError("INVALID_DRAFT_BRANDING", "A identidade visual em rascunho é inválida.")
    if len(branding.get("displayName") or "") > 160:
        raise ApiError("INVALID_DRAFT_BRANDING", "O nome visual é demasiado longo.")
    color = str(branding.get("primaryColor") or "").strip()
    if color and not re.fullmatch(r"#[0-9A-Fa-f]{6}", color):
        raise ApiError("INVALID_DRAFT_BRANDING", "Use uma cor hexadecimal de seis dígitos.")
    logo_url = str(branding.get("logoUrl") or "").strip()
    try:
        parsed_logo_url = urlsplit(logo_url)
    except ValueError as error:
        raise ApiError("INVALID_DRAFT_BRANDING", "O endereço do logótipo é inválido.") from error
    if logo_url and (parsed_logo_url.scheme != "https" or not parsed_logo_url.hostname
                     or parsed_logo_url.username or parsed_logo_url.password):
        raise ApiError("INVALID_DRAFT_BRANDING", "O endereço do logótipo deve usar HTTPS.")
    normalized_domains = []
    for domain in domains:
        value = str(domain).strip().lower()
        if (len(value) > 253 or not re.fullmatch(
                r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+",
                value)):
            raise ApiError("INVALID_DRAFT_DOMAIN", "Indique domínios válidos, sem protocolo nem caminho.")
        normalized_domains.append(value)
    if len(normalized_domains) > 20 or len(set(normalized_domains)) != len(normalized_domains):
        raise ApiError("INVALID_DRAFT_DOMAIN", "A lista de domínios é demasiado longa ou tem duplicados.")
    return {
        "features": features,
        "limits": limits,
        "branding": {key: value.strip() for key, value in branding.items() if value.strip()},
        "domains": normalized_domains,
    }


def _require_m4_schema(conn) -> None:
    row = conn.execute(
        "select version from courseplatform.schema_versions where component = 'application'"
    ).fetchone()
    if not row or int(row.get("version") or 0) < EXPECTED_SCHEMA_VERSION:
        raise ApiError(
            "DATABASE_MIGRATION_REQUIRED",
            "A conclusão da M4 ainda não foi aplicada neste ambiente.",
        )


def _platform_context_with_conn(
    conn,
    token: str,
    allowed_roles: frozenset[str] | set[str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    if not token:
        raise ApiError("PLATFORM_SESSION_REQUIRED", "É necessária uma sessão global.")
    row = conn.execute(
        """
        select ses.*, op.student_id, op.operator_role,
               op.status as operator_status, s.full_name, s.email,
               s.status as identity_status
        from courseplatform.platform_sessions ses
        join courseplatform.platform_operators op on op.operator_id = ses.operator_id
        join courseplatform.students s on s.student_id = op.student_id
        where ses.session_token = %s
        for update of ses
        """,
        (hash_secret(token),),
    ).fetchone()
    now = datetime.now(timezone.utc)
    if not row or not row.get("active"):
        raise ApiError("INVALID_PLATFORM_SESSION", "A sessão global é inválida ou foi encerrada.")
    if row.get("expires_at") and row["expires_at"] <= now:
        conn.execute(
            """
            update courseplatform.platform_sessions
            set active = false, revoked_at = coalesce(revoked_at, now())
            where session_token = %s
            """,
            (hash_secret(token),),
        )
        conn.commit()
        raise ApiError("PLATFORM_SESSION_EXPIRED", "A sessão global expirou.")
    if row.get("operator_status") != "ACTIVE" or row.get("identity_status") != "ACTIVE":
        raise ApiError("PLATFORM_ACCESS_REVOKED", "O acesso global foi suspenso.")
    if allowed_roles and row.get("operator_role") not in allowed_roles:
        raise ApiError("PLATFORM_FORBIDDEN", "Não possui permissão para esta operação global.")
    conn.execute(
        """
        update courseplatform.platform_sessions
        set last_seen_at = now()
        where session_token = %s
          and (last_seen_at is null or last_seen_at < now() - interval '5 minutes')
        """,
        (hash_secret(token),),
    )
    return row, row


def create_platform_session(payload: dict[str, Any]) -> dict[str, Any]:
    email = _normalize_email(payload.get("email"))
    password = str(payload.get("password") or "")
    if not email or not password:
        raise ApiError("REQUIRED_FIELDS", "Email e palavra-passe são obrigatórios.")
    try:
        with connection() as conn:
            operator = conn.execute(
                """
                select op.*, s.full_name, s.email, s.password_hash,
                       s.status as identity_status,
                       op.status as operator_status
                from courseplatform.platform_operators op
                join courseplatform.students s on s.student_id = op.student_id
                where lower(s.email) = %s
                limit 1
                """,
                (email,),
            ).fetchone()
            password_ok = False
            if operator and operator.get("password_hash"):
                password_ok = bool(
                    conn.execute(
                        "select %s = crypt(%s, %s) as ok",
                        (operator["password_hash"], password, operator["password_hash"]),
                    ).fetchone().get("ok")
                )
            if (
                not operator
                or not password_ok
                or operator.get("operator_status") != "ACTIVE"
                or operator.get("identity_status") != "ACTIVE"
            ):
                raise ApiError("INVALID_PLATFORM_CREDENTIALS", "Credenciais globais inválidas.")
            token = generate_token()
            expires_at = session_expiry()
            conn.execute(
                """
                update courseplatform.platform_sessions
                set active = false, revoked_at = coalesce(revoked_at, now())
                where operator_id = %s and active = true
                """,
                (operator["operator_id"],),
            )
            conn.execute(
                """
                insert into courseplatform.platform_sessions
                  (session_token, operator_id, expires_at, active, user_agent, ip_hash)
                values (%s, %s, %s, true, %s, %s)
                """,
                (
                    hash_secret(token),
                    operator["operator_id"],
                    expires_at,
                    str(payload.get("userAgent") or "")[:512],
                    str(payload.get("ipHash") or "")[:256],
                ),
            )
            _platform_audit(
                conn,
                operator["operator_id"],
                "PLATFORM_SESSION_CREATED",
                "PLATFORM_OPERATOR",
                operator["operator_id"],
            )
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        raise database_api_error(error) from error
    return success(
        {
            "platformToken": token,
            "expiresAt": iso(expires_at),
            "operator": _serialize_operator(operator),
        }
    )


def current_platform_session(token: str) -> dict[str, Any]:
    try:
        with connection() as conn:
            session, operator = _platform_context_with_conn(conn, token)
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        raise database_api_error(error) from error
    return success(
        {
            "sessionActive": True,
            "expiresAt": iso(session.get("expires_at")),
            "operator": _serialize_operator(operator),
        }
    )


def delete_platform_session(token: str) -> dict[str, Any]:
    try:
        with connection() as conn:
            conn.execute(
                """
                update courseplatform.platform_sessions
                set active = false, revoked_at = coalesce(revoked_at, now())
                where session_token = %s
                """,
                (hash_secret(token),),
            )
            conn.commit()
    except Exception as error:
        raise database_api_error(error) from error
    return success({"loggedOut": True})


def submit_onboarding_request(payload: dict[str, Any]) -> dict[str, Any]:
    slug = str(payload.get("requestedSlug") or "").strip().lower()
    email = _normalize_email(payload.get("contactEmail"))
    if not SLUG_PATTERN.fullmatch(slug):
        raise ApiError("INVALID_ORGANIZATION_SLUG", "Use apenas letras minúsculas, números e hífen no identificador.")
    try:
        with connection() as conn:
            existing_organization = conn.execute(
                "select organization_id from courseplatform.organizations where lower(slug) = %s",
                (slug,),
            ).fetchone()
            if existing_organization:
                raise ApiError("ORGANIZATION_SLUG_UNAVAILABLE", "Este identificador institucional não está disponível.")
            existing = conn.execute(
                """
                select * from courseplatform.organization_onboarding_requests
                where idempotency_key = %s
                """,
                (payload["idempotencyKey"],),
            ).fetchone()
            if existing:
                if (
                    existing.get("requested_slug") != slug
                    or _normalize_email(existing.get("contact_email")) != email
                ):
                    raise ApiError(
                        "IDEMPOTENCY_KEY_CONFLICT",
                        "A chave idempotente já foi usada com dados diferentes.",
                    )
                return success({"request": _serialize_onboarding(existing), "replayed": True})
            recent_count = conn.execute(
                """
                select count(*) as total
                from courseplatform.organization_onboarding_requests
                where lower(contact_email) = %s
                  and submitted_at >= now() - interval '24 hours'
                """,
                (email,),
            ).fetchone()
            if int((recent_count or {}).get("total") or 0) >= 3:
                raise ApiError(
                    "ONBOARDING_RATE_LIMITED",
                    "Foram recebidos vários pedidos recentes para este email. Tente novamente mais tarde.",
                )
            row = conn.execute(
                """
                insert into courseplatform.organization_onboarding_requests
                  (request_id, idempotency_key, requested_slug, display_name, legal_name,
                   contact_name, contact_email, contact_phone, country_code, website_url,
                   plan_code, requested_features_json, applicant_notes)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning *
                """,
                (
                    generate_id("ONB"), payload["idempotencyKey"], slug,
                    str(payload.get("displayName") or "").strip(),
                    str(payload.get("legalName") or "").strip() or None,
                    str(payload.get("contactName") or "").strip(), email,
                    str(payload.get("contactPhone") or "").strip() or None,
                    str(payload.get("countryCode") or "").strip().upper() or None,
                    str(payload.get("websiteUrl") or "").strip() or None,
                    str(payload.get("planCode") or "STANDARD").strip().upper(),
                    json.dumps(payload.get("requestedFeatures") or {}),
                    str(payload.get("applicantNotes") or "").strip() or None,
                ),
            ).fetchone()
            _platform_audit(conn, None, "ONBOARDING_REQUEST_SUBMITTED", "ONBOARDING_REQUEST", row["request_id"], {"requestedSlug": slug})
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        if getattr(error, "sqlstate", "") == "23505":
            raise ApiError("ONBOARDING_REQUEST_EXISTS", "Já existe um pedido ativo para esta instituição.") from None
        raise database_api_error(error) from error
    return success({"request": _serialize_onboarding(row), "replayed": False})


def platform_dashboard(token: str) -> dict[str, Any]:
    try:
        with connection() as conn:
            session, operator = _platform_context_with_conn(conn, token)
            schema_row = conn.execute(
                "select version from courseplatform.schema_versions where component = 'application'"
            ).fetchone()
            provisioning_enabled = bool(
                schema_row and int(schema_row.get("version") or 0) >= EXPECTED_SCHEMA_VERSION
            )
            organization_rows = conn.execute(
                """
                select o.*,
                       (select count(*) from courseplatform.organization_memberships m
                        where m.organization_id = o.organization_id and m.status = 'ACTIVE') as member_count,
                       (select count(*) from courseplatform.organization_memberships m
                        where m.organization_id = o.organization_id and m.status = 'ACTIVE'
                          and m.membership_role = 'OWNER') as owner_count,
                       (select count(*) from courseplatform.courses c
                        where c.organization_id = o.organization_id and c.status <> 'DELETED') as course_count
                from courseplatform.organizations o
                order by o.created_at, o.organization_id
                """
            ).fetchall()
            request_rows = conn.execute(
                """
                select request.*,
                       latest_review.details_json as review_details_json
                from courseplatform.organization_onboarding_requests request
                left join lateral (
                  select audit.details_json
                  from courseplatform.platform_audit_log audit
                  where audit.entity_type = 'ONBOARDING_REQUEST'
                    and audit.entity_id = request.request_id
                    and audit.action = 'ONBOARDING_STATUS_CHANGED'
                  order by audit.created_at desc, audit.event_id desc
                  limit 1
                ) latest_review on true
                order by request.submitted_at desc, request.request_id desc
                limit 100
                """
            ).fetchall()
            editorial_schema = conn.execute(
                "select version from courseplatform.schema_versions where component = 'editorial'"
            ).fetchone()
            editorial_enabled = bool(
                editorial_schema and int(editorial_schema.get("version") or 0) >= 20261014090000
            )
            editorial_counts = []
            editorial_events = []
            if editorial_enabled:
                editorial_counts = conn.execute(
                    """select o.slug as organization_slug, e.status, count(*) as total
                       from courseplatform.catalog_entries e
                       join courseplatform.organizations o on o.organization_id = e.organization_id
                      group by o.slug, e.status order by o.slug, e.status"""
                ).fetchall()
                editorial_events = conn.execute(
                    """select l.event_id, l.action, l.publication_number, l.created_at,
                              o.slug as organization_slug, e.slug as entry_slug
                       from courseplatform.catalog_publication_log l
                       join courseplatform.catalog_entries e on e.entry_id = l.entry_id
                         and e.organization_id = l.organization_id
                       join courseplatform.organizations o on o.organization_id = l.organization_id
                      order by l.event_id desc limit 25"""
                ).fetchall()
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        raise database_api_error(error) from error
    summary = {
        "organizations": len(organization_rows),
        "activeOrganizations": sum(row.get("status") == "ACTIVE" for row in organization_rows),
        "pendingOnboarding": sum(
            row.get("status") in {"SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION"}
            for row in request_rows
        ),
        "readyForProvisioning": sum(row.get("status") == "READY_FOR_PROVISIONING" for row in request_rows),
    }
    return success(
        {
            "operator": _serialize_operator(operator),
            "summary": summary,
            "organizations": [_serialize_organization(row) for row in organization_rows],
            "onboardingRequests": [_serialize_onboarding(row) for row in request_rows],
            "provisioningEnabled": provisioning_enabled,
            "editorialAudit": {
                "enabled": editorial_enabled,
                "counts": [{"organizationSlug": row["organization_slug"], "status": row["status"],
                            "total": int(row["total"])} for row in editorial_counts],
                "events": [{"eventId": row["event_id"], "action": row["action"],
                            "publicationNumber": row["publication_number"],
                            "createdAt": iso(row["created_at"]),
                            "organizationSlug": row["organization_slug"],
                            "entrySlug": row["entry_slug"]} for row in editorial_events],
            },
        }
    )


def update_onboarding_request(token: str, request_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    try:
        with connection() as conn:
            _session, operator = _platform_context_with_conn(conn, token, PLATFORM_WRITE_ROLES)
            current = conn.execute(
                """
                select * from courseplatform.organization_onboarding_requests
                where request_id = %s
                for update
                """,
                (request_id,),
            ).fetchone()
            if not current:
                raise ApiError("ONBOARDING_REQUEST_NOT_FOUND", "Pedido de onboarding não encontrado.")
            if current["status"] in {"PROVISIONED", "REJECTED", "CANCELLED"}:
                raise ApiError("ONBOARDING_TERMINAL", "Este pedido está concluído e não pode ser alterado.")
            target_status, review_checklist = _validate_onboarding_review(current, payload)
            updated = conn.execute(
                """
                update courseplatform.organization_onboarding_requests
                set status = %s,
                    review_notes = %s,
                    reviewed_by_operator_id = %s,
                    reviewed_at = now(),
                    updated_at = now()
                where request_id = %s
                returning *
                """,
                (
                    target_status,
                    str(payload.get("reviewNotes") or "").strip() or None,
                    operator["operator_id"],
                    request_id,
                ),
            ).fetchone()
            updated = {**updated, "review_details_json": {"reviewChecklist": review_checklist}}
            _platform_audit(
                conn,
                operator["operator_id"],
                "ONBOARDING_STATUS_CHANGED",
                "ONBOARDING_REQUEST",
                request_id,
                {
                    "from": current["status"],
                    "to": target_status,
                    "reviewChecklist": review_checklist,
                    "notesRecorded": bool(str(payload.get("reviewNotes") or "").strip()),
                    "provisioningExecuted": False,
                },
            )
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        raise database_api_error(error) from error
    return success({"request": _serialize_onboarding(updated), "provisioningEnabled": False})


def provision_organization(token: str, request_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Create one private, suspended tenant from an explicitly approved request."""
    try:
        with connection() as conn:
            _session, operator = _platform_context_with_conn(conn, token, PLATFORM_WRITE_ROLES)
            _require_m4_schema(conn)
            current = conn.execute(
                """
                select * from courseplatform.organization_onboarding_requests
                where request_id = %s for update
                """,
                (request_id,),
            ).fetchone()
            if not current:
                raise ApiError("ONBOARDING_REQUEST_NOT_FOUND", "Pedido de onboarding não encontrado.")
            if current["status"] == "PROVISIONED" and current.get("provisioned_organization_id"):
                organization = conn.execute(
                    "select * from courseplatform.organizations where organization_id = %s",
                    (current["provisioned_organization_id"],),
                ).fetchone()
                conn.commit()
                return success({"organization": _serialize_organization(organization), "replayed": True})
            if current["status"] != "READY_FOR_PROVISIONING":
                raise ApiError("ONBOARDING_NOT_READY", "O pedido ainda não está pronto para provisionamento.")
            _require_current_version(current, payload)
            reason = _require_confirmation(current, payload)
            review = conn.execute(
                """
                select details_json from courseplatform.platform_audit_log
                where entity_type = 'ONBOARDING_REQUEST' and entity_id = %s
                  and action = 'ONBOARDING_STATUS_CHANGED'
                order by created_at desc, event_id desc limit 1
                """,
                (request_id,),
            ).fetchone()
            details = (review or {}).get("details_json") or {}
            checks = details.get("reviewChecklist") or {}
            if details.get("to") != "READY_FOR_PROVISIONING" or not all(
                checks.get(key) is True for key in ONBOARDING_REVIEW_CHECKS
            ):
                raise ApiError("ONBOARDING_CHECKLIST_INCOMPLETE", "A revisão de prontidão não está completa.")
            slug = current["requested_slug"]
            organization = conn.execute(
                """
                insert into courseplatform.organizations
                  (organization_id, slug, display_name, legal_name, status,
                   settings_json, public_listing_status, public_profile_json,
                   created_at, updated_at)
                values (%s, %s, %s, %s, 'SUSPENDED', %s::jsonb, 'HIDDEN', '{}'::jsonb,
                        now(), now())
                returning *
                """,
                (
                    generate_id("ORG"), slug, current["display_name"],
                    current.get("legal_name"),
                    json.dumps({"planCode": current.get("plan_code") or "STANDARD",
                                "features": {}, "onboardingRequestId": request_id}),
                ),
            ).fetchone()
            conn.execute(
                """
                update courseplatform.organization_onboarding_requests
                set status = 'PROVISIONED', provisioned_organization_id = %s,
                    updated_at = now()
                where request_id = %s
                """,
                (organization["organization_id"], request_id),
            )
            _platform_audit(conn, operator["operator_id"], "ORGANIZATION_PROVISIONED",
                            "ORGANIZATION", organization["organization_id"],
                            {"requestId": request_id, "reason": reason,
                             "initialStatus": "SUSPENDED", "publicListing": "HIDDEN"})
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        if getattr(error, "sqlstate", "") == "23505":
            raise ApiError("ORGANIZATION_SLUG_UNAVAILABLE", "O identificador institucional já existe.") from None
        raise database_api_error(error) from error
    return success({"organization": _serialize_organization(organization), "replayed": False})


def assign_first_owner(token: str, organization_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Associate a verified identity; do not create an account or send an invite."""
    email = _normalize_email(payload.get("email"))
    if not email:
        raise ApiError("OWNER_EMAIL_REQUIRED", "Indique o email da conta verificada.")
    try:
        with connection() as conn:
            _session, operator = _platform_context_with_conn(conn, token, PLATFORM_WRITE_ROLES)
            _require_m4_schema(conn)
            organization = conn.execute(
                "select * from courseplatform.organizations where organization_id = %s for update",
                (organization_id,),
            ).fetchone()
            if not organization:
                raise ApiError("ORGANIZATION_NOT_FOUND", "Instituição não encontrada.")
            if organization["status"] != "SUSPENDED":
                raise ApiError("ORGANIZATION_NOT_SUSPENDED", "Associe o primeiro responsável antes da ativação.")
            _require_current_version(organization, payload)
            reason = _require_confirmation(organization, payload)
            existing_owner = conn.execute(
                """
                select membership_id from courseplatform.organization_memberships
                where organization_id = %s and membership_role = 'OWNER' and status = 'ACTIVE'
                limit 1
                """,
                (organization_id,),
            ).fetchone()
            if existing_owner:
                raise ApiError("ORGANIZATION_OWNER_EXISTS", "A instituição já tem um responsável ativo.")
            identity = conn.execute(
                """
                select student_id, full_name, email, status, email_verified_at
                from courseplatform.students where lower(email) = %s for update
                """,
                (email,),
            ).fetchone()
            if not identity or identity["status"] != "ACTIVE" or not identity.get("email_verified_at"):
                raise ApiError("VERIFIED_OWNER_REQUIRED", "É necessária uma conta ativa com email verificado.")
            admin = conn.execute(
                """
                select * from courseplatform.admins
                where student_id = %s or lower(email) = %s for update
                """,
                (identity["student_id"], email),
            ).fetchone()
            if admin and (admin.get("student_id") != identity["student_id"]
                          or admin.get("role") != "OWNER" or admin.get("status") != "ACTIVE"):
                raise ApiError("OWNER_IDENTITY_CONFLICT", "A conta já tem um perfil de staff incompatível.")
            if not admin:
                admin = conn.execute(
                    """
                    insert into courseplatform.admins
                      (admin_id, student_id, full_name, email, password_hash,
                       role, status, default_membership_exempt, created_at, updated_at)
                    values (%s, %s, %s, %s, null, 'OWNER', 'ACTIVE', true, now(), now())
                    returning *
                    """,
                    (generate_id("ADM"), identity["student_id"],
                     identity["full_name"], identity["email"]),
                ).fetchone()
            conflicting_membership = conn.execute(
                """
                select membership_id from courseplatform.organization_memberships
                where organization_id = %s and admin_id = %s limit 1
                """,
                (organization_id, admin["admin_id"]),
            ).fetchone()
            if conflicting_membership:
                raise ApiError("OWNER_MEMBERSHIP_EXISTS", "Esta conta já está ligada à instituição.")
            conn.execute(
                """
                insert into courseplatform.organization_memberships
                  (membership_id, organization_id, admin_id, membership_role, status,
                   created_at, updated_at)
                values (%s, %s, %s, 'OWNER', 'ACTIVE', now(), now())
                """,
                (generate_id("MEM"), organization_id, admin["admin_id"]),
            )
            conn.execute(
                "update courseplatform.organizations set updated_at = now() where organization_id = %s",
                (organization_id,),
            )
            _platform_audit(conn, operator["operator_id"], "FIRST_OWNER_ASSIGNED",
                            "ORGANIZATION", organization_id,
                            {"adminId": admin["admin_id"], "reason": reason})
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        if getattr(error, "sqlstate", "") == "23505":
            raise ApiError("OWNER_IDENTITY_CONFLICT", "Esta conta já possui uma associação incompatível.") from None
        raise database_api_error(error) from error
    return success({"organizationId": organization_id, "ownerAssigned": True})


def change_organization_status(token: str, organization_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    target_status = str(payload.get("status") or "").strip().upper()
    if target_status not in {"ACTIVE", "SUSPENDED", "ARCHIVED"}:
        raise ApiError("INVALID_ORGANIZATION_STATUS", "Estado institucional inválido.")
    try:
        with connection() as conn:
            _session, operator = _platform_context_with_conn(conn, token, PLATFORM_WRITE_ROLES)
            _require_m4_schema(conn)
            current = conn.execute(
                "select * from courseplatform.organizations where organization_id = %s for update",
                (organization_id,),
            ).fetchone()
            if not current:
                raise ApiError("ORGANIZATION_NOT_FOUND", "Instituição não encontrada.")
            _require_current_version(current, payload)
            reason = _require_confirmation(current, payload)
            if target_status == current["status"]:
                conn.commit()
                return success({"organization": _serialize_organization(current), "unchanged": True})
            allowed = {"ACTIVE": {"SUSPENDED"}, "SUSPENDED": {"ACTIVE", "ARCHIVED"}, "ARCHIVED": set()}
            if target_status not in allowed[current["status"]]:
                raise ApiError("INVALID_ORGANIZATION_TRANSITION", "Esta mudança de estado não é permitida.")
            if organization_id == "ORG-LMTWEBNAIRS" and target_status == "ARCHIVED":
                raise ApiError("ORGANIZATION_ARCHIVE_PROTECTED", "A instituição inicial não pode ser arquivada nesta fase.")
            if target_status == "ACTIVE" or (organization_id == "ORG-LMTWEBNAIRS" and target_status == "SUSPENDED"):
                owner = conn.execute(
                    """
                    select 1 from courseplatform.organization_memberships m
                    join courseplatform.admins a on a.admin_id = m.admin_id
                    join courseplatform.students s on s.student_id = a.student_id
                    where m.organization_id = %s and m.membership_role = 'OWNER'
                      and m.status = 'ACTIVE' and a.status = 'ACTIVE'
                      and a.role = 'OWNER' and s.status = 'ACTIVE'
                      and s.email_verified_at is not null
                    limit 1
                    """,
                    (organization_id,),
                ).fetchone()
                if not owner:
                    raise ApiError("ORGANIZATION_OWNER_REQUIRED", "Associe uma conta OWNER verificada antes de ativar.")
            updated = conn.execute(
                """
                update courseplatform.organizations
                set status = %s, updated_at = now(),
                    public_listing_status = case when %s = 'ACTIVE'
                      then public_listing_status else 'HIDDEN' end
                where organization_id = %s returning *
                """,
                (target_status, target_status, organization_id),
            ).fetchone()
            if target_status != "ACTIVE":
                conn.execute(
                    """
                    update courseplatform.sessions
                    set active = false, revoked_at = coalesce(revoked_at, now())
                    where organization_id = %s and active = true
                    """,
                    (organization_id,),
                )
            _platform_audit(conn, operator["operator_id"], "ORGANIZATION_STATUS_CHANGED",
                            "ORGANIZATION", organization_id,
                            {"from": current["status"], "to": target_status, "reason": reason})
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        raise database_api_error(error) from error
    return success({"organization": _serialize_organization(updated), "unchanged": False})


def update_organization_draft_configuration(
    token: str, organization_id: str, payload: dict[str, Any]
) -> dict[str, Any]:
    """Store reviewed configuration without activating any commercial or runtime rule."""
    draft = _validate_draft_configuration(payload)
    try:
        with connection() as conn:
            _session, operator = _platform_context_with_conn(conn, token, PLATFORM_WRITE_ROLES)
            _require_m4_schema(conn)
            current = conn.execute(
                "select * from courseplatform.organizations where organization_id = %s for update",
                (organization_id,),
            ).fetchone()
            if not current:
                raise ApiError("ORGANIZATION_NOT_FOUND", "Instituição não encontrada.")
            if current["status"] == "ARCHIVED":
                raise ApiError("ORGANIZATION_ARCHIVED", "A instituição arquivada não pode ser alterada.")
            _require_current_version(current, payload)
            reason = _require_confirmation(current, payload)
            settings = current.get("settings_json") or {}
            if not isinstance(settings, dict):
                raise ApiError("INVALID_ORGANIZATION_SETTINGS", "A configuração institucional é inválida.")
            previous = settings.get("draftConfiguration") or {}
            if previous == draft:
                conn.commit()
                return success({"organization": _serialize_organization(current), "unchanged": True})
            updated = conn.execute(
                """
                update courseplatform.organizations
                set settings_json = %s::jsonb, updated_at = now()
                where organization_id = %s returning *
                """,
                (json.dumps({**settings, "draftConfiguration": draft}), organization_id),
            ).fetchone()
            _platform_audit(
                conn, operator["operator_id"], "ORGANIZATION_DRAFT_CONFIGURATION_UPDATED",
                "ORGANIZATION", organization_id,
                {"reason": reason, "changedSections": [
                    key for key in draft if previous.get(key) != draft[key]
                ], "runtimeActivated": False},
            )
            conn.commit()
    except ApiError:
        raise
    except Exception as error:
        raise database_api_error(error) from error
    return success({"organization": _serialize_organization(updated), "unchanged": False})
