"""Export one institution's reachable records and stored files without mutating it.

Run interactively with a verified global operator session. The archive is a
portability package, not a PostgreSQL/Supabase disaster-recovery backup.
"""

import argparse
import base64
from collections import defaultdict, deque
from datetime import date, datetime, timezone
from decimal import Decimal
import getpass
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import zipfile

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.courseplatform.security import generate_id, hash_secret  # noqa: E402
from backend.courseplatform.storage import download_private_object  # noqa: E402


# Only institution-owned data is traversed. Shared identities are exported as
# profiles below, without passwords, reset tokens or sessions. A new domain
# table must be reviewed and added here before it is included in exports.
EXPORT_TABLES = frozenset({
    "organizations", "organization_onboarding_requests", "organization_memberships",
    "courses", "course_versions", "course_offerings", "enrollments", "groups",
    "group_members", "lessons", "lesson_content", "lesson_progress", "questions",
    "question_options", "question_bank_items", "question_bank_options",
    "question_bank_versions", "assessment_policy_exceptions", "attempts",
    "answers", "files", "reviews", "grade_change_log", "media_content",
    "certificate_settings", "certificate_requests", "certificate_survey_responses",
    "certificates", "chat_rooms", "chat_messages", "chat_reads",
    "chat_message_receipts", "chat_message_reports", "notifications",
    "notification_deliveries", "reviewer_scopes", "audit_log",
})
MAX_RECORDS = 100_000
MAX_TOTAL_RECORD_BYTES = 500 * 1024 * 1024
MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_TOTAL_FILE_BYTES = 1024 * 1024 * 1024


def _json_default(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, bytes):
        return {"encoding": "base64", "content": base64.b64encode(value).decode("ascii")}
    raise TypeError(f"Tipo de dado não exportável: {type(value).__name__}")


def _json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      default=_json_default, separators=(",", ":")).encode("utf-8")


def _require_global_operator(conn, token: str) -> str:
    row = conn.execute(
        """
        select op.operator_id
        from courseplatform.platform_sessions ses
        join courseplatform.platform_operators op on op.operator_id = ses.operator_id
        join courseplatform.students student on student.student_id = op.student_id
        where ses.session_token = %s and ses.active = true and ses.expires_at > now()
          and op.status = 'ACTIVE' and student.status = 'ACTIVE'
          and op.operator_role in ('GLOBAL_OWNER', 'PLATFORM_ADMIN')
        """,
        (hash_secret(token),),
    ).fetchone()
    if not row:
        raise ValueError("É necessária uma sessão ativa de GLOBAL_OWNER ou PLATFORM_ADMIN.")
    return row["operator_id"]


def _primary_keys(conn) -> dict[str, list[str]]:
    rows = conn.execute(
        """
        select table_class.relname as table_name,
               array_agg(attribute.attname order by key.ordinality) as columns
        from pg_index index_definition
        join pg_class table_class on table_class.oid = index_definition.indrelid
        join pg_namespace namespace on namespace.oid = table_class.relnamespace
        join lateral unnest(index_definition.indkey) with ordinality
          as key(attribute_number, ordinality) on true
        join pg_attribute attribute on attribute.attrelid = table_class.oid
          and attribute.attnum = key.attribute_number
        where namespace.nspname = 'courseplatform' and index_definition.indisprimary
        group by table_class.relname
        """
    ).fetchall()
    result = {row["table_name"]: row["columns"] for row in rows}
    if not EXPORT_TABLES.issubset(result):
        raise ValueError("O esquema mudou; reveja as tabelas de exportação antes de continuar.")
    return result


def _foreign_keys(conn) -> dict[str, list[dict]]:
    rows = conn.execute(
        """
        select child.relname as child_table, parent.relname as parent_table,
               array_agg(child_column.attname order by key.ordinality) as child_columns,
               array_agg(parent_column.attname order by key.ordinality) as parent_columns
        from pg_constraint constraint_definition
        join pg_class child on child.oid = constraint_definition.conrelid
        join pg_class parent on parent.oid = constraint_definition.confrelid
        join pg_namespace namespace on namespace.oid = child.relnamespace
        join lateral unnest(constraint_definition.conkey, constraint_definition.confkey)
          with ordinality as key(child_number, parent_number, ordinality) on true
        join pg_attribute child_column on child_column.attrelid = child.oid
          and child_column.attnum = key.child_number
        join pg_attribute parent_column on parent_column.attrelid = parent.oid
          and parent_column.attnum = key.parent_number
        where constraint_definition.contype = 'f' and namespace.nspname = 'courseplatform'
        group by constraint_definition.oid, child.relname, parent.relname
        """
    ).fetchall()
    by_parent = defaultdict(list)
    for row in rows:
        if row["child_table"] in EXPORT_TABLES and row["parent_table"] in EXPORT_TABLES:
            by_parent[row["parent_table"]].append(row)
    return by_parent


def collect_institution_records(conn, organization_id: str) -> dict[str, list[dict]]:
    """Follow only declared foreign keys from the selected organization."""
    keys = _primary_keys(conn)
    children = _foreign_keys(conn)
    organization = conn.execute(
        "select * from courseplatform.organizations where organization_id = %s",
        (organization_id,),
    ).fetchone()
    if not organization:
        raise ValueError("Instituição não encontrada.")
    records = defaultdict(list)
    seen = defaultdict(set)
    pending = deque([("organizations", [organization])])
    total = 0
    while pending:
        parent_table, new_rows = pending.popleft()
        accepted = []
        for row in new_rows:
            if row.get("organization_id") not in (None, organization_id):
                raise ValueError("Foi encontrada uma relação entre instituições; exportação interrompida.")
            identity = tuple(row[column] for column in keys[parent_table])
            if identity not in seen[parent_table]:
                seen[parent_table].add(identity)
                records[parent_table].append(row)
                accepted.append(row)
                total += 1
                if total > MAX_RECORDS:
                    raise ValueError("Exportação demasiado grande; use um processo operacional dedicado.")
        if not accepted:
            continue
        for relation in children[parent_table]:
            child_table = relation["child_table"]
            parent_columns = relation["parent_columns"]
            child_columns = relation["child_columns"]
            for offset in range(0, len(accepted), 200):
                values = list(dict.fromkeys(
                    tuple(row[column] for column in parent_columns)
                    for row in accepted[offset:offset + 200]
                    if all(row[column] is not None for column in parent_columns)
                ))
                if not values:
                    continue
                columns = sql.SQL(", ").join(sql.Identifier(column) for column in child_columns)
                placeholders = sql.SQL(", ").join(
                    sql.SQL("(") + sql.SQL(", ").join(sql.Placeholder() for _ in child_columns)
                    + sql.SQL(")") for _ in values
                )
                query = sql.SQL("select * from {}.{} where ({}) in (values {})").format(
                    sql.Identifier("courseplatform"), sql.Identifier(child_table),
                    columns, placeholders,
                )
                found = conn.execute(query, tuple(item for value in values for item in value)).fetchall()
                if found:
                    pending.append((child_table, found))
    return dict(records)


def _shared_profiles(conn, memberships: list[dict]) -> dict[str, list[dict]]:
    student_ids = sorted({row["student_id"] for row in memberships if row.get("student_id")})
    admin_ids = sorted({row["admin_id"] for row in memberships if row.get("admin_id")})
    admins = conn.execute(
        "select admin_id, student_id, full_name, email, role, status "
        "from courseplatform.admins where admin_id = any(%s)", (admin_ids,),
    ).fetchall() if admin_ids else []
    student_ids = sorted(set(student_ids) | {row["student_id"] for row in admins if row.get("student_id")})
    students = conn.execute(
        "select student_id, public_student_id, full_name, email, status, country, "
        "organization, phone, job_title, interests, profile_photo_url "
        "from courseplatform.students where student_id = any(%s)", (student_ids,),
    ).fetchall() if student_ids else []
    return {"admins": admins, "students": students}


def _storage_references(conn, records: dict[str, list[dict]], organization_id: str) -> list[dict]:
    references = set()
    for row in records.get("files", []):
        if row.get("storage_bucket") and row.get("storage_path"):
            references.add((row["storage_bucket"], row["storage_path"]))
    for row in records.get("certificate_requests", []):
        if row.get("payment_receipt_bucket") and row.get("payment_receipt_path"):
            references.add((row["payment_receipt_bucket"], row["payment_receipt_path"]))
    # Legacy objects lack an institution prefix. When this is the only tenant,
    # every Storage object belongs to the initial institution by definition.
    organization_count = conn.execute("select count(*) as total from courseplatform.organizations").fetchone()["total"]
    if organization_count == 1:
        objects = conn.execute("select bucket_id, name from storage.objects order by bucket_id, name").fetchall()
        references.update((row["bucket_id"], row["name"]) for row in objects)
    else:
        course_ids = {row["course_id"] for row in records.get("courses", [])}
        for prefix in [organization_id, *sorted(course_ids)]:
            objects = conn.execute(
                "select bucket_id, name from storage.objects where name like %s order by bucket_id, name",
                (prefix.replace("%", "\\%").replace("_", "\\_") + "/%",),
            ).fetchall()
            references.update((row["bucket_id"], row["name"]) for row in objects)
    return [{"bucket": bucket, "path": path} for bucket, path in sorted(references)]


def create_export(organization_id: str, token: str, destination: Path) -> dict:
    database_url = os.getenv("COURSEPLATFORM_EXPORT_DATABASE_URL", "").strip()
    if not database_url:
        raise ValueError("Defina COURSEPLATFORM_EXPORT_DATABASE_URL para uma ligação operacional autorizada.")
    destination = destination.resolve()
    if destination.is_relative_to(ROOT) or destination.exists():
        raise ValueError("Escolha um ficheiro novo numa pasta segura fora do repositório.")
    if destination.suffix.lower() != ".zip" or not destination.parent.is_dir():
        raise ValueError("Indique um ficheiro .zip numa pasta existente.")
    temporary_path = None
    try:
        with psycopg.connect(database_url, row_factory=dict_row,
                             prepare_threshold=None) as conn:
            conn.execute("set transaction isolation level repeatable read read only")
            operator_id = _require_global_operator(conn, token)
            records = collect_institution_records(conn, organization_id)
            profiles = _shared_profiles(conn, records.get("organization_memberships", []))
            references = _storage_references(conn, records, organization_id)
            with tempfile.NamedTemporaryFile(prefix="institution-export-", suffix=".partial",
                                             dir=destination.parent, delete=False) as temporary:
                temporary_path = Path(temporary.name)
            manifest = {
                "formatVersion": 1,
                "organizationId": organization_id,
                "exportedAt": datetime.now(timezone.utc).isoformat(),
                "recordCounts": {name: len(rows) for name, rows in sorted(records.items())},
                "sharedProfiles": {name: len(rows) for name, rows in profiles.items()},
                "excluded": ["password hashes", "sessions", "recovery tokens",
                             "notification credentials", "global platform configuration"],
                "objects": [],
                "files": {},
                "restoreReady": False,
            }
            total_file_bytes = 0
            total_record_bytes = 0
            with zipfile.ZipFile(temporary_path, "w", compression=zipfile.ZIP_DEFLATED,
                                 compresslevel=6, allowZip64=True) as archive:
                for name, rows in sorted({**records, **profiles}.items()):
                    archive_name = f"records/{name}.jsonl"
                    digest = hashlib.sha256()
                    with archive.open(archive_name, "w") as stream:
                        for row in rows:
                            content = _json_bytes(row) + b"\n"
                            total_record_bytes += len(content)
                            if total_record_bytes > MAX_TOTAL_RECORD_BYTES:
                                raise ValueError("Registos demasiado grandes para esta exportação.")
                            stream.write(content)
                            digest.update(content)
                    manifest["files"][archive_name] = digest.hexdigest()
                for index, reference in enumerate(references, 1):
                    content = download_private_object(
                        reference["bucket"], reference["path"], MAX_FILE_BYTES
                    )
                    total_file_bytes += len(content)
                    if total_file_bytes > MAX_TOTAL_FILE_BYTES:
                        raise ValueError("Ficheiros demasiado grandes para esta exportação.")
                    archive_name = f"objects/{index:06d}.bin"
                    archive.writestr(archive_name, content)
                    reference["archivePath"] = archive_name
                    reference["sizeBytes"] = len(content)
                    reference["sha256"] = hashlib.sha256(content).hexdigest()
                    manifest["objects"].append(reference)
                archive.writestr("manifest.json", _json_bytes(manifest))
            verify_export(temporary_path)
            conn.commit()
        with psycopg.connect(database_url, row_factory=dict_row,
                             prepare_threshold=None) as audit_conn:
            audit_conn.execute(
                """
                insert into courseplatform.platform_audit_log
                  (event_id, operator_id, action, entity_type, entity_id, details_json, created_at)
                values (%s, %s, 'ORGANIZATION_EXPORT_CREATED', 'ORGANIZATION', %s, %s::jsonb, now())
                """,
                (generate_id("PEV"), operator_id, organization_id,
                 json.dumps({"recordCounts": manifest["recordCounts"],
                             "objectCount": len(manifest["objects"])})),
            )
            audit_conn.commit()
        os.rename(temporary_path, destination)
        return manifest
    finally:
        if temporary_path is not None and temporary_path.exists():
            temporary_path.unlink()


def verify_export(archive_path: Path) -> dict:
    with zipfile.ZipFile(archive_path) as archive:
        names = set(archive.namelist())
        if "manifest.json" not in names:
            raise ValueError("O pacote não contém um manifesto.")
        manifest = json.loads(archive.read("manifest.json"))
        if manifest.get("formatVersion") != 1 or not manifest.get("organizationId"):
            raise ValueError("O formato da exportação é inválido.")
        expected = set(manifest.get("files") or {})
        expected.update(item["archivePath"] for item in manifest.get("objects") or [])
        if names != expected | {"manifest.json"}:
            raise ValueError("O pacote contém ficheiros inesperados ou em falta.")
        for name, digest in manifest["files"].items():
            if hashlib.sha256(archive.read(name)).hexdigest() != digest:
                raise ValueError(f"Integridade inválida: {name}")
        for item in manifest["objects"]:
            content = archive.read(item["archivePath"])
            if len(content) != item["sizeBytes"] or hashlib.sha256(content).hexdigest() != item["sha256"]:
                raise ValueError(f"Integridade inválida: {item['archivePath']}")
        return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Exporta dados de uma instituição sem apagar nada.")
    parser.add_argument("--organization-id")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--verify", type=Path, help="Verifica um pacote existente, sem aceder à base de dados.")
    args = parser.parse_args()
    if args.verify:
        manifest = verify_export(args.verify)
        print(f"Pacote válido: {manifest['organizationId']}")
        return
    if not args.organization_id or not args.output:
        parser.error("Indique --organization-id e --output para criar a exportação.")
    token = getpass.getpass("Token da sessão global (não será mostrado): ")
    manifest = create_export(args.organization_id, token, args.output)
    verify_export(args.output)
    print(f"Exportação criada: {args.output.resolve()}")
    print(f"Tabelas: {len(manifest['recordCounts'])}; ficheiros: {len(manifest['objects'])}")


if __name__ == "__main__":
    main()
