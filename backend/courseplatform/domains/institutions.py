"""Public profile, brand and directory of each institution."""

import base64
import binascii
import json
import re
from typing import Any
from urllib.parse import urlsplit

from psycopg.errors import InsufficientPrivilege

from ..contracts import ApiError, iso, success
from ..db import connection


LEGACY_ORGANIZATION_ID = "ORG-LMTWEBNAIRS"
PROFILE_LIMITS = {"headline": 160, "description": 2000, "websiteUrl": 500}
STORED_LOGO = "stored"
STORED_LOGO_PATTERN = re.compile(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)")

# The initial institution keeps reading the former global row until it saves its own.
MEDIA_VALUE_SQL = f"""coalesce(
  (select s.value from courseplatform.settings s
    where s.key = 'MEDIA_CONFIG:ORG:' || o.organization_id),
  case when o.organization_id = '{LEGACY_ORGANIZATION_ID}' then
    (select s.value from courseplatform.settings s where s.key = 'MEDIA_CONFIG') end)"""  # nosec B608
# Tells whether a logo exists without sending up to 1 MB of image data per institution.
LOGO_SOURCE_SQL = f"""(select case
    when media.value ~ '"logoUrl"\\s*:\\s*"data:image/' then '{STORED_LOGO}'
    else substring(media.value from '"logoUrl"\\s*:\\s*"(https://[^"\\\\]+)"') end
  from (select {MEDIA_VALUE_SQL} as value) media)"""  # nosec B608


def media_config_key(organization_id: str) -> str:
    if not organization_id:
        raise ApiError("ADMIN_ORGANIZATION_REQUIRED", "A instituição não foi identificada.")
    return f"MEDIA_CONFIG:ORG:{organization_id}"


def public_logo_url(row: dict[str, Any]) -> str:
    source = str(row.get("logo_source") or "")
    if source == STORED_LOGO:
        return f"/api/v1/catalog/institutions/{row['slug']}/logo"
    return source


def _profile(row: dict[str, Any]) -> dict[str, str]:
    stored = row.get("public_profile_json") or {}
    return {key: str(stored.get(key) or "") for key in PROFILE_LIMITS}


def _public_view(row: dict[str, Any]) -> dict[str, Any]:
    return {"slug": row["slug"], "displayName": row["display_name"],
            **_profile(row), "logoUrl": public_logo_url(row)}


def _admin_view(row: dict[str, Any]) -> dict[str, Any]:
    return {"slug": row["slug"], "displayName": row["display_name"], **_profile(row),
            "listingStatus": row["public_listing_status"], "updatedAt": iso(row["updated_at"])}


def _validated_profile(payload: dict[str, Any]) -> dict[str, str]:
    values = {key: str(payload.get(key) or "").strip() for key in PROFILE_LIMITS}
    if any(len(values[key]) > limit for key, limit in PROFILE_LIMITS.items()):
        raise ApiError("INSTITUTION_PROFILE_INVALID", "Um dos campos do perfil é demasiado longo.")
    website = values["websiteUrl"]
    if website:
        try:
            parts = urlsplit(website)
            valid = (parts.scheme == "https" and bool(parts.hostname) and not parts.username
                     and not parts.password and not re.search(r"\s", website))
        except ValueError:
            valid = False
        if not valid:
            raise ApiError("INSTITUTION_WEBSITE_INVALID", "O sítio da instituição deve ser um endereço HTTPS válido.")
    return values


def _require_publishable(profile: dict[str, str]) -> None:
    if not profile["description"]:
        raise ApiError("INSTITUTION_PROFILE_INCOMPLETE",
                       "Escreva a descrição da instituição antes de publicar o perfil.")


def _admin(conn, token: str) -> tuple[dict[str, Any], str]:
    """The institution always comes from the session, never from the request."""
    from ..actions import admin_context_with_conn

    session, admin = admin_context_with_conn(conn, {"adminToken": token}, {"OWNER", "ADMIN"})
    return admin, str(session["organization_id"])


def _audit(conn, admin: dict[str, Any], organization_id: str, action: str) -> None:
    from ..actions import audit

    audit(conn, "ADMIN", admin["admin_id"], action, "ORGANIZATION", organization_id)


def _organization(conn, organization_id: str, expected_updated_at: str | None = None) -> dict[str, Any]:
    query = """select organization_id, slug, display_name, public_profile_json,
                      public_listing_status, updated_at
                 from courseplatform.organizations where organization_id = %s"""
    if expected_updated_at is not None:
        query += " for update"
    row = conn.execute(query, (organization_id,)).fetchone()
    if not row:
        raise ApiError("ORGANIZATION_NOT_FOUND", "Instituição não encontrada.")
    if expected_updated_at is not None and iso(row["updated_at"]) != expected_updated_at:
        raise ApiError("INSTITUTION_PROFILE_CHANGED", "O perfil mudou. Atualize os dados antes de continuar.")
    return row


def _change(token: str, expected_updated_at: str, change) -> dict[str, Any]:
    try:
        with connection() as conn:
            admin, organization_id = _admin(conn, token)
            row = _organization(conn, organization_id, expected_updated_at)
            profile, listing, event = change(row)
            changed = conn.execute(
                """update courseplatform.organizations
                      set public_profile_json = %s::jsonb, public_listing_status = %s, updated_at = now()
                    where organization_id = %s returning *""",
                (json.dumps({**(row["public_profile_json"] or {}), **profile}), listing, organization_id),
            ).fetchone()
            _audit(conn, admin, organization_id, event)
            conn.commit()
    except InsufficientPrivilege as error:
        raise ApiError("DATABASE_MIGRATION_REQUIRED",
                       "A migração do perfil institucional ainda não foi aplicada.") from error
    return success({"profile": _admin_view(changed)})


def get_profile(token: str) -> dict[str, Any]:
    with connection() as conn:
        _, organization_id = _admin(conn, token)
        return success({"profile": _admin_view(_organization(conn, organization_id))})


def update_profile(token: str, payload: dict[str, Any]) -> dict[str, Any]:
    profile = _validated_profile(payload)

    def change(row):
        if row["public_listing_status"] == "PUBLISHED":
            _require_publishable(profile)
        return profile, row["public_listing_status"], "INSTITUTION_PROFILE_UPDATED"

    return _change(token, payload["expectedUpdatedAt"], change)


def set_listing(token: str, payload: dict[str, Any]) -> dict[str, Any]:
    publish = payload["action"] == "PUBLISH"

    def change(row):
        if publish:
            _require_publishable(_profile(row))
            return {}, "PUBLISHED", "INSTITUTION_PROFILE_PUBLISHED"
        return {}, "HIDDEN", "INSTITUTION_PROFILE_HIDDEN"

    return _change(token, payload["expectedUpdatedAt"], change)


def _cursor(row: dict[str, Any]) -> str:
    raw = json.dumps([row["sort_name"], row["slug"]], separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_cursor(cursor: str) -> tuple[str, str]:
    if not cursor:
        return "", ""
    try:
        if len(cursor) > 2048 or not re.fullmatch(r"[A-Za-z0-9_-]+", cursor):
            raise ValueError("Invalid cursor")
        values = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        if (not isinstance(values, list) or len(values) != 2
                or not all(isinstance(value, str) and "\x00" not in value for value in values)):
            raise ValueError("Invalid cursor")
        return values[0], values[1]
    except (ValueError, binascii.Error) as error:
        raise ApiError("CATALOG_CURSOR_INVALID", "O cursor do catálogo é inválido.") from error


def list_public_institutions(limit: int = 24, cursor: str = "", query: str = "") -> dict[str, Any]:
    after_name, after_slug = _decode_cursor(cursor)
    query = query.replace("\x00", "").strip().lower()
    with connection() as conn:
        rows = conn.execute(
            f"""select o.slug, o.display_name, o.public_profile_json,
                      lower(o.display_name) as sort_name, {LOGO_SOURCE_SQL} as logo_source,
                      (select count(*) from courseplatform.catalog_entries e
                        where e.organization_id = o.organization_id and e.status = 'PUBLISHED'
                          and e.published_snapshot_json is not null) as course_count
                 from courseplatform.organizations o
                where o.status = 'ACTIVE' and o.public_listing_status = 'PUBLISHED'
                  and (%s = '' or strpos(lower(o.display_name), %s) > 0
                       or strpos(lower(coalesce(o.public_profile_json->>'headline', '')), %s) > 0)
                  and (lower(o.display_name), o.slug) > (%s, %s)
                order by lower(o.display_name), o.slug limit %s""",  # nosec B608
            (query, query, query, after_name, after_slug, limit + 1),
        ).fetchall()
    visible = rows[:limit]
    return success({
        "institutions": [{**_public_view(row), "courseCount": int(row["course_count"])} for row in visible],
        "nextCursor": _cursor(visible[-1]) if len(rows) > limit else None,
    })


def public_logo(slug: str) -> tuple[str, bytes]:
    """Return the stored logo of a published institution as (mime type, bytes)."""
    with connection() as conn:
        row = conn.execute(
            f"""select {MEDIA_VALUE_SQL} as value from courseplatform.organizations o
                 where o.slug = %s and o.status = 'ACTIVE'
                   and o.public_listing_status = 'PUBLISHED'""",  # nosec B608
            (slug,),
        ).fetchone()
    try:
        media = json.loads((row or {}).get("value") or "{}")
        logo = str(media.get("logoUrl") or "") if isinstance(media, dict) else ""
        match = STORED_LOGO_PATTERN.fullmatch(logo)
        if match:
            return match.group(1), base64.b64decode(match.group(2), validate=True)
    except (ValueError, binascii.Error):
        pass
    raise ApiError("ORGANIZATION_NOT_FOUND", "Logótipo não encontrado.")
