"""Verification persistence, stale responses, quiz gating, and mastery separation."""

import copy
from typing import cast
from unittest.mock import patch

import support as base
from contracts import FactCheckResult, Node
from factcheck import append_check, checked_result, reliability
from knowledge import migrate
from PySide6.QtCore import QMetaObject, QUrl
from PySide6.QtQml import QJSValue, QQmlApplicationEngine, QQmlExpression
from PySide6.QtQuick import QQuickItem, QQuickWindow
from PySide6.QtTest import QTest
from test_ai import FakeBridge
from test_knowledge import concept, observation


def check(verdict: str = "confirmed", url: str = "https://example.org/source") -> FactCheckResult:
    quote = "Primary source evidence for the synthetic fixture."
    return cast(
        FactCheckResult,
        dict(
            checkedAt="2026-10-26T00:00:00Z",
            status="complete",
            limitation="",
            sources=[
                dict(
                    id="S1",
                    url=url,
                    title="Fixture source",
                    retrievedAt="2026-10-26T00:00:00Z",
                    contentHash="a" * 64,
                    excerpts=[quote],
                )
            ],
            claims=[
                dict(
                    id="C1",
                    text="A verifiable claim",
                    target="explanation",
                    verdict=verdict,
                    explanation="Evidence and scope",
                    citations=[dict(source="S1", quote=quote)],
                )
            ],
        ),
    )


class FactCheckTests(base.WorkspaceCase):
    def connect_fixture(self):
        ai = self.workspace.ai
        self.bridge = FakeBridge()
        ai.bridge = self.bridge
        ai.providers[0].update(connected=True, models=[dict(id="fixture", name="Fixture")])
        self.workspace.state["settings"] = dict(provider="openai-codex", model="fixture")
        return ai

    def deliver(self, result: FactCheckResult) -> None:
        ai = self.workspace.ai
        assert ai.operation
        ai.receive(dict(type="result", id=ai.operation["id"], data=dict(factCheck=result)))

    def test_migration_to_v2_preserves_history_without_automatic_checks(self):
        legacy = copy.deepcopy(self.workspace.state)
        legacy["schemaVersion"] = 1
        nodes = copy.deepcopy(legacy["spaces"][0]["nodes"])
        events = copy.deepcopy(legacy["knowledge"]["events"])
        migrate(legacy)
        self.assertEqual(legacy["schemaVersion"], 2)
        self.assertEqual(legacy["spaces"][0]["nodes"], nodes)
        self.assertEqual(legacy["knowledge"]["events"], events)
        self.assertFalse(any(n.get("factChecks") for n in nodes))
        legacy["schemaVersion"] = 3
        with self.assertRaises(ValueError):
            migrate(legacy)

    def test_manual_check_follows_original_space_and_keeps_text_history_and_mastery(self):
        ai = self.connect_fixture()
        space = self.current_space()
        node = space["nodes"][0]
        text = node["text"]
        ai.factCheck(node["id"])
        self.assertEqual(self.bridge.sent[-1]["kind"], "factcheck")
        self.assertNotIn("context", self.bridge.sent[-1]["prompt"])
        self.workspace.create_course("Other", "Other")
        self.deliver(check())
        self.assertEqual(node["text"], text)
        self.assertEqual(node["factChecks"][0]["space"], space["id"])
        self.assertEqual(self.workspace.learning.data["observations"], [])
        self.assertEqual(self.workspace.learning.data["events"][-1]["kind"], "factcheck")
        self.workspace.activate(space["id"])
        ai.factCheck(node["id"])
        self.deliver(check("disputed"))
        self.workspace.flush()
        restored = base.module.Workspace(self.path)
        try:
            saved = restored.state["spaces"][0]["nodes"][0]
            self.assertEqual(len(saved["factChecks"]), 2)
            self.assertEqual(saved["text"], text)
            self.assertEqual(saved["reliability"], "disputed")
            self.assertEqual(reliability(saved), "disputed")
        finally:
            restored.ai.close()
            restored.timer.stop()
            restored.db.close()

    def test_changed_or_deleted_answer_rejects_late_check(self):
        ai = self.connect_fixture()
        node = self.current_space()["nodes"][0]
        ai.factCheck(node["id"])
        node["text"] += " edited"
        self.deliver(check())
        self.assertNotIn("factChecks", node)
        ai.factCheck(node["id"])
        self.current_space()["nodes"].remove(node)
        self.deliver(check())
        self.assertNotIn("factChecks", node)

    def test_failed_recheck_does_not_erase_prior_dispute(self):
        ai = self.connect_fixture()
        space = self.current_space()
        node = space["nodes"][0]
        append_check(node, space["id"], "fixture", "fixture", check("refuted"))
        ai.factCheck(node["id"])
        ai.failure("Запрос остановлен.")
        self.assertEqual(len(node["factChecks"]), 2)
        self.assertEqual(reliability(node), "refuted")
        self.assertEqual(node["factChecks"][-1]["result"]["status"], "error")
        self.assertEqual(checked_result({"claims": []})["status"], "error")
        broken = check()
        broken["claims"][0]["citations"][0]["quote"] = "invented"
        self.assertEqual(checked_result(broken)["status"], "error")

    def test_disputed_quiz_is_ungraded_and_cannot_increase_mastery(self):
        space = self.current_space()
        quiz = next(n for n in space["nodes"] if n["kind"] == "quiz")
        append_check(quiz, space["id"], "fixture", "fixture", check("disputed"))
        self.workspace.learning.reconcile_reliability()
        self.assertFalse(quiz["graded"])
        self.workspace.answer(quiz["id"], quiz["correct"])
        event = self.workspace.learning.data["events"][-1]
        self.assertEqual(event["payload"]["outcome"], "ungraded")
        request = self.workspace.learning.request("claim", space=space, ancestors={quiz["id"]})
        delta = dict(
            processedEvents=[event["id"]],
            concepts=[concept()],
            observations=[observation(event["id"])],
            relations=[],
        )
        with self.assertRaises(ValueError):
            self.workspace.learning.apply(delta, request)
        self.assertNotIn('"correct"', self.workspace.ai.ancestry(space, quiz["id"]))

    def test_disputed_evidence_stays_in_graph_but_cannot_skip_lessons(self):
        space = self.current_space()
        learning = self.workspace.learning
        event = learning.record("message", space, "side", dict(text="Substantive answer"))
        request = learning.request("loss", space=space, ancestors={"side"})
        learning.apply(
            dict(
                processedEvents=[event["id"]],
                concepts=[concept()],
                observations=[observation(event["id"])],
                relations=[],
            ),
            request,
        )
        self.assertEqual(learning.view()["concepts"][0]["status"], "demonstrated")
        self.workspace.create_course("Future", "Future goal")
        future = self.current_space()
        future["course"] = space["course"]
        future["nodes"] = []
        self.workspace.state["courses"][0]["lessonOrder"].append(future["id"])
        future.update(skipped=True, skippedBy=[event["id"]])
        node = next(n for n in space["nodes"] if n["id"] == "intro")
        append_check(node, space["id"], "fixture", "fixture", check("refuted"))
        learning.reconcile_reliability()
        item = learning.view()["concepts"][0]
        self.assertEqual(item["status"], "demonstrated")
        self.assertEqual(item["reliability"], "refuted")
        self.assertEqual(item["evidenceEvents"], [])
        self.assertFalse(future["skipped"])
        with self.assertRaises(ValueError):
            learning.adapt(
                space["course"],
                dict(
                    reason="skip",
                    events=[event["id"]],
                    add=[],
                    skip=[future["id"]],
                    order=[future["id"]],
                ),
                {event["id"]},
                complete=False,
                allowed={event["id"]},
            )
        independent: Node = dict(
            id="independent",
            parent="",
            kind="user",
            title="Answer",
            text="Independent evidence",
            x=0,
            y=0,
        )
        space["nodes"].append(independent)
        other = learning.record("message", space, independent["id"], dict(text=independent["text"]))
        request = learning.request("math", space=space, ancestors={independent["id"]})
        learning.apply(
            dict(
                processedEvents=[other["id"]],
                concepts=[concept("math", "Mathematics")],
                observations=[observation(other["id"], ref="math")],
                relations=[],
            ),
            request,
        )
        with self.assertRaises(ValueError):
            learning.adapt(
                space["course"],
                dict(
                    reason="Mixed evidence",
                    events=[event["id"], other["id"]],
                    add=[],
                    skip=[future["id"]],
                    order=[future["id"]],
                ),
                {other["id"]},
                complete=False,
                allowed={event["id"], other["id"]},
            )

    def test_web_access_is_independent_of_an_ordinary_response(self):
        ai = self.connect_fixture()
        ai.test()
        assert ai.operation
        ai.receive(dict(type="result", id=ai.operation["id"], data=dict(text="Connected")))
        self.assertEqual(ai.view_data()["webAccess"], {})
        ai.testWeb()
        assert ai.operation
        ai.receive(dict(type="research_stage", id=ai.operation["id"], stage="reading"))
        self.assertIn("Читаю", ai.view_data()["operation"])
        ai.receive(
            dict(
                type="result",
                id=ai.operation["id"],
                data=dict(available=True, checkedAt="now", limitation=""),
            )
        )
        self.assertTrue(ai.view_data()["webAccess"]["available"])
        ai.testWeb()
        self.assertEqual(ai.view_data()["webAccess"], {})
        ai.failure("Веб-поиск недоступен.")
        self.assertFalse(ai.view_data()["webAccess"]["available"])

    def test_source_opening_accepts_only_registered_visible_web_links(self):
        space = self.current_space()
        quiz = next(n for n in space["nodes"] if n["kind"] == "quiz")
        url = "https://example.org/answer-secret"
        append_check(quiz, space["id"], "fixture", "fixture", check(url=url))
        with patch("main.QDesktopServices.openUrl", return_value=True) as open_url:
            self.workspace.openSource(url)
            self.workspace.openSource("file:///C:/private")
            self.assertEqual(open_url.call_count, 0)
            self.workspace.answer(quiz["id"], 1)
            self.workspace.openSource(url)
            open_url.assert_called_once_with(QUrl(url))

    def test_claims_history_and_quiz_gating_render_without_warnings(self):
        space = self.current_space()
        node = space["nodes"][0]
        literal_source = check()
        literal_source["sources"][0]["title"] = "<b>Literal source title</b>"
        append_check(node, space["id"], "fixture", "fixture", literal_source)
        append_check(node, space["id"], "fixture", "fixture", check("disputed"))
        quiz = next(n for n in space["nodes"] if n["kind"] == "quiz")
        append_check(
            quiz, space["id"], "fixture", "fixture", check(url="https://example.org/answer-secret")
        )
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty("workspace", self.workspace)
        engine.rootContext().setContextProperty("ai", self.workspace.ai)
        engine.rootContext().setContextProperty("storagePath", str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(e.toString() for e in errors))
        engine.load(QUrl.fromLocalFile(str(base.APP_ROOT / "app/qml/Main.qml")))
        self.assertTrue(engine.rootObjects(), warnings)
        root = cast(QQuickWindow, engine.rootObjects()[0])

        def items(item: QQuickItem) -> list[QQuickItem]:
            return [
                item,
                *(descendant for child in item.childItems() for descendant in items(child)),
            ]

        try:
            QTest.qWait(150)
            views = items(root.contentItem())
            panel = next(i for i in views if i.objectName() == "factcheck-question")
            button = next(i for i in views if i.objectName() == "check-question")
            self.assertFalse(button.isVisible())
            self.assertFalse(panel.isVisible())
            self.assertEqual(cast(QJSValue, panel.property("records")).toVariant(), [])
            intro = next(i for i in views if i.objectName() == "factcheck-intro")
            intro.setProperty("history", True)
            QTest.qWait(50)
            source_text = next(
                i
                for i in items(intro)
                if i.property("text") == "S1 · <b>Literal source title</b> ↗"
                and i.metaObject().indexOfProperty("textFormat") >= 0
            )
            self.assertTrue(
                QQmlExpression(engine.rootContext(), source_text, "textFormat === 0").evaluate()[0]
            )
            expand = next(
                i for i in items(intro) if str(i.property("text")).startswith("▸ Утверждения")
            )
            self.assertTrue(QMetaObject.invokeMethod(expand, "click"))
            QTest.qWait(50)
            self.assertTrue(
                any(str(i.property("text")).startswith("Подтверждено ·") for i in items(intro))
            )
            self.workspace.answer("question", 1)
            QTest.qWait(50)
            panel = next(
                i for i in items(root.contentItem()) if i.objectName() == "factcheck-question"
            )
            records = panel.property("records")
            self.assertTrue(records.toVariant() if isinstance(records, QJSValue) else records)
            target = next(
                (font for font in self.workspace.fonts() if font != base.module.DEFAULT_FONT), None
            )
            self.assertIsNotNone(
                target, "A second Cyrillic font is required for the font regression"
            )
            if target is not None:
                self.workspace.chooseFont(target)
                QTest.qWait(50)
                families = {
                    item.property("font").family()
                    for item in items(root.contentItem())
                    if item.metaObject().indexOfProperty("font") >= 0
                }
                self.assertEqual(families, {target})
            self.assertEqual(warnings, [])
        finally:
            root.close()
            engine.deleteLater()
            base.app.processEvents()
