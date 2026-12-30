"""Tenant-scoped editorial publication, distinct from academic course versions."""

import base64
import binascii
import copy
import json
import re
from typing import Any

from psycopg.errors import UniqueViolation

from ..contracts import ApiError, iso, success
from ..db import connection
from ..security import generate_id


EDITORIAL_VERSION = 20261014090000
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
        "language": draft.get("language") or "pt",
        "modality": draft.get("modality") or "",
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
                      e.published_snapshot_json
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
    return success({
        "entries": [row["published_snapshot_json"] for row in visible],
        "nextCursor": (_public_cursor(visible[-1]["organization_slug"], visible[-1]["entry_slug"])
                       if len(rows) > limit else None),
    })


def get_public_entry(organization_slug: str, entry_slug: str) -> dict[str, Any]:
    organization_slug = _validate_slug(organization_slug)
    entry_slug = _validate_slug(entry_slug)
    with connection() as conn:
        _require_schema(conn)
        row = conn.execute(
            """select e.published_snapshot_json
                 from courseplatform.catalog_entries e
                 join courseplatform.organizations o on o.organization_id = e.organization_id
                where o.slug = %s and e.slug = %s and e.status = 'PUBLISHED'
                  and e.published_snapshot_json is not null
                  and o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'""",
            (organization_slug, entry_slug),
        ).fetchone()
        if row:
            return success({"entry": row["published_snapshot_json"]})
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


def _validate_slug(value: str) -> str:
    slug = value.strip().lower()
    if not 3 <= len(slug) <= 80 or not SLUG_PATTERN.fullmatch(slug):
        raise ApiError("CATALOG_SLUG_INVALID", "Use um slug de 3 a 80 caracteres, com letras minúsculas, números e hífenes.")
    return slug


def _draft(payload: dict[str, Any]) -> dict[str, str]:
    return {key: str(payload.get(key) or "").strip()
            for key in ("summary", "audience", "language", "modality") if key in payload}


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
