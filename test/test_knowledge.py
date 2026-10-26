"""Learning evidence, graph persistence, isolated prompts, and adaptive routes."""

import copy
import json
from typing import cast

import support as base
from contracts import JsonObject, Space
from knowledge import GRAPH_ERROR, Knowledge, ordered_lessons
from PySide6.QtCore import QPoint, QPointF, Qt, QUrl
from PySide6.QtGui import QFont, QFontDatabase, QGuiApplication
from PySide6.QtQml import QQmlApplicationEngine
from PySide6.QtQuick import QQuickWindow
from PySide6.QtTest import QTest
from test_ai import FakeBridge


def concept(ref: str = "loss", domain: str = "Машинное обучение") -> JsonObject:
    return dict(id=ref, label="Функция потерь", domain=domain, aliases=["Ошибка предсказания"])


def observation(event: str, outcome: str = "demonstrated", ref: str = "loss") -> JsonObject:
    return dict(
        event=event,
        concept=ref,
        outcome=outcome,
        reason="Основание по учебному шагу.",
        misconception="",
    )


def patch(
    request: JsonObject, observations: list[JsonObject], concepts: list[JsonObject] | None = None
) -> JsonObject:
    return dict(
        processedEvents=[e["id"] for e in request["events"]] + [request["outputEventId"]],
        concepts=[concept()] if concepts is None else concepts,
        observations=observations,
        relations=[],
    )


class KnowledgeTests(base.WorkspaceCase):
    def connect_fixture(self):
        ai = self.workspace.ai
        self.bridge = FakeBridge()
        ai.bridge = self.bridge
        ai.providers[0].update(connected=True, models=[dict(id="fixture", name="Fixture")])
        self.workspace.state["settings"] = dict(provider="openai-codex", model="fixture")
        return ai

    @property
    def learning(self) -> Knowledge:
        return self.workspace.learning

    def snapshot(self, space: Space | None = None, nodes: set[str] | None = None) -> JsonObject:
        space = space or self.current_space()
        request = self.learning.request(
            "Функция потерь",
            space=space,
            ancestors=nodes or {"side", "side-answer", "question", "intro"},
        )
        self.learning.record(
            "explanation",
            space,
            payload=dict(text="Объяснение функции потерь."),
            event_id=request["outputEventId"],
        )
        return request

    def assess(self, outcome: str = "demonstrated", node_id: str = "side") -> str:
        event = self.learning.record(
            "message", self.current_space(), node_id, dict(text="Функция потерь измеряет ошибку.")
        )
        request = self.snapshot()
        self.learning.apply(patch(request, [observation(event["id"], outcome)]), request)
        return event["id"]

    def test_migration_preserves_legacy_workspace_without_backfill(self):
        original = copy.deepcopy(self.workspace.state)
        legacy = copy.deepcopy(original)
        legacy.pop("schemaVersion")
        legacy.pop("knowledge")
        for course in legacy["courses"]:
            course.pop("lessonOrder")
        for space in legacy["spaces"]:
            space.pop("skipped")
            for node in space["nodes"]:
                node.pop("revision")
        self.workspace.db.execute(
            "INSERT OR REPLACE INTO workspace VALUES (1, ?)", (json.dumps(legacy),)
        )
        self.workspace.db.commit()
        restored = base.module.Workspace(self.path)
        try:
            self.assertEqual(restored.state, original)
            self.assertEqual(restored.knowledge_data()["concepts"], [])
            self.assertEqual(restored.learning.data["events"], [])
        finally:
            restored.ai.close()
            restored.timer.stop()
            restored.db.close()

    def test_only_meaningful_actions_are_recorded_and_saved_offline(self):
        space = self.current_space()
        self.workspace.camera(5, 8, 0.8)
        self.workspace.move("intro", 100, 200)
        self.workspace.draft("intro")
        draft = space["nodes"][-1]
        self.workspace.updateDraft(draft["id"], "Черновик")
        self.assertEqual(self.learning.data["events"], [])
        self.workspace.submit(draft["id"], "Как работает ошибка?")
        self.workspace.submit(draft["id"], "Повторная отправка")
        self.workspace.answer("question", -2)
        self.workspace.answer("question", 1)
        self.workspace.sublesson("intro")
        self.workspace.ai.startLesson()
        self.workspace.create_course("Курс", "Цель")
        self.workspace.ai.plan("Новый", "Понять функции", "Курс")
        kinds = [e["kind"] for e in self.learning.data["events"]]
        self.assertEqual(kinds, ["message", "quiz", "sublesson", "start", "course_created", "goal"])
        persisted = json.loads(
            self.workspace.db.execute("SELECT data FROM workspace WHERE id=1").fetchone()[0]
        )
        self.assertEqual(persisted["knowledge"]["events"], self.learning.data["events"])

    def test_status_is_diagnostic_and_introduction_does_not_overwrite_it(self):
        self.assess("gap")
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "gap")
        request = self.snapshot()
        self.learning.apply(
            patch(request, [observation(request["outputEventId"], "introduced")]), request
        )
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "gap")
        self.assess()
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "demonstrated")

    def test_teaching_goals_and_completion_cannot_confirm_knowledge(self):
        for kind in ("explanation", "complete", "goal", "start"):
            with self.subTest(kind=kind):
                event = self.learning.record(kind, self.current_space())
                request = self.snapshot()
                before = copy.deepcopy(self.learning.data)
                with self.assertRaises(ValueError):
                    self.learning.apply(patch(request, [observation(event["id"])]), request)
                self.assertEqual(self.learning.data, before)

    def test_quiz_assessments_must_match_recorded_result(self):
        for answer, outcome in ((1, "demonstrated"), (0, "gap"), (-2, "gap")):
            with self.subTest(answer=answer):
                space = self.current_space()
                quiz = next(n for n in space["nodes"] if n["id"] == "question")
                quiz["answer"] = -1
                quiz["revision"] = quiz.get("revision", 1) + 1
                self.workspace.answer("question", answer)
                event = self.learning.data["events"][-1]
                request = self.snapshot()
                wrong = "gap" if outcome == "demonstrated" else "demonstrated"
                with self.assertRaises(ValueError):
                    self.learning.apply(patch(request, [observation(event["id"], wrong)]), request)
                self.learning.apply(patch(request, [observation(event["id"], outcome)]), request)
                self.assertEqual(self.learning.view()["concepts"][0]["status"], outcome)

    def test_concepts_reuse_aliases_across_courses_but_not_domains(self):
        self.assess()
        cid = self.learning.view()["concepts"][0]["id"]
        self.workspace.create_course("Другой курс", "Функция потерь")
        other = self.current_space()
        event = self.learning.record("message", other, payload=dict(text="Ответ"))
        request = self.snapshot(other)
        alias = dict(
            id="new-ref", label="Ошибка предсказания", domain="машинное ОБУЧЕНИЕ", aliases=[]
        )
        self.learning.apply(
            patch(request, [observation(event["id"], ref="new-ref")], [alias]), request
        )
        self.assertEqual(len(self.learning.view()["concepts"]), 1)
        self.assertEqual(self.learning.view()["concepts"][0]["id"], cid)
        event = self.learning.record("message", other, payload=dict(text="Ответ в другой области"))
        request = self.snapshot(other)
        self.learning.apply(
            patch(request, [observation(event["id"])], [concept(domain="Другая область")]), request
        )
        self.assertEqual(len(self.learning.view()["concepts"]), 2)

    def test_pending_branch_data_is_isolated_and_requests_are_bounded(self):
        space = self.current_space()
        sibling = self.learning.record("message", space, "side", dict(text="PRIVATE-SIBLING"))
        included = self.learning.record("quiz", space, "question", dict(outcome="correct"))
        request = self.learning.request("Потери", space=space, ancestors={"intro", "question"})
        self.assertEqual([e["id"] for e in request["events"]], [included["id"]])
        self.assertNotIn("PRIVATE-SIBLING", self.learning.wire(request))
        self.assertEqual(sibling["state"], "pending")
        for i in range(100):
            self.learning.record("message", space, "side", dict(text=str(i) + "X" * 19000))
        request = self.learning.request("Потери", space=space, ancestors={"side"})
        self.assertLess(len(self.learning.wire(request)), 66000)
        self.assertIn("99" + "X" * 20, self.learning.wire(request))

    def test_edited_evidence_is_retracted_but_sublesson_evidence_survives(self):
        self.assess()
        original = self.current_space()
        self.workspace.sublesson("side-answer")
        sub = self.current_space()
        event = self.learning.record(
            "message", sub, sub["nodes"][0]["id"], dict(text="Ответ суб-урока")
        )
        request = self.snapshot(sub, {sub["nodes"][0]["id"]})
        self.learning.apply(patch(request, [observation(event["id"], "gap")]), request)
        self.workspace.activate(original["id"])
        self.workspace.edit("side", "Исправлено")
        evidence = self.learning.view()["concepts"][0]["evidence"]
        self.assertEqual(len(evidence), 1)
        self.assertEqual(evidence[0]["source"]["space"], sub["id"])
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "gap")

    def test_stale_unknown_and_duplicate_patches_do_not_mutate_graph(self):
        event = self.learning.record("message", self.current_space(), "side", dict(text="Ответ"))
        request = self.snapshot()
        invalid = patch(request, [observation("missing")])
        with self.assertRaises(ValueError):
            self.learning.apply(invalid, request)
        delta = patch(request, [observation(event["id"])])
        self.learning.apply(delta, request)
        before = copy.deepcopy(self.learning.data)
        with self.assertRaises(ValueError):
            self.learning.apply(delta, request)
        self.assertEqual(self.learning.data, before)
        request = self.snapshot()
        self.learning.invalidate(self.current_space()["id"], {"side"})
        with self.assertRaises(ValueError):
            self.learning.apply(patch(request, [], []), request)

    def test_graph_failure_preserves_teaching_and_retries_without_double_evidence(self):
        ai = self.connect_fixture()
        self.workspace.draft("intro")
        draft = self.current_space()["nodes"][-1]
        self.workspace.submit(draft["id"], "Потери измеряют ошибку предсказания.")
        op = dict(ai.operation or {})
        event = next(e for e in op["knowledgeRequest"]["events"] if e["kind"] == "message")
        ai.receive(dict(type="delta", id=op["id"], text="Частичный ответ"))
        self.assertEqual(self.learning.view()["concepts"], [])
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Ответ",
                    text="Учебный ответ сохранён.",
                    complete=False,
                    knowledgeDelta=dict(concepts="invalid"),
                ),
            )
        )
        answer = self.current_space()["nodes"][-1]
        self.assertEqual(answer["text"], "Учебный ответ сохранён.")
        self.assertEqual(self.learning.data["error"], GRAPH_ERROR)
        ai.continueLesson(answer["id"])
        request = (ai.operation or {})["knowledgeRequest"]
        ai.receive(
            dict(
                type="result",
                id=(ai.operation or {})["id"],
                data=dict(
                    title="Дальше",
                    text="Продолжаем.",
                    complete=False,
                    knowledgeDelta=patch(request, [observation(event["id"])]),
                ),
            )
        )
        self.assertEqual(len(self.learning.view()["concepts"][0]["evidence"]), 1)
        self.assertEqual(len([m for m in self.bridge.sent if m["type"] == "generate"]), 2)
        self.assertEqual(self.learning.data["error"], "")

    def test_cancel_retry_and_switch_keep_evidence_with_its_original_space(self):
        ai = self.connect_fixture()
        self.workspace.draft("intro")
        draft = self.current_space()["nodes"][-1]
        self.workspace.submit(draft["id"], "Функция потерь измеряет ошибку.")
        ai.failure("Запрос остановлен.")
        self.assertEqual(self.learning.view()["concepts"], [])
        original = self.current_space()
        ai.retry(original["nodes"][-1]["id"])
        op = dict(ai.operation or {})
        request = op["knowledgeRequest"]
        event = next(e for e in request["events"] if e["kind"] == "message")
        self.workspace.sublesson("intro")
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Ответ",
                    text="Объяснение.",
                    complete=False,
                    knowledgeDelta=patch(request, [observation(event["id"])]),
                ),
            )
        )
        self.assertEqual(
            self.learning.view()["concepts"][0]["evidence"][0]["source"]["space"], original["id"]
        )
        self.assertEqual(
            len([e for e in self.learning.data["events"] if e["kind"] == "message"]), 1
        )
        self.assertTrue(
            any(
                e["state"] == "pending" and e["space"] == self.current_space()["id"]
                for e in self.learning.data["events"]
            )
        )

    def test_route_changes_preserve_started_lessons_and_revoke_invalid_skip(self):
        event_id = self.assess()
        current = self.current_space()
        self.workspace.create_course("Курс", "Будущая тема")
        future = self.current_space()
        # Keep both lessons in the same course for the adaptive route.
        self.workspace.state["courses"][-1]["lessonOrder"] = []
        future["course"] = current["course"]
        course = self.workspace.state["courses"][0]
        course["lessonOrder"] = [current["id"], future["id"]]
        delta = dict(
            reason="Нужна дополнительная практика.",
            events=[event_id],
            add=[dict(id="practice", title="Практика", goal="Разобрать новый пример")],
            skip=[future["id"]],
            order=["practice", future["id"]],
        )
        self.learning.adapt(
            current["course"], delta, {event_id}, complete=False, allowed={event_id}
        )
        lessons = ordered_lessons(self.workspace.state, current["course"])
        self.assertEqual(lessons[0], current)
        self.assertEqual(lessons[1]["title"], "Практика")
        self.assertTrue(future["skipped"])
        self.assertFalse(future["completed"])
        self.workspace.activate(current["id"])
        self.workspace.ai.nextLesson()
        self.assertEqual(self.current_space()["id"], lessons[1]["id"])
        self.learning.invalidate(current["id"], {"side"})
        self.assertFalse(future["skipped"])

    def test_invalid_route_is_atomic_and_requires_diagnostic_support(self):
        event_id = self.assess("gap")
        current = self.current_space()
        before = copy.deepcopy(self.workspace.state)
        delta = dict(
            reason="Неверное изменение", events=[event_id], add=[], skip=[current["id"]], order=[]
        )
        with self.assertRaises(ValueError):
            self.learning.adapt(
                current["course"], delta, {event_id}, complete=False, allowed={event_id}
            )
        self.assertEqual(self.workspace.state, before)
        delta["skip"] = []
        with self.assertRaises(ValueError):
            self.learning.adapt(current["course"], delta, set(), complete=False, allowed={event_id})

    def test_plan_graph_and_route_changes_use_the_same_three_requests(self):
        ai = self.connect_fixture()
        ai.plan("Курс", "Функция потерь", "Стандартный курс")
        op = dict(ai.operation or {})
        request = op["knowledgeRequest"]
        goal = request["events"][0]
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Курс",
                    summary="Маршрут",
                    lessons=[
                        dict(title="Ошибка", goal="Понять ошибку"),
                        dict(title="Потери", goal="Понять функцию потерь"),
                        dict(title="Градиент", goal="Понять градиент"),
                    ],
                    knowledgeDelta=patch(request, [observation(goal["id"], "unverified")]),
                ),
            )
        )
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "unverified")
        ai.acceptPlan()
        current = self.current_space()
        course_id = current["course"]
        self.assertTrue(all(e["course"] == course_id for e in self.learning.data["events"]))
        ai.startLesson()
        op = dict(ai.operation or {})
        request = op["knowledgeRequest"]
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Объяснение",
                    text="Функция потерь измеряет ошибку.",
                    complete=False,
                    quiz=dict(
                        question="Что измеряет функция потерь?",
                        options=["Ошибку", "Скорость"],
                        correct=0,
                        explanation="ANSWER-ONLY-AFTER-QUIZ",
                    ),
                    knowledgeDelta=patch(
                        request, [observation(request["outputEventId"], "introduced")]
                    ),
                ),
            )
        )
        self.assertNotIn(
            "ANSWER-ONLY-AFTER-QUIZ",
            self.learning.wire(self.learning.request("Потери", space=current)),
        )
        quiz = current["nodes"][-1]
        self.workspace.answer(quiz["id"], 0)
        op = dict(ai.operation or {})
        request = op["knowledgeRequest"]
        answer = next(e for e in request["events"] if e["kind"] == "quiz")
        future = ordered_lessons(self.workspace.state, course_id)[1:]
        changes = dict(
            reason="Основы подтверждены, добавим практику.",
            events=[answer["id"]],
            add=[dict(id="practice", title="Практика", goal="Применить потери на примере")],
            skip=[future[0]["id"]],
            order=[future[0]["id"], "practice", future[1]["id"]],
        )
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Готово",
                    text="Урок завершён.",
                    complete=True,
                    knowledgeDelta=patch(request, [observation(answer["id"])]),
                    courseDelta=changes,
                ),
            )
        )
        self.assertTrue(future[0]["skipped"])
        self.assertTrue(current["completed"])
        ai.nextLesson()
        self.assertEqual(self.current_space()["title"], "Практика")
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "demonstrated")
        self.assertEqual(len([m for m in self.bridge.sent if m["type"] == "generate"]), 3)
        self.assertEqual(self.learning.data["error"], "")

    def test_route_limit_and_cross_course_evidence(self):
        evidence_id = self.assess()
        self.workspace.create_course("Новый курс", "Функция потерь")
        new_course = self.current_space()["course"]
        first = self.current_space()
        request = self.learning.request("Функция потерь", space=first)
        self.assertIn(evidence_id, request["graph"][0]["evidenceEvents"])
        changes = dict(
            reason="Уже проверено в другом курсе.",
            events=[evidence_id],
            add=[],
            skip=[first["id"]],
            order=[first["id"]],
        )
        self.learning.adapt(new_course, changes, set(), complete=True, allowed={evidence_id})
        self.assertTrue(first["skipped"])
        # The persisted course cap includes skipped lessons as well.
        course = self.workspace.state["courses"][-1]
        for index in range(29):
            space = copy.deepcopy(first)
            space.update(id=f"future-{index}", skipped=False, goal=f"Цель {index}")
            self.workspace.state["spaces"].append(space)
            course["lessonOrder"].append(space["id"])
        changes.update(
            add=[dict(id="extra", title="Лишний урок", goal="Новая цель")],
            skip=[],
            order=course["lessonOrder"] + ["extra"],
        )
        before = copy.deepcopy(self.workspace.state)
        with self.assertRaises(ValueError):
            self.learning.adapt(new_course, changes, set(), complete=True, allowed={evidence_id})
        self.assertEqual(self.workspace.state, before)

    def test_manual_jump_cannot_place_new_lessons_before_started_route(self):
        evidence = self.assess()
        started_space = self.current_space()
        course = self.workspace.state["courses"][0]
        earlier = copy.deepcopy(started_space)
        earlier.update(id="earlier", nodes=[], completed=False)
        later = copy.deepcopy(earlier)
        later.update(id="later")
        self.workspace.state["spaces"].extend([earlier, later])
        course["lessonOrder"] = [earlier["id"], started_space["id"], later["id"]]
        syllabus = self.learning.syllabus(course["id"])["lessons"]
        self.assertEqual([s["editable"] for s in syllabus], [False, False, True])
        delta = dict(
            reason="Добавим практику после начатой части.",
            events=[evidence],
            add=[dict(id="practice", title="Практика", goal="Новый пример")],
            skip=[],
            order=["practice", later["id"]],
        )
        self.learning.adapt(course["id"], delta, {evidence}, complete=False, allowed={evidence})
        self.assertEqual(course["lessonOrder"][:2], [earlier["id"], started_space["id"]])
        self.workspace.ai.nextLesson()
        self.assertEqual(self.current_space()["title"], "Практика")

    def test_relations_and_latest_assessments_follow_source_event_order(self):
        older = self.learning.record(
            "message", self.current_space(), "side", dict(text="Ранний ошибочный ответ")
        )
        newer = self.learning.record(
            "message", self.current_space(), "side-answer", dict(text="Поздний правильный ответ")
        )
        request = self.snapshot(nodes={"side-answer"})
        self.learning.apply(patch(request, [observation(newer["id"])]), request)
        request = self.snapshot(nodes={"side"})
        delta = patch(
            request,
            [
                observation(older["id"], "gap"),
                observation(request["outputEventId"], "introduced", "gradient"),
            ],
            [
                concept(),
                dict(id="gradient", label="Градиент", domain="Машинное обучение", aliases=[]),
            ],
        )
        delta["relations"] = [
            dict(source="loss", target="gradient", kind="prerequisite", event=older["id"])
        ]
        self.learning.apply(delta, request)
        self.assertEqual(self.learning.view()["concepts"][0]["status"], "demonstrated")
        self.assertEqual(len(self.learning.view()["relations"]), 1)
        self.learning.invalidate(self.current_space()["id"], {"side"})
        self.assertEqual(self.learning.view()["relations"], [])

    def test_graph_and_pending_events_restore_after_restart(self):
        self.assess()
        self.workspace.knowledgeCamera(40, -60, 0.7)
        self.workspace.draft("intro")
        self.workspace.submit(self.current_space()["nodes"][-1]["id"], "Новый вопрос")
        self.workspace.flush()
        restored = base.module.Workspace(self.path)
        try:
            self.assertEqual(restored.knowledge_data(), self.workspace.knowledge_data())
            self.assertGreater(restored.knowledge_data()["pending"], 0)
        finally:
            restored.ai.close()
            restored.timer.stop()
            restored.db.close()

    def test_graph_ui_filters_evidence_navigation_and_camera(self):
        for font_file in (base.APP_ROOT / "app/fonts").glob("*.ttf"):
            self.assertNotEqual(QFontDatabase.addApplicationFont(str(font_file)), -1)
        cast(QGuiApplication, base.app).setFont(QFont("JetBrainsMono Nerd Font", 10))
        event = self.assess()
        request = self.snapshot()
        delta = patch(
            request,
            [observation(request["outputEventId"], "introduced", "gradient")],
            [
                concept(),
                dict(id="gradient", label="Градиент", domain="Машинное обучение", aliases=[]),
            ],
        )
        delta["relations"] = [
            dict(
                source="loss",
                target="gradient",
                kind="prerequisite",
                event=request["outputEventId"],
            )
        ]
        self.learning.apply(delta, request)
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty("workspace", self.workspace)
        engine.rootContext().setContextProperty("ai", self.workspace.ai)
        engine.rootContext().setContextProperty("storagePath", str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(e.toString() for e in errors))
        engine.load(QUrl.fromLocalFile(str(base.APP_ROOT / "app/qml/Main.qml")))
        self.assertTrue(engine.rootObjects(), warnings)
        root = cast(QQuickWindow, engine.rootObjects()[0])
        QTest.qWait(100)

        def find(item, name):
            if item.objectName() == name:
                return item
            for child in item.childItems():
                found = find(child, name)
                if found is not None:
                    return found
            return None

        navigation = find(root.contentItem(), "navigate-knowledge")
        assert navigation is not None
        QTest.mouseClick(
            root,
            Qt.MouseButton.LeftButton,
            Qt.KeyboardModifier.NoModifier,
            navigation.mapToScene(QPointF(50, 20)).toPoint(),
        )
        QTest.qWait(60)
        page = find(root.contentItem(), "knowledge-page")
        assert page is not None
        cid = self.learning.view()["concepts"][0]["id"]
        card = find(root.contentItem(), "concept-" + cid)
        assert card is not None
        point = card.mapToScene(QPointF(80, 30)).toPoint()
        QTest.mouseClick(root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, point)
        QTest.qWait(50)
        self.assertEqual(page.property("selectedId"), cid)
        self.assertTrue(
            root.grabWindow().save(str(base.APP_ROOT / "smoke-output" / "knowledge.png"))
        )
        search = find(root.contentItem(), "knowledge-search")
        assert search is not None
        search.setProperty("text", "missing")
        QTest.qWait(40)
        self.assertIsNone(find(root.contentItem(), "concept-" + cid))
        search.setProperty("text", "Потерь")
        QTest.qWait(40)
        self.assertIsNotNone(find(root.contentItem(), "concept-" + cid))
        status = find(root.contentItem(), "knowledge-status")
        assert status is not None
        status.setProperty("currentIndex", 4)
        QTest.qWait(40)
        self.assertIsNone(find(root.contentItem(), "concept-" + cid))
        status.setProperty("currentIndex", 0)
        self.workspace.create_course("Другой курс", "Другая цель")
        courses = find(root.contentItem(), "knowledge-course")
        assert courses is not None
        courses.setProperty("currentIndex", 2)
        QTest.qWait(40)
        self.assertIsNone(find(root.contentItem(), "concept-" + cid))
        courses.setProperty("currentIndex", 0)
        QTest.qWait(60)
        canvas = find(root.contentItem(), "knowledge-canvas")
        assert canvas is not None
        start = canvas.mapToScene(QPointF(30, 250)).toPoint()
        before = page.property("panX")
        QTest.mousePress(root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start)
        QTest.mouseMove(root, start + QPoint(50, 20), 20)
        QTest.mouseRelease(
            root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start + QPoint(50, 20)
        )
        self.assertGreater(page.property("panX"), before)
        self.assertEqual(self.learning.data["camera"]["x"], page.property("panX"))
        link = find(root.contentItem(), "evidence-" + event)
        assert link is not None
        point = link.mapToScene(QPointF(60, 15)).toPoint()
        QTest.mouseClick(root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, point)
        QTest.qWait(50)
        self.assertEqual(root.property("section"), "space")
        self.assertEqual(root.property("selectedNode"), "side")
        self.assertEqual(warnings, [])
        base.close_qml_engine(engine, root)
        self.assertEqual(warnings, [])
