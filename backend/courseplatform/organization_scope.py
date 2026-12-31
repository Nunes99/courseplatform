"""Verificações comuns de pertença institucional.

Um registo de outra instituição é tratado exatamente como um registo
inexistente, para que a resposta não confirme que o identificador existe.
As funções bloqueiam a linha quando o chamador vai escrever de seguida.
"""

from typing import Any, Iterable

from .contracts import ApiError


LEGACY_ORGANIZATION_ID = "ORG-LMTWEBNAIRS"


def _owned_row(
    conn: Any,
    query: str,
    record_id: Any,
    organization_id: str,
    lock_alias: str,
    for_update: bool,
    code: str,
    message: str,
) -> dict[str, Any]:
    lock = f" for update of {lock_alias}" if for_update else ""
    row = conn.execute(query + lock, (record_id, organization_id)).fetchone()
    if not row:
        raise ApiError(code, message)
    return row


def require_course(
    conn: Any, organization_id: str, course_id: Any, *, for_update: bool = False
) -> dict[str, Any]:
    return _owned_row(
        conn,
        """
        select course.* from courseplatform.courses course
        where course.course_id = %s and course.organization_id = %s
        """,
        course_id, organization_id, "course", for_update,
        "COURSE_NOT_FOUND", "Curso não encontrado.",
    )


def require_course_version(
    conn: Any, organization_id: str, course_version_id: Any, *, for_update: bool = False
) -> dict[str, Any]:
    return _owned_row(
        conn,
        """
        select version.* from courseplatform.course_versions version
        join courseplatform.courses course on course.course_id = version.course_id
        where version.course_version_id = %s and course.organization_id = %s
        """,
        course_version_id, organization_id, "version", for_update,
        "COURSE_VERSION_NOT_FOUND", "Versão do curso não encontrada.",
    )


def require_lesson(
    conn: Any, organization_id: str, lesson_id: Any, *, for_update: bool = False
) -> dict[str, Any]:
    return _owned_row(
        conn,
        """
        select lesson.* from courseplatform.lessons lesson
        join courseplatform.courses course on course.course_id = lesson.course_id
        where lesson.lesson_id = %s and course.organization_id = %s
        """,
        lesson_id, organization_id, "lesson", for_update,
        "LESSON_NOT_FOUND", "Módulo não encontrado.",
    )


def require_offering(
    conn: Any, organization_id: str, offering_id: Any, *, for_update: bool = False
) -> dict[str, Any]:
    return _owned_row(
        conn,
        """
        select offering.* from courseplatform.course_offerings offering
        join courseplatform.courses course on course.course_id = offering.course_id
        where offering.offering_id = %s and course.organization_id = %s
        """,
        offering_id, organization_id, "offering", for_update,
        "OFFERING_NOT_FOUND", "Edição/turma não encontrada.",
    )


def require_group(
    conn: Any, organization_id: str, group_id: Any, *, for_update: bool = False
) -> dict[str, Any]:
    return _owned_row(
        conn,
        """
        select study_group.* from courseplatform.groups study_group
        join courseplatform.courses course on course.course_id = study_group.course_id
        where study_group.group_id = %s and course.organization_id = %s
        """,
        group_id, organization_id, "study_group", for_update,
        "GROUP_NOT_FOUND", "Grupo não encontrado.",
    )


def require_active_students(conn: Any, organization_id: str, student_ids: Iterable[str]) -> None:
    requested = set(student_ids)
    if not requested:
        return
    rows = conn.execute(
        """
        select student_id
        from courseplatform.organization_memberships
        where organization_id = %s
          and student_id = any(%s)
          and membership_role = 'STUDENT'
          and status = 'ACTIVE'
        """,
        (organization_id, list(requested)),
    ).fetchall()
    if {row["student_id"] for row in rows} != requested:
        raise ApiError(
            "STUDENT_ORGANIZATION_MISMATCH",
            "Um ou mais estudantes não pertencem à instituição ativa.",
        )


def require_staff_member(conn: Any, organization_id: str, admin_id: str) -> None:
    row = conn.execute(
        """
        select 1 from courseplatform.organization_memberships
        where organization_id = %s and admin_id = %s
        limit 1
        """,
        (organization_id, admin_id),
    ).fetchone()
    if not row:
        raise ApiError("ADMIN_NOT_FOUND", "Staff não encontrado.")


def external_access_sql(student_expr: str, admin_expr: str = "null") -> str:
    """Condição SQL: a identidade também dá acesso fora da instituição ativa.

    Recebe um único parâmetro, o organization_id ativo. A palavra-passe e o
    email são globais, por isso uma instituição não pode substituí-los quando
    abririam também a porta de outra instituição ou da administração global.
    """
    return f"""
      (
        exists (
          select 1
          from courseplatform.organization_memberships outside
          left join courseplatform.admins outside_admin on outside_admin.admin_id = outside.admin_id
          where outside.organization_id <> %s
            and outside.status <> 'REMOVED'
            and (
              coalesce(outside.student_id, outside_admin.student_id) = {student_expr}
              or outside.admin_id = {admin_expr}
            )
        )
        or exists (
          select 1 from courseplatform.platform_operators operator
          where operator.student_id = {student_expr} and operator.status = 'ACTIVE'
        )
      )
    """


def require_exclusive_identity(conn: Any, organization_id: str, student_id: str) -> None:
    row = conn.execute(
        f"select {external_access_sql('%s::text')} as shared",
        (organization_id, student_id, student_id),
    ).fetchone()
    if row and row.get("shared"):
        raise ApiError(
            "IDENTITY_SHARED_WITH_OTHER_ORGANIZATION",
            "Esta conta também dá acesso fora desta instituição. "
            "A própria pessoa deve alterar o email ou recuperar a palavra-passe.",
        )


def membership_status(target_status: str) -> str:
    """Traduz o estado pedido no painel para o estado válido da membership."""
    return {"ACTIVE": "ACTIVE", "DELETED": "REMOVED"}.get(target_status, "SUSPENDED")


def require_platform_configuration_access(organization_id: str) -> None:
    """Canais e modelos de envio são partilhados por todas as instituições."""
    if organization_id != LEGACY_ORGANIZATION_ID:
        raise ApiError(
            "PLATFORM_CONFIGURATION_FORBIDDEN",
            "Os canais e modelos de envio são geridos pela plataforma.",
        )
