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

    def test_github_copilot_is_supported_in_vault_and_provider_list(self):
        vault = CredentialVault(self.path.with_name("vault-github.bin"))
        token = {
            "type": "oauth",
            "access": "synthetic-copilot-access",
            "refresh": "synthetic-copilot-refresh",
            "expires": 999,
        }
        vault.operation("write", "github-copilot", token)
        self.assertNotIn(b"synthetic-copilot-access", vault.path.read_bytes())
        self.assertEqual(vault.operation("read", "github-copilot"), token)
        self.assertIn(
            dict(providerId="github-copilot", type="oauth"), vault.operation("list")
        )
        vault.operation("delete", "github-copilot")
        self.assertIsNone(vault.operation("read", "github-copilot"))
        ids = [provider["id"] for provider in self.workspace.ai.providers]
        self.assertIn("github-copilot", ids)

    def test_status_update_tracks_provider_connectivity_and_auth_cleanup(self):
        ai = self.workspace.ai
        ai.operation = dict(id="status-1", kind="status")
        ai.receive(
            dict(
                type="result",
                id="status-1",
                data={
                    "providers": [
                        dict(
                            id="openai-codex",
                            name="ChatGPT / Codex",
                            connected=True,
                            models=[dict(id="gpt-5", name="GPT-5")],
                        ),
                        dict(
                            id="github-copilot",
                            name="GitHub Copilot",
                            connected=True,
                            models=[dict(id="copilot-gpt-5", name="Copilot GPT-5")],
                        ),
                        dict(id="claude-code", name="Claude", connected=False, models=[]),
                    ]
                },
            )
        )
        self.assertTrue(ai.w.state["connections"]["github-copilot"])
        ai.operation = dict(id="login-1", kind="login", label="Вход в аккаунт…")
        ai.auth = {"promptId": "prompt-1", "message": "Подтверди вход"}
        ai.receive(
            dict(
                type="error",
                id="login-1",
                error="Выполни вход заново.",
                reauthProvider="github-copilot",
            )
        )
        copilot = next(p for p in ai.providers if p["id"] == "github-copilot")
        self.assertFalse(copilot["connected"])
        self.assertEqual(copilot["serviceStatus"], "reauth_required")
        self.assertFalse(ai.w.state["connections"]["github-copilot"])

    def test_copilot_model_rejection_keeps_credential_and_other_models(self):
        ai = self.workspace.ai
        ai.providers[1].update(
            connected=True,
            credentialStored=True,
            models=[
                dict(id="gpt-5.6-luna", name="GPT-5.6 Luna"),
                dict(id="claude-haiku-4.5", name="Claude Haiku 4.5"),
            ],
        )
        self.workspace.state["settings"] = dict(
            provider="github-copilot", model="gpt-5.6-luna"
        )
        self.workspace.state["verified"] = ["github-copilot", "gpt-5.6-luna"]
        ai.operation = dict(id="generate-1", kind="generate", provider="github-copilot")
        ai.receive(
            dict(
                type="error",
                id="generate-1",
                error="Модель отклонена.",
                rejectedModelProvider="github-copilot",
                rejectedModel="gpt-5.6-luna",
            )
        )
        copilot = next(p for p in ai.providers if p["id"] == "github-copilot")
        self.assertTrue(copilot["connected"])
        self.assertTrue(copilot["credentialStored"])
        self.assertEqual(copilot["serviceStatus"], "model_rejected")
        self.assertEqual([m["id"] for m in copilot["models"]], ["claude-haiku-4.5"])
        self.assertEqual(copilot["rejectedModelIds"], ["gpt-5.6-luna"])
        self.assertNotIn("verified", self.workspace.state)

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

        ai.auth = {
            "promptId": "prompt-domain",
            "message": "GitHub Enterprise URL/domain (blank for github.com)",
            "prompt": {
                "type": "text",
                "message": "GitHub Enterprise URL/domain (blank for github.com)",
                "optional": True,
            },
        }
        ai.changed.emit()
        QTest.qWait(50)
        auth_continue = find(root.contentItem(), "auth-continue")
        self.assertIsNotNone(auth_continue)
        self.assertTrue(auth_continue.property("enabled"))
        ai.auth = {
            "promptId": "prompt-code",
            "message": "Введи код",
            "prompt": {"type": "manual_code", "message": "Введи код"},
        }
        ai.changed.emit()
        QTest.qWait(50)
        self.assertFalse(auth_continue.property("enabled"))
        ai.auth = {}
        ai.providers[1].update(
            connected=True,
            credentialStored=True,
            serviceStatus="model_rejected",
            serviceAvailable=None,
            models=[dict(id="claude-haiku-4.5", name="Claude Haiku 4.5")],
        )
        ai.changed.emit()
        QTest.qWait(50)
        restriction = find(root.contentItem(), "copilot-restriction")
        self.assertIsNotNone(restriction)
        self.assertTrue(restriction.property("visible"))
        combo = find(root.contentItem(), "model-select")
        self.assertIsNotNone(combo)
        scroll = find(root.contentItem(), "learning-scroll")
        self.assertIsNotNone(scroll)
        point = combo.mapToScene(QPointF(80, 20)).toPoint()
        if point.y() < 0 or point.y() >= root.height():
            flickable = scroll.property("contentItem")
            target = flickable.property("contentY") + point.y() - root.height() / 2
            maximum = max(0.0, flickable.property("contentHeight") - flickable.height())
            flickable.setProperty("contentY", max(0.0, min(target, maximum)))
            QTest.qWait(50)
        point = combo.mapToScene(QPointF(80, 20)).toPoint()
        self.assertGreaterEqual(point.x(), 0)
        self.assertLess(point.x(), root.width())
        self.assertGreaterEqual(point.y(), 0)
        self.assertLess(point.y(), root.height())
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
        root.close()
        engine.deleteLater()
        base.app.processEvents()
        self.assertEqual(warnings, [])
