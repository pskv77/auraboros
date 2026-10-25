import json
import time
from typing import cast

import support as base
from ai import CredentialVault
from contracts import JsonObject
from PySide6.QtCore import QPointF, Qt, QUrl
from PySide6.QtQml import QQmlApplicationEngine
from PySide6.QtQuick import QQuickWindow
from PySide6.QtTest import QTest


class FakeBridge:
    def __init__(self):
        self.sent: list[JsonObject] = []

    def send(self, message: JsonObject) -> None:
        self.sent.append(message)

    def close(self):
        pass


class LearningTests(base.WorkspaceCase):
    def connect_fixture(self):
        ai = self.workspace.ai
        bridge = FakeBridge()
        ai.bridge = bridge
        self.bridge = bridge
        ai.providers[0].update(connected=True, models=[dict(id="fixture", name="Fixture")])
        self.workspace.state["settings"] = dict(provider="openai-codex", model="fixture")
        return ai

    def test_dpapi_vault_never_stores_plaintext(self):
        vault = CredentialVault(self.path.with_name("vault.bin"))
        token = {
            "type": "oauth",
            "access": "synthetic-not-a-real-token",
            "refresh": "synthetic-refresh",
            "expires": 123,
        }
        vault.operation("write", "openai-codex", token)
        self.assertNotIn(b"synthetic-not-a-real-token", vault.path.read_bytes())
        self.assertEqual(vault.operation("read", "openai-codex"), token)
        self.assertEqual(vault.operation("list"), [dict(providerId="openai-codex", type="oauth")])
        vault.operation("delete", "openai-codex")
        self.assertIsNone(vault.operation("read", "openai-codex"))

    def test_plan_lesson_quiz_and_completion(self):
        ai = self.connect_fixture()
        ai.plan("Тестовый курс", "Понять производные", "Стандартный курс")
        op = ai.operation
        assert op is not None
        self.assertEqual(self.bridge.sent[-1]["kind"], "plan")
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Производные",
                    summary="От изменения к скорости.",
                    lessons=[
                        dict(title="Изменение", goal="Понять изменение функции"),
                        dict(title="Скорость", goal="Понять скорость изменения"),
                    ],
                ),
            )
        )
        ai.updatePlan(0, "title", "Приращение")
        ai.acceptPlan()
        space = self.current_space()
        self.assertIn("Приращение", space["title"])
        self.assertEqual(space["nodes"], [])
        ai.startLesson()
        op = dict(ai.operation or {})
        ai.receive(dict(type="delta", id=op["id"], text="Что изменяется?"))
        self.assertEqual(space["nodes"][0]["text"], "Что изменяется?")
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(
                    title="Один шаг",
                    text="Измерим изменение.",
                    complete=False,
                    quiz=dict(
                        question="Что сравниваем?",
                        options=["Два значения", "Цвет"],
                        correct=0,
                        explanation="Изменение — разность значений.",
                    ),
                ),
            )
        )
        quiz = space["nodes"][-1]
        self.assertEqual(quiz["kind"], "quiz")
        self.workspace.answer(quiz["id"], 0)
        self.assertIn("Изменение — разность значений.", self.bridge.sent[-1]["prompt"])
        op = dict(ai.operation or {})
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(title="Готово", text="Цель урока достигнута.", complete=True),
            )
        )
        self.assertTrue(space["completed"])
        self.assertEqual(space["nodes"][-1]["kind"], "complete")
        ai.nextLesson()
        self.assertIn("Скорость", self.current_space()["title"])

    def test_branch_context_excludes_siblings_and_deleted_continuation(self):
        ai = self.workspace.ai
        space = self.current_space()
        history = json.loads(ai.ancestry(space, "question"))
        self.assertFalse(any("градиент" in x["text"] for x in history))
        self.workspace.edit("side", "Исправленный вопрос")
        history = ai.ancestry(space, "side")
        self.assertNotIn("градиент", history)
        self.assertIn("Исправленный вопрос", history)

    def test_reply_goes_to_original_space_after_switch(self):
        ai = self.connect_fixture()
        original = self.current_space()
        ai.reply(original, "side")
        op = dict(ai.operation or {})
        self.workspace.sublesson("intro")
        other = self.current_space()
        ai.receive(
            dict(
                type="result",
                id=op["id"],
                data=dict(title="Ответ", text="Ответ в исходном Space.", complete=False),
            )
        )
        self.assertTrue(any(n["text"] == "Ответ в исходном Space." for n in original["nodes"]))
        self.assertFalse(any(n["text"] == "Ответ в исходном Space." for n in other["nodes"]))

    def test_real_pi_process_status_without_login(self):
        ai = self.workspace.ai
        notices = []
        self.workspace.notice.connect(notices.append)
        ai.refresh()
        deadline = time.monotonic() + 35
        while ai.operation and time.monotonic() < deadline:
            QTest.qWait(50)
        self.assertIsNone(ai.operation, notices)
        self.assertTrue(ai.providers[0]["models"], notices)
        self.assertFalse(any(p["connected"] for p in ai.providers))

    def test_model_picker_and_editable_plan_render_without_warnings(self):
        ai = self.connect_fixture()
        ai.providers[0]["models"].append(dict(id="fixture-two", name="Second fixture"))
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty("workspace", self.workspace)
        engine.rootContext().setContextProperty("ai", ai)
        engine.rootContext().setContextProperty("storagePath", str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(e.toString() for e in errors))
        engine.load(QUrl.fromLocalFile(str(base.APP_ROOT / "app/qml/Main.qml")))
        self.assertTrue(engine.rootObjects(), warnings)
        root = cast(QQuickWindow, engine.rootObjects()[0])
        root.setProperty("section", "settings")
        QTest.qWait(150)

        def find(item, name):
            if item.objectName() == name:
                return item
            for child in item.childItems():
                found = find(child, name)
                if found is not None:
                    return found
            return None

        combo = find(root.contentItem(), "model-select")
        self.assertIsNotNone(combo)
        point = combo.mapToScene(QPointF(80, 20)).toPoint()
        QTest.mouseClick(root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, point)
        QTest.qWait(100)
        self.assertTrue(combo.property("menuOpen"))
        QTest.keyClick(root, Qt.Key.Key_Escape)
        self.workspace.state["draftPlan"] = dict(
            title="План",
            summary="Описание",
            goal="Цель",
            type="Курс",
            lessons=[dict(title="Первая тема", goal="Понять первую тему")],
        )
        self.workspace.save()
        root.setProperty("section", "builder")
        QTest.qWait(150)
        self.assertEqual(warnings, [])
        root.close()
        engine.deleteLater()
        base.app.processEvents()
