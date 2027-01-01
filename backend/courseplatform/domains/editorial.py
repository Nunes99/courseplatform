"""Tenant-scoped editorial publication, distinct from academic course versions."""

import base64
import binascii
import copy
import hashlib
import json
import math
import re
from datetime import datetime, timezone
from typing import Any

from psycopg.errors import UniqueViolation

from ..contracts import ApiError, iso, success
from ..db import connection
from ..security import generate_id


EDITORIAL_VERSION = 20261014090000
PUBLIC_AREAS = {"Logística", "Energia", "Gestão", "Idiomas", "Tecnologia", "Saúde"}
PUBLIC_ACCESS_TYPES = {"FREE", "PAID", "INVITE"}
SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
TRANSITIONS = {
    ("DRAFT", "SUBMIT"): "IN_REVIEW",
    ("IN_REVIEW", "PUBLISH"): "PUBLISHED",
    ("PUBLISHED", "WITHDRAW"): "WITHDRAWN",
    ("WITHDRAWN", "REOPEN"): "DRAFT",
}


def next_status(current: str, action: str) -> str:
    result = TRANSITIONS.get((current, action))
    if not result:
        raise ApiError("CATALOG_TRANSITION_INVALID", "Esta transição editorial não é permitida.")
    return result


def public_snapshot(
    entry: dict[str, Any],
    course: dict[str, Any],
    version: dict[str, Any],
    organization: dict[str, Any],
) -> dict[str, Any]:
    """Allowlist public fields; never copy academic content or arbitrary columns."""
    draft = copy.deepcopy(entry.get("draft_json") or {})
    return {
        "organizationSlug": organization["slug"],
        "organizationName": organization["display_name"],
        "slug": entry["slug"],
        "title": version["title"],
        "description": version.get("description") or "",
        "summary": draft.get("summary") or "",
        "audience": draft.get("audience") or "",
        "learningOutcomes": draft.get("learningOutcomes") or "",
        "includedMaterials": draft.get("includedMaterials") or "",
        "programOverview": draft.get("programOverview") or "",
        "language": draft.get("language") or "pt",
        "modality": draft.get("modality") or "",
        "area": draft.get("area") or "",
        "accessType": draft.get("accessType") or "",
        "totalHours": float(version.get("total_hours") or 0),
        "versionNumber": int(version["version_number"]),
    }


def _public_cursor(organization_slug: str, entry_slug: str) -> str:
    raw = json.dumps([organization_slug, entry_slug], separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_public_cursor(cursor: str) -> tuple[str, str]:
    if not cursor:
        return "", ""
    if len(cursor) > 256 or not re.fullmatch(r"[A-Za-z0-9_-]+", cursor):
        raise ApiError("CATALOG_CURSOR_INVALID", "O cursor do catálogo é inválido.")
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        values = json.loads(raw)
        if (not isinstance(values, list) or len(values) != 2
                or not all(isinstance(value, str) and SLUG_PATTERN.fullmatch(value)
                           for value in values)):
            raise ValueError("Invalid cursor")
        return values[0], values[1]
    except (ValueError, UnicodeDecodeError, binascii.Error) as error:
        raise ApiError("CATALOG_CURSOR_INVALID", "O cursor do catálogo é inválido.") from error


def _with_public_offerings(conn, rows: list[dict[str, Any]], *, include_all: bool = False) -> list[dict[str, Any]]:
    """Add only the next open cohort to approved public snapshots."""
    course_ids = list({row.get("course_id") for row in rows if row.get("course_id")})
    version_ids = list({row.get("course_version_id") for row in rows if row.get("course_version_id")})
    by_pair: dict[tuple[str, str], dict[str, Any]] = {}
    all_by_pair: dict[tuple[str, str], list[dict[str, Any]]] = {}
    if course_ids and version_ids:
        offerings = conn.execute(
            """select o.course_id, o.course_version_id, o.offering_id, o.start_date,
                      o.rules_json,
                      o.capacity, count(e.enrollment_id) filter
                      (where e.status <> 'CANCELLED') as enrollment_count
                 from courseplatform.course_offerings o
                 left join courseplatform.enrollments e on e.offering_id = o.offering_id
                where o.course_id = any(%s) and o.course_version_id = any(%s)
                  and o.status = 'OPEN' and (o.start_date is null or o.start_date >= now())
                group by o.offering_id
                order by o.start_date asc nulls last, o.offering_id""",
            (course_ids, version_ids),
        ).fetchall()
        for offering in offerings:
            pair = offering["course_id"], offering["course_version_id"]
            capacity = offering.get("capacity")
            enrolled = int(offering.get("enrollment_count") or 0)
            public_offering = {
                "offeringId": offering["offering_id"],
                "startDate": iso(offering.get("start_date")),
                "seatsAvailable": max(0, int(capacity) - enrolled) if capacity is not None else None,
                "registrationDeadline": (offering.get("rules_json") or {}).get("registrationDeadline"),
                "publicEnrollment": (offering.get("rules_json") or {}).get("publicEnrollment") is True,
            }
            by_pair.setdefault(pair, public_offering)
            if include_all:
                all_by_pair.setdefault(pair, [])
                if len(all_by_pair[pair]) < 20:
                    all_by_pair[pair].append(public_offering)
    result = []
    for row in rows:
        entry = dict(row["published_snapshot_json"])
        pair = row.get("course_id"), row.get("course_version_id")
        entry["nextOffering"] = by_pair.get(pair)
        if include_all:
            entry["openOfferings"] = all_by_pair.get(pair, [])
        result.append(entry)
    return result


def list_public_entries(limit: int = 24, cursor: str = "", organization_slug: str = "") -> dict[str, Any]:
    after_organization, after_entry = _decode_public_cursor(cursor)
    if organization_slug:
        organization_slug = _validate_slug(organization_slug)
        if after_organization and after_organization != organization_slug:
            raise ApiError("CATALOG_CURSOR_INVALID", "O cursor não pertence a esta instituição.")
    with connection() as conn:
        _require_schema(conn)
        rows = conn.execute(
            """select o.slug as organization_slug, e.slug as entry_slug,
                      e.course_id, e.course_version_id, e.published_snapshot_json
                 from courseplatform.catalog_entries e
                 join courseplatform.organizations o on o.organization_id = e.organization_id
                where e.status = 'PUBLISHED' and e.published_snapshot_json is not null
                  and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'
                  and (%s = '' or o.slug = %s)
                  and (o.slug, e.slug) > (%s, %s)
                order by o.slug, e.slug limit %s""",
            (organization_slug, organization_slug, after_organization, after_entry, limit + 1),
        ).fetchall()
        visible = rows[:limit]
        entries = _with_public_offerings(conn, visible)
    return success({
        "entries": entries,
        "nextCursor": (_public_cursor(visible[-1]["organization_slug"], visible[-1]["entry_slug"])
                       if len(rows) > limit else None),
    })


def public_area_counts() -> dict[str, Any]:
    with connection() as conn:
        _require_schema(conn)
        rows = conn.execute(
            """select e.published_snapshot_json->>'area' as area, count(*) as total
                 from courseplatform.catalog_entries e
                 join courseplatform.organizations o on o.organization_id = e.organization_id
                where e.status = 'PUBLISHED' and e.published_snapshot_json is not null
                  and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'
                group by e.published_snapshot_json->>'area'"""
        ).fetchall()
    return success({"counts": {row["area"]: int(row["total"])
                               for row in rows if row.get("area") in PUBLIC_AREAS},
                    "total": sum(int(row["total"]) for row in rows)})


def search_public_entries(limit: int = 24, cursor: str = "", organization_slug: str = "",
                          query: str = "", language: str = "", modality: str = "", area: str = "",
                          access_type: str = "", start_month: str = "",
                          min_hours: float | None = None, max_hours: float | None = None,
                          sort: str = "catalog") -> dict[str, Any]:
    """Search only the approved publication snapshot, never academic course data."""
    if not 1 <= limit <= 100 or sort not in {"catalog", "name", "newest", "relevance"}:
        raise ApiError("CATALOG_FILTER_INVALID", "Os filtros do catálogo são inválidos.")
    query, language, modality = query.strip().lower(), language.strip().lower(), modality.strip().lower()
    area = area.strip()
    access_type, start_month = access_type.strip(), start_month.strip()
    if (len(query) > 100 or len(language) > 32 or len(modality) > 40
            or (area and area not in PUBLIC_AREAS)
            or (access_type and access_type not in PUBLIC_ACCESS_TYPES)
            or (start_month and not re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])", start_month))
            or any(value is not None and (not math.isfinite(value) or value < 0 or value > 10000)
                   for value in (min_hours, max_hours))
            or (min_hours is not None and max_hours is not None and min_hours > max_hours)):
        raise ApiError("CATALOG_FILTER_INVALID", "Os filtros do catálogo são inválidos.")
    if organization_slug:
        organization_slug = _validate_slug(organization_slug)
    scope = [organization_slug, query, language, modality, area, access_type,
             start_month, min_hours, max_hours, sort]
    signature = hashlib.sha256(json.dumps(scope, separators=(",", ":")).encode()).hexdigest()[:16]
    after = None
    if cursor:
        try:
            if len(cursor) > 1024 or not re.fullmatch(r"[A-Za-z0-9_-]+", cursor):
                raise ValueError("Invalid cursor")
            after = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
            if (not isinstance(after, list) or len(after) != 4 or after[0] != signature
                    or not all(isinstance(part, str) and SLUG_PATTERN.fullmatch(part)
                               for part in after[2:])):
                raise ValueError("Invalid cursor")
            valid_key = (isinstance(after[1], str) if sort != "relevance" else
                         isinstance(after[1], list) and len(after[1]) == 2
                         and type(after[1][0]) is int and isinstance(after[1][1], str))
            if not valid_key:
                raise ValueError("Invalid cursor")
        except (ValueError, UnicodeDecodeError, binascii.Error) as error:
            raise ApiError("CATALOG_CURSOR_INVALID", "O cursor não corresponde aos filtros atuais.") from error

    title = "lower(coalesce(e.published_snapshot_json->>'title', ''))"
    rank = ("case when left(" + title + ", length(f.q)) = f.q then 0 "
            "when position(f.q in " + title + ") > 0 then 1 "
            "when position(f.q in lower(coalesce(e.published_snapshot_json->>'organizationName', ''))) > 0 then 2 else 3 end")
    fields = {"catalog": "organization_slug, entry_slug", "name": "title_sort, organization_slug, entry_slug",
              "newest": "published_at, organization_slug, entry_slug",
              "relevance": "relevance_score, title_sort, organization_slug, entry_slug"}
    direction = "<" if sort == "newest" else ">"
    order = ("published_at desc, organization_slug desc, entry_slug desc" if sort == "newest"
             else fields[sort])
    after_values = ([after[2], after[3]] if sort == "catalog" else
                    [after[1], after[2], after[3]] if sort in {"name", "newest"} else
                    [after[1][0], after[1][1], after[2], after[3]]) if after else []
    predicate = (f"where ({fields[sort]}) {direction} ({', '.join(['%s'] * len(after_values))})"
                 if after else "")
    sql = f"""with filters as (select %s::text as q), visible as (
      select o.slug as organization_slug, e.slug as entry_slug, e.course_id,
             e.course_version_id, e.published_snapshot_json,
             e.published_at, {title} as title_sort, {rank} as relevance_score
        from courseplatform.catalog_entries e
        join courseplatform.organizations o on o.organization_id = e.organization_id
        cross join filters f
       where e.status = 'PUBLISHED' and e.published_snapshot_json is not null
         and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'
         and (%s = '' or o.slug = %s)
         and (%s = '' or position(f.q in lower(coalesce(e.published_snapshot_json->>'title', '') || ' ' ||
             coalesce(e.published_snapshot_json->>'summary', '') || ' ' ||
             coalesce(e.published_snapshot_json->>'description', '') || ' ' ||
             coalesce(e.published_snapshot_json->>'audience', '') || ' ' ||
             coalesce(e.published_snapshot_json->>'organizationName', ''))) > 0)
         and (%s = '' or lower(coalesce(e.published_snapshot_json->>'language', '')) = %s)
         and (%s = '' or lower(coalesce(e.published_snapshot_json->>'modality', '')) = %s)
         and (%s = '' or coalesce(e.published_snapshot_json->>'area', '') = %s)
         and (%s = '' or coalesce(e.published_snapshot_json->>'accessType', '') = %s)
         and (%s = '' or exists (
           select 1 from courseplatform.course_offerings offering
            where offering.course_id = e.course_id
              and offering.course_version_id = e.course_version_id
              and offering.status = 'OPEN'
              and offering.start_date >= now()
              and to_char(offering.start_date at time zone 'UTC', 'YYYY-MM') = %s
         ))
         and (%s::numeric is null or (e.published_snapshot_json->>'totalHours')::numeric >= %s)
         and (%s::numeric is null or (e.published_snapshot_json->>'totalHours')::numeric <= %s)
    ) select organization_slug, entry_slug, course_id, course_version_id,
             published_snapshot_json, published_at,
             title_sort, relevance_score from visible {predicate}
      order by {order} limit %s"""
    params = [query, organization_slug, organization_slug, query, language, language,
              modality, modality, area, area, access_type, access_type,
              start_month, start_month, min_hours, min_hours, max_hours, max_hours,
              *after_values, limit + 1]
    with connection() as conn:
        _require_schema(conn)
        rows = conn.execute(sql, params).fetchall()
        visible = rows[:limit]
        entries = _with_public_offerings(conn, visible)
    next_cursor = None
    if len(rows) > limit:
        last = visible[-1]
        key = ({"catalog": last["organization_slug"], "name": last["title_sort"],
                "newest": iso(last["published_at"]),
                "relevance": [last["relevance_score"], last["title_sort"]]})[sort]
        raw = json.dumps([signature, key, last["organization_slug"], last["entry_slug"]],
                         separators=(",", ":")).encode()
        next_cursor = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    return success({"entries": entries,
                    "nextCursor": next_cursor})


def get_public_entry(organization_slug: str, entry_slug: str) -> dict[str, Any]:
    organization_slug = _validate_slug(organization_slug)
    entry_slug = _validate_slug(entry_slug)
    with connection() as conn:
        _require_schema(conn)
        row = conn.execute(
            """select e.course_id, e.course_version_id, e.published_snapshot_json
                 from courseplatform.catalog_entries e
                 join courseplatform.organizations o on o.organization_id = e.organization_id
                where o.slug = %s and e.slug = %s and e.status = 'PUBLISHED'
                  and e.published_snapshot_json is not null
                  and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'""",
            (organization_slug, entry_slug),
        ).fetchone()
        if row:
            return success({"entry": _with_public_offerings(conn, [row], include_all=True)[0]})
        redirected = conn.execute(
            """select e.slug
                 from courseplatform.catalog_slug_redirects r
                 join courseplatform.catalog_entries e
                   on e.entry_id = r.entry_id and e.organization_id = r.organization_id
                 join courseplatform.organizations o on o.organization_id = e.organization_id
                where o.slug = %s and r.old_slug = %s and e.status = 'PUBLISHED'
                  and e.published_snapshot_json is not null
                  and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'""",
            (organization_slug, entry_slug),
        ).fetchone()
    if redirected:
        return success({"redirectSlug": redirected["slug"]})
    raise ApiError("CATALOG_ENTRY_NOT_FOUND", "Curso não encontrado no catálogo público.")


def enroll_free_entry(token: str, organization_slug: str, entry_slug: str,
                      offering_id: str, confirm_association: bool = False) -> dict[str, Any]:
    """Enroll a verified student in a published free course and an opted-in open cohort."""
    from .. import actions

    organization_slug = _validate_slug(organization_slug)
    entry_slug = _validate_slug(entry_slug)
    if not offering_id or len(offering_id) > 128:
        raise ApiError("OFFERING_NOT_FOUND", "Selecione uma turma válida.")
    with connection() as conn:
        _require_schema(conn)
        session, student = actions.student_context_with_conn(conn, {"sessionToken": token})
        if not student.get("email_verified_at"):
            raise ApiError("STUDENT_NOT_VERIFIED", "Confirme o email antes de se matricular.")
        entry = conn.execute(
            """select e.course_id, e.course_version_id, e.published_snapshot_json,
                      o.organization_id
                 from courseplatform.catalog_entries e
                 join courseplatform.organizations o on o.organization_id = e.organization_id
                where o.slug = %s and e.slug = %s and e.status = 'PUBLISHED'
                  and e.published_snapshot_json is not null
                  and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'""",
            (organization_slug, entry_slug),
        ).fetchone()
        if not entry:
            raise ApiError("CATALOG_ENTRY_NOT_FOUND", "Curso não encontrado no catálogo público.")
        if session["organization_id"] != entry["organization_id"]:
            if not confirm_association:
                raise ApiError("ORGANIZATION_ASSOCIATION_CONFIRMATION_REQUIRED",
                               "Confirme a associação à instituição deste curso.")
            membership = conn.execute(
                """select membership_id, status from courseplatform.organization_memberships
                    where organization_id = %s and student_id = %s
                      and membership_role = 'STUDENT' for update""",
                (entry["organization_id"], student["student_id"]),
            ).fetchone()
            if membership and membership["status"] != "ACTIVE":
                raise ApiError("ORGANIZATION_ACCESS_DENIED", "A sua associação a esta instituição não está ativa.")
            if not membership:
                conn.execute(
                    """insert into courseplatform.organization_memberships
                         (membership_id, organization_id, student_id, membership_role, status)
                       values (%s, %s, %s, 'STUDENT', 'ACTIVE') on conflict do nothing""",
                    (generate_id("MEM"), entry["organization_id"], student["student_id"]),
                )
                membership = conn.execute(
                    """select status from courseplatform.organization_memberships
                        where organization_id = %s and student_id = %s
                          and membership_role = 'STUDENT'""",
                    (entry["organization_id"], student["student_id"]),
                ).fetchone()
                if not membership or membership["status"] != "ACTIVE":
                    raise ApiError("ORGANIZATION_ACCESS_DENIED", "Não foi possível associar a conta a esta instituição.")
        if entry["published_snapshot_json"].get("accessType") != "FREE":
            raise ApiError("PUBLIC_ENROLLMENT_UNAVAILABLE", "Este curso não tem matrícula gratuita aberta.")
        offering = conn.execute(
            """select * from courseplatform.course_offerings
                where offering_id = %s and course_id = %s and course_version_id = %s
                  and status = 'OPEN' and (start_date is null or start_date >= now())
                for update""",
            (offering_id, entry["course_id"], entry["course_version_id"]),
        ).fetchone()
        if not offering or (offering.get("rules_json") or {}).get("publicEnrollment") is not True:
            raise ApiError("PUBLIC_ENROLLMENT_UNAVAILABLE", "A matrícula pública não está aberta nesta turma.")
        deadline = (offering.get("rules_json") or {}).get("registrationDeadline")
        if deadline:
            try:
                expires = datetime.fromisoformat(str(deadline).replace("Z", "+00:00"))
                if expires.tzinfo is None:
                    expires = expires.replace(tzinfo=timezone.utc)
            except ValueError as error:
                raise ApiError("PUBLIC_ENROLLMENT_UNAVAILABLE", "O prazo desta turma é inválido.") from error
            if datetime.now(timezone.utc) > expires:
                raise ApiError("PUBLIC_ENROLLMENT_CLOSED", "O prazo de inscrição desta turma terminou.")
        existing = conn.execute(
            """select status from courseplatform.enrollments
                where student_id = %s and offering_id = %s""",
            (student["student_id"], offering_id),
        ).fetchone()
        if existing and existing["status"] == "CANCELLED":
            raise ApiError("PUBLIC_ENROLLMENT_UNAVAILABLE", "Esta matrícula foi cancelada. Contacte a instituição.")
        enrollment = actions.ensure_offering_enrollment_with_conn(conn, student["student_id"], offering)
        audit_scope = actions._AUDIT_ORGANIZATION_ID.set(str(entry["organization_id"]))
        try:
            actions.audit(conn, "STUDENT", student["student_id"], "PUBLIC_COURSE_ENROLLED",
                          "ENROLLMENT", enrollment["enrollment_id"],
                          {"organizationId": entry["organization_id"], "offeringId": offering_id})
        finally:
            actions._AUDIT_ORGANIZATION_ID.reset(audit_scope)
        conn.commit()
    return success({"enrollment": actions.public_enrollment(enrollment),
                    "organizationId": entry["organization_id"]})


def _validate_slug(value: str) -> str:
    slug = value.strip().lower()
    if not 3 <= len(slug) <= 80 or not SLUG_PATTERN.fullmatch(slug):
        raise ApiError("CATALOG_SLUG_INVALID", "Use um slug de 3 a 80 caracteres, com letras minúsculas, números e hífenes.")
    return slug


def _draft(payload: dict[str, Any]) -> dict[str, str]:
    area = str(payload.get("area") or "").strip()
    if area and area not in PUBLIC_AREAS:
        raise ApiError("CATALOG_AREA_INVALID", "Selecione uma área de formação válida.")
    access_type = str(payload.get("accessType") or "").strip()
    if access_type and access_type not in PUBLIC_ACCESS_TYPES:
        raise ApiError("CATALOG_ACCESS_INVALID", "Selecione uma condição de inscrição válida.")
    return {key: str(payload.get(key) or "").strip()
            for key in ("summary", "audience", "language", "modality", "area", "accessType",
                        "learningOutcomes", "includedMaterials", "programOverview") if key in payload}


def _view(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "entryId": row["entry_id"], "courseId": row["course_id"],
        "courseVersionId": row["course_version_id"], "slug": row["slug"],
        "status": row["status"], "draft": row.get("draft_json") or {},
        "publicationNumber": row["publication_number"],
        "updatedAt": iso(row["updated_at"]),
        "publishedAt": iso(row.get("published_at")),
    }


def _require_schema(conn) -> None:
    row = conn.execute(
        "select version from courseplatform.schema_versions where component = 'editorial'"
    ).fetchone()
    if not row or int(row["version"]) < EDITORIAL_VERSION:
        raise ApiError("DATABASE_MIGRATION_REQUIRED", "A migração editorial M5 ainda não foi aplicada.")


def _admin(conn, token: str) -> tuple[dict[str, Any], str]:
    from ..actions import admin_context_with_conn

    session, admin = admin_context_with_conn(conn, {"adminToken": token}, {"OWNER", "ADMIN"})
    return admin, str(session["organization_id"])


def _event(conn, row: dict[str, Any], admin_id: str, action: str, snapshot: dict[str, Any] | None = None) -> None:
    conn.execute(
        """insert into courseplatform.catalog_publication_log
             (entry_id, organization_id, actor_admin_id, action, publication_number, snapshot_json)
           values (%s, %s, %s, %s, %s, %s)""",
        (row["entry_id"], row["organization_id"], admin_id, action,
         row["publication_number"], json.dumps(snapshot) if snapshot is not None else None),
    )


def list_entries(token: str, limit: int = 50, cursor: str = "") -> dict[str, Any]:
    with connection() as conn:
        _, organization_id = _admin(conn, token)
        _require_schema(conn)
        rows = conn.execute(
            """select * from courseplatform.catalog_entries
               where organization_id = %s and entry_id > %s
               order by entry_id limit %s""",
            (organization_id, cursor, limit + 1),
        ).fetchall()
    visible = rows[:limit]
    return success({"entries": [_view(row) for row in visible],
                    "nextCursor": visible[-1]["entry_id"] if len(rows) > limit else None})


def create_entry(token: str, payload: dict[str, Any]) -> dict[str, Any]:
    slug = _validate_slug(payload["slug"])
    with connection() as conn:
        admin, organization_id = _admin(conn, token)
        _require_schema(conn)
        course = conn.execute(
            """select c.course_id from courseplatform.courses c
               join courseplatform.course_versions v on v.course_id = c.course_id
               where c.organization_id = %s and c.course_id = %s
                 and v.course_version_id = %s and c.status = 'ACTIVE'""",
            (organization_id, payload["courseId"], payload["courseVersionId"]),
        ).fetchone()
        if not course:
            raise ApiError("COURSE_NOT_FOUND", "Curso ou versão não encontrado nesta instituição.")
        reserved = conn.execute(
            "select 1 from courseplatform.catalog_slug_redirects where organization_id = %s and old_slug = %s",
            (organization_id, slug),
        ).fetchone()
        if reserved:
            raise ApiError("CATALOG_SLUG_UNAVAILABLE", "Este slug já foi usado nesta instituição.")
        try:
            row = conn.execute(
                """insert into courseplatform.catalog_entries
                     (entry_id, organization_id, course_id, course_version_id, slug,
                      draft_json, created_by_admin_id, updated_by_admin_id)
                   values (%s, %s, %s, %s, %s, %s, %s, %s) returning *""",
                (generate_id("CAT"), organization_id, payload["courseId"],
                 payload["courseVersionId"], slug, json.dumps(_draft(payload)),
                 admin["admin_id"], admin["admin_id"]),
            ).fetchone()
        except UniqueViolation:
            raise ApiError("CATALOG_SLUG_UNAVAILABLE", "Este slug já está em uso nesta instituição.") from None
        _event(conn, row, admin["admin_id"], "CREATED")
        conn.commit()
    return success({"entry": _view(row)})


def _entry(conn, organization_id: str, entry_id: str, *, lock: bool = False) -> dict[str, Any]:
    row = conn.execute(
        """select * from courseplatform.catalog_entries
           where organization_id = %s and entry_id = %s""" + (" for update" if lock else ""),
        (organization_id, entry_id),
    ).fetchone()
    if not row:
        raise ApiError("CATALOG_ENTRY_NOT_FOUND", "Entrada editorial não encontrada.")
    return row


def _check_revision(row: dict[str, Any], expected: str) -> None:
    if iso(row["updated_at"]) != expected:
        raise ApiError("CATALOG_ENTRY_CHANGED", "Esta entrada mudou. Atualize os dados antes de continuar.")


def _source(conn, row: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    course = conn.execute(
        "select title from courseplatform.courses where course_id = %s and organization_id = %s and status = 'ACTIVE'",
        (row["course_id"], row["organization_id"]),
    ).fetchone()
    version = conn.execute(
        "select * from courseplatform.course_versions where course_version_id = %s and course_id = %s",
        (row["course_version_id"], row["course_id"]),
    ).fetchone()
    organization = conn.execute(
        "select slug, display_name from courseplatform.organizations where organization_id = %s and status = 'ACTIVE'",
        (row["organization_id"],),
    ).fetchone()
    if not course or not version or not organization:
        raise ApiError("CATALOG_SOURCE_UNAVAILABLE", "O curso, a versão ou a instituição deixou de estar disponível.")
    return course, version, organization


def preview_entry(token: str, entry_id: str) -> dict[str, Any]:
    with connection() as conn:
        _, organization_id = _admin(conn, token)
        _require_schema(conn)
        row = _entry(conn, organization_id, entry_id)
        course, version, organization = _source(conn, row)
    return success({"entry": _view(row), "preview": public_snapshot(row, course, version, organization)})


def update_entry(token: str, entry_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    with connection() as conn:
        admin, organization_id = _admin(conn, token)
        _require_schema(conn)
        row = _entry(conn, organization_id, entry_id, lock=True)
        _check_revision(row, payload["expectedUpdatedAt"])
        if row["status"] != "DRAFT":
            raise ApiError("CATALOG_TRANSITION_INVALID", "Apenas um rascunho pode ser editado.")
        slug = _validate_slug(payload.get("slug") or row["slug"])
        if slug != row["slug"]:
            redirect = conn.execute(
                "select 1 from courseplatform.catalog_slug_redirects where organization_id = %s and old_slug = %s",
                (organization_id, slug),
            ).fetchone()
            if redirect:
                raise ApiError("CATALOG_SLUG_UNAVAILABLE", "Este slug já foi usado nesta instituição.")
        draft = {**(row.get("draft_json") or {}), **_draft(payload)}
        try:
            changed = conn.execute(
                """update courseplatform.catalog_entries set slug = %s, draft_json = %s,
                     updated_by_admin_id = %s, updated_at = now()
                   where entry_id = %s and organization_id = %s returning *""",
                (slug, json.dumps(draft), admin["admin_id"], entry_id, organization_id),
            ).fetchone()
        except UniqueViolation:
            raise ApiError("CATALOG_SLUG_UNAVAILABLE", "Este slug já está em uso nesta instituição.") from None
        if slug != row["slug"] and row["publication_number"] > 0:
            conn.execute(
                """insert into courseplatform.catalog_slug_redirects (organization_id, old_slug, entry_id)
                   values (%s, %s, %s) on conflict (organization_id, old_slug) do nothing""",
                (organization_id, row["slug"], entry_id),
            )
            _event(conn, changed, admin["admin_id"], "SLUG_CHANGED")
        _event(conn, changed, admin["admin_id"], "UPDATED")
        conn.commit()
    return success({"entry": _view(changed)})


def transition_entry(token: str, entry_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    action = payload["action"]
    with connection() as conn:
        admin, organization_id = _admin(conn, token)
        _require_schema(conn)
        row = _entry(conn, organization_id, entry_id, lock=True)
        _check_revision(row, payload["expectedUpdatedAt"])
        status = next_status(row["status"], action)
        snapshot = None
        if action == "PUBLISH":
            course, version, organization = _source(conn, row)
            if version["status"] != "PUBLISHED":
                raise ApiError("CATALOG_VERSION_NOT_PUBLISHED", "Publique primeiro a versão académica do curso.")
            snapshot = public_snapshot(row, course, version, organization)
            changed = conn.execute(
                """update courseplatform.catalog_entries
                   set status = 'PUBLISHED', published_snapshot_json = %s,
                       publication_number = publication_number + 1,
                       published_by_admin_id = %s, published_at = now(),
                       withdrawn_at = null, updated_by_admin_id = %s, updated_at = now()
                   where entry_id = %s and organization_id = %s returning *""",
                (json.dumps(snapshot), admin["admin_id"], admin["admin_id"], entry_id, organization_id),
            ).fetchone()
        else:
            changed = conn.execute(
                """update courseplatform.catalog_entries
                   set status = %s, withdrawn_at = case when %s = 'WITHDRAW' then now() else null end,
                       updated_by_admin_id = %s, updated_at = now()
                   where entry_id = %s and organization_id = %s returning *""",
                (status, action, admin["admin_id"], entry_id, organization_id),
            ).fetchone()
        _event(conn, changed, admin["admin_id"],
               {"SUBMIT": "SUBMITTED", "PUBLISH": "PUBLISHED", "WITHDRAW": "WITHDRAWN",
                "REOPEN": "UPDATED"}[action],
               snapshot)
        conn.commit()
    return success({"entry": _view(changed)})
