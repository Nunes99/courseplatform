"""Provas A/B de isolamento entre instituições, contra PostgreSQL real.

Cada teste arranca com a cadeia completa de migrações, duas instituições ativas
e um proprietário em cada uma. As ações são chamadas pelo registo público, com
sessões reais, tal como a API as executa.

Executa-se apenas com COURSEPLATFORM_TEST_DATABASE_URL a apontar para uma base
local descartável cujo nome contenha "test".
"""

import sys
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

import psycopg
from psycopg.rows import dict_row

sys.path.insert(0, str(Path(__file__).resolve().parent))

import test_migration_postgres_integration as pg  # noqa: E402

from backend.courseplatform import actions, db  # noqa: E402
from backend.courseplatform.contracts import ApiError  # noqa: E402


ORG_A = "ORG-LMTWEBNAIRS"
ORG_B = "ORG-ISOLATION-B"
# Tabelas que mudam legitimamente com qualquer pedido autenticado.
VOLATILE_TABLES = {"sessions", "audit_log", "chat_presence"}


def _connect():
    return psycopg.connect(pg.TEST_DATABASE_URL, row_factory=dict_row, prepare_threshold=None)


@unittest.skipUnless(pg.TEST_DATABASE_URL, "COURSEPLATFORM_TEST_DATABASE_URL não configurada")
class InstitutionIsolationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pg.PostgresMigrationIntegrationTests.setUpClass()

    def setUp(self):
        database = pg.PostgresMigrationIntegrationTests()
        database.setUp()
        self.addCleanup(database.tearDown)
        database._apply(pg.migration_files())
        self.conn = database.conn
        connect = patch.object(db, "_connect", side_effect=_connect)
        connect.start()
        self.addCleanup(connect.stop)
        # Os pedidos deixam a instituição ativa no contexto; em produção é o dispatch que a repõe.
        audit_scope = actions._AUDIT_ORGANIZATION_ID.set("")
        self.addCleanup(actions._AUDIT_ORGANIZATION_ID.reset, audit_scope)
        self.conn.execute(
            "insert into courseplatform.organizations (organization_id, slug, display_name) "
            "values (%s, 'isolation-b', 'Instituição B')",
            (ORG_B,),
        )
        self.token = {}
        for side, organization_id in (("A", ORG_A), ("B", ORG_B)):
            self._seed(side, organization_id)

    def _seed(self, side, organization_id):
        exempt = organization_id != ORG_A
        run = self.conn.execute
        run(
            "insert into courseplatform.admins (admin_id, full_name, email, role, default_membership_exempt) "
            "values (%s, %s, %s, 'OWNER', %s)",
            (f"ADM-{side}", f"Responsável {side}", f"owner-{side.lower()}@example.test", exempt),
        )
        if exempt:
            run(
                "insert into courseplatform.organization_memberships "
                "(membership_id, organization_id, admin_id, membership_role) values (%s, %s, %s, 'OWNER')",
                (f"MEM-ADM-{side}", organization_id, f"ADM-{side}"),
            )
        self._student(f"STU-{side}", organization_id)
        run(
            "insert into courseplatform.courses (course_id, course_code, title, total_hours, organization_id) "
            "values (%s, %s, %s, 10, %s)",
            (f"COURSE-{side}", f"C-{side}", f"Curso {side}", organization_id),
        )
        run(
            "insert into courseplatform.lessons (lesson_id, course_id, lesson_number, title) values (%s, %s, 1, %s)",
            (f"LESSON-{side}", f"COURSE-{side}", f"Aula {side}"),
        )
        run(
            "insert into courseplatform.lesson_content (content_id, lesson_id, section_order, section_type, title) "
            "values (%s, %s, 1, 'TEORIA', %s)",
            (f"CONTENT-{side}", f"LESSON-{side}", f"Conteúdo {side}"),
        )
        for version, status in ((1, "PUBLISHED"), (2, "DRAFT")):
            run(
                "insert into courseplatform.course_versions "
                "(course_version_id, course_id, version_number, status, title, total_hours, published_at, content_snapshot_json) "
                "values (%s, %s, %s, %s, %s, 10, case when %s = 'PUBLISHED' then now() end, "
                " jsonb_build_object('course', jsonb_build_object('title', %s::text), 'lessons', '[]'::jsonb))",
                (f"VERSION-{side}-{version}", f"COURSE-{side}", version, status, f"Curso {side}", status, f"Curso {side}"),
            )
        run(
            "insert into courseplatform.course_offerings "
            "(offering_id, course_id, course_version_id, offering_code, name, status, calendar_json) "
            "values (%s, %s, %s, %s, %s, 'ACTIVE', %s::jsonb)",
            (
                f"OFFERING-{side}", f"COURSE-{side}", f"VERSION-{side}-1", f"O-{side}", f"Turma {side}",
                '[{"eventId": "EVENT-%s", "title": "Aula", "startAt": "2027-01-01T10:00:00+00:00"}]' % side,
            ),
        )
        run(
            "insert into courseplatform.groups (group_id, group_code, name, course_id, offering_id) "
            "values (%s, %s, %s, %s, %s)",
            (f"GROUP-{side}", f"G-{side}", f"Grupo {side}", f"COURSE-{side}", f"OFFERING-{side}"),
        )
        self.token[side] = self._admin_token(f"ADM-{side}", organization_id)

    def _admin_token(self, admin_id, organization_id):
        with _connect() as conn:
            session = actions.create_session(conn, f"ADMIN:{admin_id}", organization_id=organization_id)
            conn.commit()
        return session["token"]

    def _student(self, student_id, *organization_ids):
        """Estudante com membership exatamente nas instituições indicadas."""
        self.conn.execute(
            "insert into courseplatform.students (student_id, public_student_id, full_name, email, status) "
            "values (%s, %s, %s, %s, 'ACTIVE')",
            (student_id, f"PUB-{student_id}", f"Estudante {student_id}", f"{student_id.lower()}@example.test"),
        )
        self.conn.execute(
            "delete from courseplatform.organization_memberships where student_id = %s", (student_id,)
        )
        for organization_id in organization_ids:
            self.conn.execute(
                "insert into courseplatform.organization_memberships "
                "(membership_id, organization_id, student_id, membership_role) values (%s, %s, %s, 'STUDENT')",
                (f"MEM-{student_id}-{organization_id}", organization_id, student_id),
            )

    def call(self, side, action, **payload):
        return actions.ACTIONS[action]({"adminToken": self.token[side], **payload})["data"]

    def _memberships(self, column, value):
        return {
            tuple(row)
            for row in self.conn.execute(
                "select organization_id, membership_role, status "
                f"from courseplatform.organization_memberships where {column} = %s",
                (value,),
            ).fetchall()
        }

    def _snapshot(self):
        tables = [
            row[0]
            for row in self.conn.execute(
                "select table_name from information_schema.tables "
                "where table_schema = 'courseplatform' and table_type = 'BASE TABLE'"
            ).fetchall()
            if row[0] not in VOLATILE_TABLES
        ]
        return {
            table: sorted(
                row[0]
                for row in self.conn.execute(f"select t::text from courseplatform.{table} t").fetchall()
            )
            for table in tables
        }

    def assert_all_denied(self, side, cases):
        """Cada pedido é recusado com um erro previsto e nada muda na base."""
        before = self._snapshot()
        for label, action, payload, code in cases:
            with self.subTest(label):
                with self.assertRaises(ApiError) as raised:
                    self.call(side, action, **payload)
                self.assertEqual(code, raised.exception.code)
        after = self._snapshot()
        self.assertEqual([], [table for table in before if before[table] != after[table]])

    # --- Cursos e aulas ---------------------------------------------------

    def test_b_cannot_read_a_course(self):
        self.assert_all_denied("B", [
            ("estrutura", "adminGetCourseStructure", {"courseId": "COURSE-A"}, "COURSE_NOT_FOUND"),
            ("versão publicada", "adminPreviewCourseVersion", {"courseVersionId": "VERSION-A-1"}, "COURSE_VERSION_NOT_FOUND"),
            ("rascunho", "adminPreviewCourseVersion", {"courseVersionId": "VERSION-A-2"}, "COURSE_VERSION_NOT_FOUND"),
        ])
        listed = self.call("B", "adminListCourses")["courses"]
        self.assertEqual(["COURSE-B"], [item["course"]["courseId"] for item in listed])

    def test_b_cannot_change_a_course_or_its_lessons(self):
        self.assert_all_denied("B", [
            ("curso", "adminSaveCourse", {"courseId": "COURSE-A", "title": "Invadido"}, "COURSE_NOT_FOUND"),
            ("aula nova em A", "adminSaveLesson", {"courseId": "COURSE-A", "title": "Invadida"}, "COURSE_NOT_FOUND"),
            ("aula de A", "adminSaveLesson",
             {"courseId": "COURSE-A", "lessonId": "LESSON-A", "title": "Invadida"}, "COURSE_NOT_FOUND"),
            ("mover aula de A para B", "adminSaveLesson",
             {"courseId": "COURSE-B", "lessonId": "LESSON-A", "title": "Roubada"}, "LESSON_NOT_FOUND"),
            ("pré-requisito de A", "adminSaveLesson",
             {"courseId": "COURSE-B", "title": "Aula", "prerequisiteLessonId": "LESSON-A"}, "LESSON_NOT_FOUND"),
            ("conteúdo novo em A", "adminSaveLessonContent",
             {"lessonId": "LESSON-A", "title": "Invadido"}, "LESSON_NOT_FOUND"),
            ("mover conteúdo de A para B", "adminSaveLessonContent",
             {"lessonId": "LESSON-B", "contentId": "CONTENT-A", "title": "Roubado"}, "LESSON_CONTENT_NOT_FOUND"),
        ])

    def test_b_cannot_change_a_course_versions(self):
        draft = {"courseVersionId": "VERSION-A-2"}
        not_found = "COURSE_VERSION_NOT_FOUND"
        self.assert_all_denied("B", [
            ("criar", "adminCreateCourseVersion", {"courseId": "COURSE-A"}, "COURSE_NOT_FOUND"),
            ("atualizar", "adminRefreshCourseVersionDraft", draft, not_found),
            ("editar", "adminEditCourseVersionDraft",
             {**draft, "operation": "UPDATE_COURSE", "changes": {"title": "Invadido"}}, not_found),
            ("aprovar", "adminApproveCourseVersionDraft",
             {**draft, "approvalNote": "Aprovado por B", "confirmed": True}, not_found),
            ("publicar", "adminPublishCourseVersion", draft, not_found),
        ])

    def test_course_created_by_b_belongs_to_b(self):
        created = self.call("B", "adminSaveCourse", title="Curso novo de B")["course"]
        owner = self.conn.execute(
            "select organization_id from courseplatform.courses where course_id = %s", (created["courseId"],)
        ).fetchone()[0]
        self.assertEqual(ORG_B, owner)
        visible_to_a = {item["course"]["courseId"] for item in self.call("A", "adminListCourses")["courses"]}
        self.assertEqual({"COURSE-A"}, visible_to_a)

    def test_each_institution_still_manages_its_own_course(self):
        for side in ("A", "B"):
            with self.subTest(side):
                course_id = f"COURSE-{side}"
                self.call(side, "adminSaveCourse", courseId=course_id, title=f"Curso {side} revisto", totalHours=12)
                lesson = self.call(
                    side, "adminSaveLesson", courseId=course_id, title="Aula 2", lessonNumber=2,
                    prerequisiteLessonId=f"LESSON-{side}",
                )["lesson"]
                self.call(side, "adminSaveLesson", courseId=course_id, lessonId=lesson["lessonId"],
                          title="Aula 2 revista", lessonNumber=2)
                self.call(side, "adminSaveLessonContent", lessonId=lesson["lessonId"], title="Texto", bodyHtml="<p>x</p>")
                self.call(side, "adminSaveLessonContent", lessonId=f"LESSON-{side}", contentId=f"CONTENT-{side}",
                          title="Conteúdo revisto")
                structure = self.call(side, "adminGetCourseStructure", courseId=course_id)
                self.assertEqual(f"Curso {side} revisto", structure["course"]["title"])
                self.assertEqual(2, len(structure["lessons"]))
                self.call(side, "adminRefreshCourseVersionDraft", courseVersionId=f"VERSION-{side}-2")
                self.call(side, "adminPreviewCourseVersion", courseVersionId=f"VERSION-{side}-2")

    # --- Edições, calendário, grupos e matrículas --------------------------

    def test_b_cannot_read_or_change_a_calendar(self):
        calendar = self.call("B", "adminListAcademicCalendar")
        self.assertEqual(["OFFERING-B"], [item["offeringId"] for item in calendar["offerings"]])
        self.assertEqual(["EVENT-B"], [item["eventId"] for item in calendar["events"]])
        filtered = self.call("B", "adminListAcademicCalendar", courseId="COURSE-A", offeringId="OFFERING-A")
        self.assertEqual({"offerings": [], "events": []}, filtered)
        self.assert_all_denied("B", [
            ("calendário", "adminSaveAcademicCalendar", {"offeringId": "OFFERING-A", "events": []}, "OFFERING_NOT_FOUND"),
        ])

    def test_b_cannot_create_or_take_a_offerings_and_groups(self):
        self.assert_all_denied("B", [
            ("edição em curso de A", "adminSaveCourseOffering",
             {"courseId": "COURSE-A", "courseVersionId": "VERSION-A-1", "name": "Invadida"}, "COURSE_NOT_FOUND"),
            ("mover edição de A para B", "adminSaveCourseOffering",
             {"offeringId": "OFFERING-A", "courseId": "COURSE-B", "courseVersionId": "VERSION-B-1", "name": "Roubada"},
             "OFFERING_NOT_FOUND"),
            ("responsável de A", "adminSaveCourseOffering",
             {"courseId": "COURSE-B", "courseVersionId": "VERSION-B-1", "name": "Turma", "leadAdminId": "ADM-A"},
             "ADMIN_NOT_FOUND"),
            ("regras da edição de A", "adminSaveCourseOffering",
             {"offeringId": "OFFERING-A", "courseId": "COURSE-B", "courseVersionId": "VERSION-B-1", "name": "Turma",
              "priceKind": "FREE", "enrollmentPolicy": "OPEN", "publicVisible": True}, "OFFERING_NOT_FOUND"),
            ("grupo em curso de A", "adminSaveGroup",
             {"courseId": "COURSE-A", "offeringId": "OFFERING-A", "name": "Invadido"}, "COURSE_NOT_FOUND"),
            ("mover grupo de A para B", "adminSaveGroup",
             {"groupId": "GROUP-A", "courseId": "COURSE-B", "offeringId": "OFFERING-B", "name": "Roubado"},
             "GROUP_NOT_FOUND"),
        ])

    def test_enrollment_never_crosses_institutions(self):
        mismatch = "STUDENT_ORGANIZATION_MISMATCH"
        self.assert_all_denied("B", [
            ("edição de A", "adminEnrollStudentsInOffering",
             {"offeringId": "OFFERING-A", "studentIds": ["STU-B"]}, "OFFERING_NOT_FOUND"),
            ("estudante de A", "adminEnrollStudentsInOffering",
             {"offeringId": "OFFERING-B", "studentIds": ["STU-A"]}, mismatch),
            ("lote misto", "adminEnrollStudentsInOffering",
             {"offeringId": "OFFERING-B", "studentIds": ["STU-B", "STU-A"]}, mismatch),
            ("grupo de A", "adminAssignStudentsToGroup",
             {"groupId": "GROUP-A", "studentIds": ["STU-B"]}, "GROUP_NOT_FOUND"),
            ("estudante de A no grupo de B", "adminAssignStudentsToGroup",
             {"groupId": "GROUP-B", "studentIds": ["STU-A"]}, mismatch),
            ("estudante de A ao gravar grupo", "adminSaveGroup",
             {"groupId": "GROUP-B", "courseId": "COURSE-B", "name": "Grupo B", "studentIds": ["STU-A"]}, mismatch),
        ])

    def test_each_institution_still_enrolls_its_own_students(self):
        for side in ("A", "B"):
            with self.subTest(side):
                self.call(side, "adminSaveAcademicCalendar", offeringId=f"OFFERING-{side}", events=[
                    {"title": "Exame", "eventType": "ASSESSMENT", "startAt": "2027-02-01T10:00:00Z"},
                ])
                self.call(side, "adminSaveCourseOffering", offeringId=f"OFFERING-{side}", courseId=f"COURSE-{side}",
                          courseVersionId=f"VERSION-{side}-1", name="Turma revista", status="ACTIVE",
                          leadAdminId=f"ADM-{side}")
                enrolled = self.call(side, "adminEnrollStudentsInOffering", offeringId=f"OFFERING-{side}",
                                     studentIds=[f"STU-{side}"])["enrollments"]
                self.assertEqual([f"STU-{side}"], [row["studentId"] for row in enrolled])
                self.call(side, "adminSaveGroup", groupId=f"GROUP-{side}", courseId=f"COURSE-{side}",
                          name="Grupo revisto", studentIds=[f"STU-{side}"])
                self.call(side, "adminAssignStudentsToGroup", groupId=f"GROUP-{side}", studentIds=[f"STU-{side}"])

    def _enroll(self, side, *student_ids, **extra):
        rows = self.call(side, "adminEnrollStudentsInOffering", offeringId=f"OFFERING-{side}",
                         studentIds=list(student_ids), **extra)["enrollments"]
        return rows[0]["enrollmentId"]

    def _denied(self, code, action, *args, **payload):
        with self.assertRaises(ApiError) as raised:
            action(*args, **payload)
        self.assertEqual(code, raised.exception.code)

    def test_offering_rules_are_saved_and_survive_an_older_client(self):
        base = {"offeringId": "OFFERING-A", "courseId": "COURSE-A", "courseVersionId": "VERSION-A-1",
                "name": "Turma A", "status": "ACTIVE"}
        saved = self.call("A", "adminSaveCourseOffering", **base, enrollmentPolicy="EXTERNAL", publicVisible=True,
                          externalEnrollmentUrl="https://exemplo.test/a", priceKind="PAID", priceAmount="2500",
                          enrollmentClosesAt="2027-01-10T23:59:00+02:00")["offering"]
        self.assertEqual(("2500.00", "MZN", "2027-01-10T21:59:00+00:00"),
                         (saved["priceAmount"], saved["priceCurrency"], saved["enrollmentClosesAt"]))
        again = self.call("A", "adminSaveCourseOffering", **base)["offering"]
        fields = ("enrollmentPolicy", "publicVisible", "externalEnrollmentUrl", "priceKind", "priceAmount",
                  "enrollmentClosesAt")
        self.assertEqual([saved[key] for key in fields], [again[key] for key in fields])
        opened = self.call("A", "adminSaveCourseOffering", **base, enrollmentPolicy="OPEN", priceKind="FREE")["offering"]
        self.assertEqual((None, None, None), (opened["externalEnrollmentUrl"], opened["priceAmount"], opened["priceCurrency"]))

    def test_cancel_and_reactivate_keep_history_and_control_access(self):
        self._student("STU-A2", ORG_A)
        self.conn.execute("update courseplatform.course_offerings set capacity = 1 where offering_id = 'OFFERING-A'")
        enrollment_id = self._enroll("A", "STU-A", groupId="GROUP-A")
        self.conn.execute(
            "update courseplatform.enrollments set progress_percent = 40 where enrollment_id = %s", (enrollment_id,))
        with _connect() as conn:
            session = actions.create_session(conn, "STU-A", organization_id=ORG_A)
            conn.commit()
        student = {"sessionToken": session["token"]}

        def courses():
            return len(actions.ACTIONS["getMyCourses"](dict(student))["data"]["courses"])

        def member():
            return self.conn.execute(
                "select status from courseplatform.group_members where student_id = 'STU-A'").fetchone()[0]

        def set_status(status, side="A"):
            return self.call(side, "adminSetEnrollmentStatus", enrollmentId=enrollment_id, status=status)

        self.assertEqual((1, "ACTIVE"), (courses(), member()))
        self._denied("ENROLLMENT_NOT_FOUND", set_status, "CANCELLED", side="B")
        self._denied("INVALID_ENROLLMENT_STATUS", set_status, "COMPLETED")
        self.assertTrue(set_status("CANCELLED")["changed"])
        self.assertFalse(set_status("CANCELLED")["changed"])
        self.assertEqual((0, "INACTIVE"), (courses(), member()))
        self._denied("ENROLLMENT_CANCELLED", actions.ACTIONS["getDashboard"],
                     {**student, "courseId": "COURSE-A", "enrollmentId": enrollment_id})
        # Atribuir a um grupo não reativa em silêncio uma matrícula cancelada.
        self._denied("ENROLLMENT_CANCELLED", self.call, "A", "adminAssignStudentsToGroup",
                     groupId="GROUP-A", studentIds=["STU-A"])
        # A vaga libertada pode ser ocupada e, nesse caso, já não há reativação.
        other = self._enroll("A", "STU-A2")
        self._denied("OFFERING_CAPACITY_REACHED", set_status, "ACTIVE")
        self._denied("OFFERING_CAPACITY_REACHED", self._enroll, "A", "STU-A")
        self.call("A", "adminSetEnrollmentStatus", enrollmentId=other, status="CANCELLED")
        restored = set_status("ACTIVE")["enrollment"]
        self.assertEqual((40.0, "GROUP-A", 1, "ACTIVE"),
                         (restored["progressPercent"], restored["groupId"], courses(), member()))
        # Voltar a matricular pela lista também reativa, sem criar uma segunda matrícula.
        set_status("CANCELLED")
        self.assertEqual(enrollment_id, self._enroll("A", "STU-A"))
        self.assertEqual((1, "ACTIVE"), (courses(), member()))
        # Reativar noutro grupo não devolve o acesso ao grupo anterior.
        self.conn.execute(
            "insert into courseplatform.groups (group_id, group_code, name, course_id, offering_id) "
            "values ('GROUP-A2', 'G-A2', 'Grupo A2', 'COURSE-A', 'OFFERING-A')")
        set_status("CANCELLED")
        self._enroll("A", "STU-A", groupId="GROUP-A2")
        self.assertEqual([("GROUP-A", "INACTIVE"), ("GROUP-A2", "ACTIVE")], [tuple(row) for row in self.conn.execute(
            "select group_id, status from courseplatform.group_members where student_id = 'STU-A' order by group_id"
        ).fetchall()])
        self.conn.execute(
            "update courseplatform.enrollments set status = 'COMPLETED' where enrollment_id = %s", (enrollment_id,))
        self._denied("ENROLLMENT_NOT_CANCELLABLE", set_status, "CANCELLED")
        structure = self.call("A", "adminGetCourseStructure", courseId="COURSE-A")["offerings"][0]
        self.assertEqual((1, 2), (structure["enrollmentCount"], structure["enrollmentRecordCount"]))
        trail = [row[0] for row in self.conn.execute(
            "select action from courseplatform.audit_log where entity_id = %s order by created_at", (enrollment_id,)).fetchall()]
        self.assertEqual(["ENROLLMENT_CANCELLED", "ENROLLMENT_REACTIVATED", "ENROLLMENT_CANCELLED", "ENROLLMENT_CANCELLED"], trail)

    def test_cancelled_enrollment_cannot_start_or_continue_an_attempt(self):
        enrollment_id = self._enroll("A", "STU-A")
        run = self.conn.execute
        run("insert into courseplatform.lesson_progress (progress_id, enrollment_id, student_id, lesson_id, status, "
            "content_access_status, evaluation_status) values ('PRG-A', %s, 'STU-A', 'LESSON-A', 'IN_PROGRESS', "
            "'AVAILABLE', 'IN_PROGRESS')", (enrollment_id,))
        run("insert into courseplatform.attempts (attempt_id, progress_id, student_id, lesson_id, attempt_number, status, "
            "started_at, deadline_at) values ('ATT-A', 'PRG-A', 'STU-A', 'LESSON-A', 1, 'IN_PROGRESS', now(), now() + interval '1 hour')")
        with _connect() as conn:
            self.assertEqual("ATT-A", actions.editable_attempt(conn, "ATT-A", "STU-A", ORG_A)["attempt_id"])
        self.call("A", "adminSetEnrollmentStatus", enrollmentId=enrollment_id, status="CANCELLED")
        with _connect() as conn:
            self._denied("ATTEMPT_NOT_EDITABLE", actions.editable_attempt, conn, "ATT-A", "STU-A", ORG_A)
            session = actions.create_session(conn, "STU-A", organization_id=ORG_A)
            conn.commit()
        self._denied("ATTEMPT_NOT_FOUND", actions.ACTIONS["getAttemptStatus"],
                     {"sessionToken": session["token"], "attemptId": "ATT-A"})
        for extra in ({}, {"enrollmentId": enrollment_id}):
            self._denied("LESSON_LOCKED", actions.ACTIONS["startAttempt"],
                         {"sessionToken": session["token"], "lessonId": "LESSON-A", **extra})

    # --- Estudantes e staff -------------------------------------------------

    def test_student_creation_joins_only_the_active_institution(self):
        for side, organization_id in (("A", ORG_A), ("B", ORG_B)):
            with self.subTest(side):
                created = self.call(side, "adminCreateStudent", fullName=f"Novo {side}",
                                    email=f"novo-{side.lower()}@example.test")
                self.assertTrue(created["accessCode"])
                student_id = created["student"]["studentId"]
                expected = {(organization_id, "STUDENT", "ACTIVE")}
                self.assertEqual(expected, self._memberships("student_id", student_id))
                # Uma mudança global de estado também não pode criar acesso noutra instituição.
                for status in ("BLOCKED", "ACTIVE"):
                    self.conn.execute(
                        "update courseplatform.students set status = %s where student_id = %s", (status, student_id)
                    )
                self.assertEqual(expected, self._memberships("student_id", student_id))

    def test_creating_a_student_with_an_existing_email_is_refused(self):
        self.assert_all_denied("B", [
            ("email de A", "adminCreateStudent",
             {"fullName": "Outra pessoa", "email": "stu-a@example.test"}, "EMAIL_ALREADY_IN_USE"),
        ])

    def test_b_cannot_read_or_change_a_students(self):
        listed = self.call("B", "adminListStudents")["students"]
        self.assertEqual(["STU-B"], [item["student"]["studentId"] for item in listed])
        self.assert_all_denied("B", [
            ("detalhe", "adminGetStudentDetails", {"studentId": "STU-A"}, "STUDENT_NOT_FOUND"),
            ("estado", "adminSetStudentStatus", {"studentId": "STU-A", "status": "BLOCKED"}, "STUDENT_NOT_FOUND"),
            ("credencial", "adminResetStudentAccessCode", {"studentId": "STU-A"}, "STUDENT_NOT_FOUND"),
        ])

    def test_student_details_work_inside_the_institution(self):
        for side in ("A", "B"):
            with self.subTest(side):
                details = self.call(side, "adminGetStudentDetails", studentId=f"STU-{side}")
                self.assertEqual(f"STU-{side}", details["student"]["studentId"])

    def test_student_status_can_be_changed_inside_the_institution(self):
        for status, membership in (("BLOCKED", "SUSPENDED"), ("ACTIVE", "ACTIVE"), ("DELETED", "REMOVED")):
            with self.subTest(status):
                self.call("B", "adminSetStudentStatus", studentId="STU-B", status=status)
                self.assertEqual({(ORG_B, "STUDENT", membership)}, self._memberships("student_id", "STU-B"))

    def test_staff_created_by_b_gets_no_access_to_a(self):
        saved = self.call("B", "adminSaveStaff", studentId="STU-B", role="OWNER")["admin"]
        self.assertEqual({(ORG_B, "OWNER", "ACTIVE")}, self._memberships("admin_id", saved["adminId"]))

    def test_staff_can_be_removed_inside_the_institution(self):
        saved = self.call("B", "adminSaveStaff", studentId="STU-B", role="ADMIN")["admin"]
        result = self.call("B", "adminSetStaffStatus", targetAdminId=saved["adminId"], status="DELETED")
        self.assertEqual("DELETED", result["admin"]["status"])
        self.assertEqual({(ORG_B, "ADMIN", "REMOVED")}, self._memberships("admin_id", saved["adminId"]))

    def test_shared_identity_credentials_cannot_be_replaced_by_one_institution(self):
        self._student("STU-AB", ORG_A, ORG_B)
        self._student("STU-OP", ORG_B)
        self.conn.execute(
            "insert into courseplatform.platform_operators (operator_id, student_id, operator_role) "
            "values ('POP-1', 'STU-OP', 'GLOBAL_OWNER')"
        )
        confirmation = uuid.uuid4().hex
        shared = "IDENTITY_SHARED_WITH_OTHER_ORGANIZATION"
        self.assert_all_denied("B", [
            ("também estudante de A", "adminResetStudentAccessCode", {"studentId": "STU-AB"}, shared),
            ("operador global", "adminResetStudentAccessCode", {"studentId": "STU-OP"}, shared),
        ])
        self.conn.execute(
            "update courseplatform.admins set password_hash = crypt(%s, gen_salt('bf', 4)) "
            "where admin_id = 'ADM-B'",
            (confirmation,),
        )
        email_change = {
            "studentId": "STU-AB", "newEmail": "roubado@example.test", "confirmEmail": "roubado@example.test",
            "adminPassword": confirmation, "reason": "Pedido do estudante", "verifiedWithStudent": True,
        }
        self.assert_all_denied("B", [("email", "adminChangeStudentEmail", email_change, shared)])

        self.assertTrue(self.call("B", "adminResetStudentAccessCode", studentId="STU-B")["accessCode"])
        restored = self.call("B", "adminRestoreCredentials", targetType="ALL", onlyMissingPassword=False)
        self.assertEqual({"STU-B", "ADM-B"}, {item["id"] for item in restored["credentials"]})

    def test_password_reset_does_not_reactivate_a_suspended_student(self):
        self.call("A", "adminSetStudentStatus", studentId="STU-A", status="BLOCKED")
        self.conn.execute(
            "update courseplatform.students set password_reset_required = false, status = 'ACTIVE' "
            "where student_id = 'STU-A'"
        )
        self.assertEqual({(ORG_A, "STUDENT", "SUSPENDED")}, self._memberships("student_id", "STU-A"))

    # --- Configuração partilhada da plataforma -------------------------------

    def test_b_cannot_change_the_shared_delivery_configuration(self):
        forbidden = "PLATFORM_CONFIGURATION_FORBIDDEN"
        self.assert_all_denied("B", [
            (action, action, {}, forbidden)
            for action in (
                "adminSaveNotificationTemplate", "adminResetNotificationTemplate",
                "adminSaveWhatsAppConfiguration", "adminSaveEmailConfiguration", "adminSaveTelegramConfiguration",
            )
        ])

    def test_b_cannot_read_the_shared_channel_configuration(self):
        keys = ("whatsappConfiguration", "emailConfiguration", "telegramConfiguration")
        listed = {side: self.call(side, "adminListNotifications") for side in "AB"}
        self.assertTrue(all(listed["A"][key] for key in keys))
        self.assertEqual([{}, {}, {}], [listed["B"][key] for key in keys])

    def test_staff_created_by_a_keeps_working(self):
        saved = self.call("A", "adminSaveStaff", studentId="STU-A", role="ADMIN")["admin"]
        self.assertEqual({(ORG_A, "ADMIN", "ACTIVE")}, self._memberships("admin_id", saved["adminId"]))


if __name__ == "__main__":
    unittest.main()
