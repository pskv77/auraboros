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

    def test_openrouter_credential_is_encrypted_and_provider_is_registered(self):
        vault = CredentialVault(self.path.with_name("vault-openrouter.bin"))
        key = "synthetic-openrouter-key"
        credential = {
            "type": "oauth",
            "access": key,
            "refresh": "",
            "expires": 9007199254740991,
        }
        vault.operation("write", "openrouter", credential)
        self.assertNotIn(key.encode(), vault.path.read_bytes())
        self.assertEqual(vault.operation("read", "openrouter"), credential)
        vault.operation("delete", "openrouter")
        self.assertIsNone(vault.operation("read", "openrouter"))
        self.assertIn("openrouter", [provider["id"] for provider in self.workspace.ai.providers])

    def test_openrouter_paid_model_requires_explicit_session_confirmation(self):
        ai = self.workspace.ai
        openrouter = next(provider for provider in ai.providers if provider["id"] == "openrouter")
        openrouter.update(
            connected=True,
            credentialStored=True,
            models=[
                dict(
                    id="free/model",
                    name="Free model",
                    pricing="free",
                    price="бесплатно",
                ),
                dict(
                    id="paid/model",
                    name="Paid model",
                    pricing="paid",
                    price="$1/$2 за 1M токенов (ввод/вывод)",
                    pricingConfirmation="paid-price-v1",
                ),
                dict(
                    id="unknown/model",
                    name="Unknown model",
                    pricing="unknown",
                    price="стоимость неизвестна",
                    pricingConfirmation="unknown-price-v1",
                ),
            ],
        )
        ai.select("openrouter", "paid/model")
        self.assertEqual(
            self.workspace.state.get("settings"),
            {
                "provider": "openrouter",
                "model": "paid/model",
            },
        )
        self.assertEqual(ai.view_data()["paidConfirmation"]["model"], "paid/model")
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        ai.confirmPaidModel()
        self.assertEqual(
            self.workspace.state["settings"],
            {"provider": "openrouter", "model": "paid/model"},
        )
        self.assertTrue(ai.view_data()["connected"])
        self.assertFalse(ai.view_data()["pricingConfirmationRequired"])
        bridge = FakeBridge()
        ai.bridge = bridge
        ai.test()
        self.assertEqual(bridge.sent[-1]["pricingConfirmation"], "paid-price-v1")
        ai.operation = None
        ai.confirmed_paid_models.clear()
        self.assertFalse(ai.view_data()["connected"], "restart must require confirmation again")
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        self.assertEqual(ai.view_data()["paidConfirmation"]["model"], "paid/model")
        ai.select("openrouter", "unknown/model")
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        self.assertEqual(ai.view_data()["paidConfirmation"]["model"], "unknown/model")
        openrouter["models"][2].pop("pricingConfirmation")
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        ai.confirmPaidModel()
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        self.assertFalse(ai.view_data()["connected"])
        ai.cancelPaidModel()
        self.assertEqual(self.workspace.state["settings"]["model"], "paid/model")

    def test_openrouter_confirmation_tracks_exact_model_account_and_price(self):
        ai = self.workspace.ai
        openrouter = next(provider for provider in ai.providers if provider["id"] == "openrouter")
        openrouter.update(
            connected=True,
            credentialStored=True,
            models=[
                dict(id="free/model", name="Free", pricing="free"),
                dict(
                    id="paid/a",
                    name="Paid A",
                    pricing="paid",
                    pricingConfirmation="account-a-price-1",
                ),
                dict(
                    id="paid/b",
                    name="Paid B",
                    pricing="paid",
                    pricingConfirmation="account-a-price-2",
                ),
            ],
        )
        ai.select("openrouter", "paid/a")
        self.assertEqual(ai.view_data()["selectedModel"], "paid/a")
        self.assertEqual(ai.view_data()["paidConfirmation"]["model"], "paid/a")
        openrouter["models"][1].update(
            pricingConfirmation="account-a-price-1-refreshed",
            price="$2/$4 за 1M токенов (ввод/вывод)",
        )
        self.assertEqual(
            ai.view_data()["paidConfirmation"]["pricingConfirmation"],
            "account-a-price-1-refreshed",
        )
        self.assertIn("$2/$4", ai.view_data()["paidConfirmation"]["price"])
        ai.confirmPaidModel()
        self.assertEqual(
            ai.pricing_confirmation("openrouter", "paid/a"),
            "account-a-price-1-refreshed",
        )

        ai.select("openrouter", "paid/b")
        self.assertEqual(ai.view_data()["selectedModel"], "paid/b")
        self.assertEqual(ai.view_data()["paidConfirmation"]["model"], "paid/b")
        self.assertIsNone(ai.pricing_confirmation("openrouter", "paid/b"))

        ai.select("openrouter", "free/model")
        self.assertEqual(ai.view_data()["selectedModel"], "free/model")
        self.assertEqual(ai.view_data()["paidConfirmation"], {})

        ai.select("openrouter", "paid/a")
        ai.confirmPaidModel()
        openrouter["models"][1]["pricingConfirmation"] = "account-a-price-changed"
        ai.changed.emit()
        self.assertIsNone(ai.pricing_confirmation("openrouter", "paid/a"))
        self.assertEqual(ai.view_data()["paidConfirmation"]["model"], "paid/a")

        ai.bridge = FakeBridge()
        ai.login("openrouter")
        self.assertEqual(ai.confirmed_paid_models, {})

    def test_disconnected_openrouter_catalog_cannot_be_selected_or_used(self):
        ai = self.workspace.ai
        notices = []
        self.workspace.notice.connect(notices.append)
        openrouter = next(provider for provider in ai.providers if provider["id"] == "openrouter")
        openrouter.update(
            connected=False,
            credentialStored=False,
            models=[dict(id="cached/model", name="Cached", pricing="free")],
            catalog=dict(status="stale", source="account_cache"),
        )
        original = dict(self.workspace.state.get("settings", {}))
        ai.select("openrouter", "cached/model")
        self.assertEqual(self.workspace.state.get("settings", {}), original)
        self.assertIn("подключи аккаунт", notices[-1].lower())

    def test_removed_openrouter_model_never_auto_switches_to_another_model(self):
        ai = self.workspace.ai
        self.workspace.state["settings"] = dict(
            provider="openrouter", model="removed/model"
        )
        ai.operation = dict(id="status-openrouter", kind="status", label="Обновление")
        ai.receive(
            dict(
                type="result",
                id="status-openrouter",
                data=dict(
                    providers=[
                        dict(
                            id="openai-codex",
                            name="ChatGPT / Codex",
                            connected=False,
                            models=[],
                        ),
                        dict(
                            id="github-copilot",
                            name="GitHub Copilot",
                            connected=False,
                            models=[],
                        ),
                        dict(
                            id="openrouter",
                            name="OpenRouter",
                            connected=True,
                            credentialStored=True,
                            models=[dict(id="other/free", name="Other", pricing="free")],
                            catalog=dict(status="current", source="account"),
                        ),
                        dict(id="claude-code", name="Claude", connected=False, models=[]),
                    ]
                ),
            )
        )
        self.assertEqual(
            self.workspace.state["settings"],
            {"provider": "openrouter", "model": "removed/model"},
        )
        self.assertFalse(ai.view_data()["connected"])

    def test_selecting_openrouter_provider_does_not_preselect_a_model(self):
        ai = self.workspace.ai
        openrouter = next(provider for provider in ai.providers if provider["id"] == "openrouter")
        openrouter.update(
            connected=True,
            credentialStored=True,
            models=[dict(id="free/model", name="Free", pricing="free")],
        )
        ai.selectProvider("openrouter")
        self.assertEqual(
            self.workspace.state["settings"], {"provider": "openrouter", "model": ""}
        )
        self.assertFalse(ai.view_data()["connected"])

    def test_openrouter_free_model_streams_and_saves_lesson_result(self):
        ai = self.workspace.ai
        bridge = FakeBridge()
        ai.bridge = bridge
        openrouter = next(provider for provider in ai.providers if provider["id"] == "openrouter")
        openrouter.update(
            connected=True,
            credentialStored=True,
            models=[dict(id="free/model", name="Free model", pricing="free")],
        )
        self.workspace.state["settings"] = dict(provider="openrouter", model="free/model")
        space = self.current_space()
        ai.reply(space, "side")
        operation = dict(ai.operation or {})
        self.assertEqual(bridge.sent[-1]["provider"], "openrouter")
        self.assertEqual(bridge.sent[-1]["model"], "free/model")
        self.assertIsNone(bridge.sent[-1]["pricingConfirmation"])
        ai.receive(dict(type="delta", id=operation["id"], text="Потоковый ответ"))
        ai.receive(
            dict(
                type="result",
                id=operation["id"],
                data=dict(
                    title="Ответ", text="Сохранённый ответ", complete=False
                ),
            )
        )
        self.assertTrue(
            any(node["text"] == "Сохранённый ответ" for node in space["nodes"])
        )
        self.assertEqual(self.workspace.state["verified"], ["openrouter", "free/model"])

    def test_incomplete_stream_is_never_marked_as_a_completed_lesson(self):
        ai = self.connect_fixture()
        space = self.current_space()
        ai.reply(space, "side")
        operation = dict(ai.operation or {})
        node = next(
            candidate for candidate in space["nodes"] if candidate["id"] == operation["node"]
        )
        ai.receive(
            dict(type="delta", id=operation["id"], text="Осмысленный, но неполный ответ")
        )
        ai.receive(
            dict(
                type="error",
                id=operation["id"],
                turnError="incomplete",
                error="Ответ модели оборван из-за лимита длины. Неполный результат не сохранён.",
            )
        )
        self.assertEqual(node["status"], "error")
        self.assertNotEqual(node["kind"], "complete")
        self.assertEqual(node["text"], "Осмысленный, но неполный ответ")
        self.assertFalse(space.get("completed", False))
        self.assertIsNone(ai.operation)

    def test_openrouter_rate_limit_preserves_partial_lesson_for_manual_retry(self):
        ai = self.workspace.ai
        self.bridge = FakeBridge()
        ai.bridge = self.bridge
        openrouter = next(provider for provider in ai.providers if provider["id"] == "openrouter")
        openrouter.update(
            connected=True,
            credentialStored=True,
            models=[dict(id="free/model", name="Free", pricing="free")],
        )
        self.workspace.state["settings"] = dict(provider="openrouter", model="free/model")
        space = self.current_space()
        ai.reply(space, "side")
        operation = dict(ai.operation or {})
        node = next(
            candidate for candidate in space["nodes"] if candidate["id"] == operation["node"]
        )
        ai.receive(dict(type="delta", id=operation["id"], text="Частичный ответ"))
        requests_before_error = len(self.bridge.sent)
        ai.receive(
            dict(
                type="error",
                id=operation["id"],
                providerError="rate_limited",
                retryAfterSeconds=17,
                error="OpenRouter временно ограничил частоту запросов. Повтори попытку не раньше чем через 17 сек.",
            )
        )
        self.assertEqual(node["status"], "error")
        self.assertEqual(node["text"], "Частичный ответ")
        self.assertFalse(space.get("completed", False))
        self.assertEqual(len(self.bridge.sent), requests_before_error)
        self.assertIsNone(ai.operation)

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
        # Follow the production navigation path: a C++ property write may leave the QML
        # section binding active, allowing workspace.changed to switch the page again.
        ai.navigate.emit("settings")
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
        ai.providers[2].update(
            connected=True,
            credentialStored=True,
            models=[
                dict(
                    id="openrouter/free",
                    name="OpenRouter Free",
                    label="Бесплатно · OpenRouter Free",
                    pricing="free",
                    structuredOutput="unsupported",
                ),
                dict(
                    id="openrouter/paid",
                    name="OpenRouter Paid",
                    label="Платно · OpenRouter Paid",
                    pricing="paid",
                    price="$1/$2 за 1M токенов (ввод/вывод)",
                    pricingConfirmation="price-v1",
                    structuredOutput="supported",
                ),
            ],
        )
        self.workspace.state["settings"] = dict(
            provider="openrouter", model="openrouter/free"
        )
        ai.changed.emit()
        QTest.qWait(50)
        provider_combo = find(root.contentItem(), "provider-select")
        model_combo = find(root.contentItem(), "model-select")
        self.assertEqual(provider_combo.property("displayText"), "OpenRouter")
        self.assertEqual(
            model_combo.property("displayText"), "Бесплатно · OpenRouter Free"
        )
        price_confirmation = find(root.contentItem(), "openrouter-price-confirmation")
        self.assertIsNotNone(price_confirmation)
        learning_pages = find(root.contentItem(), "learning-scroll")
        self.assertIsNotNone(learning_pages)
        self.assertFalse(ai.view_data()["pricingConfirmationRequired"])
        self.assertFalse(learning_pages.property("pricingConfirmationRequired"))
        self.assertFalse(price_confirmation.property("confirmationCondition"))
        self.assertFalse(price_confirmation.property("visible"))
        structured_warning = find(root.contentItem(), "openrouter-structured-warning")
        self.assertIsNotNone(structured_warning)
        self.assertTrue(structured_warning.property("visible"))
        self.assertIn("response_format", structured_warning.property("text"))
        ai.select("openrouter", "openrouter/paid")
        QTest.qWait(50)
        self.assertEqual(model_combo.property("displayText"), "Платно · OpenRouter Paid")
        self.assertEqual(root.property("section"), "settings")
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        self.assertEqual(ai.view_data()["paidConfirmation"]["pricingConfirmation"], "price-v1")
        self.assertTrue(learning_pages.property("pricingConfirmationRequired"))
        self.assertTrue(price_confirmation.property("confirmationCondition"))
        visibility_chain = []
        ancestor = price_confirmation.parentItem()
        while ancestor is not None:
            visibility_chain.append(
                f"{ancestor.metaObject().className()}({ancestor.objectName()}): "
                f"visible={ancestor.property('visible')}"
            )
            self.assertTrue(bool(ancestor.property("visible")), visibility_chain)
            ancestor = ancestor.parentItem()
        self.assertTrue(price_confirmation.property("visible"))
        ai.select("openrouter", "openrouter/free")
        QTest.qWait(50)
        self.assertEqual(model_combo.property("displayText"), "Бесплатно · OpenRouter Free")
        self.assertFalse(ai.view_data()["pricingConfirmationRequired"])
        self.assertFalse(price_confirmation.property("visible"))
        ai.select("openrouter", "openrouter/paid")
        QTest.qWait(50)
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        self.assertTrue(price_confirmation.property("visible"))
        ai.providers[2]["models"][1].update(
            price="$2/$4 за 1M токенов (ввод/вывод)",
            pricingConfirmation="price-v2",
        )
        ai.changed.emit()
        QTest.qWait(50)
        self.assertTrue(ai.view_data()["pricingConfirmationRequired"])
        self.assertEqual(ai.view_data()["paidConfirmation"]["pricingConfirmation"], "price-v2")
        self.assertIn("$2/$4", ai.view_data()["paidConfirmation"]["price"])
        self.assertTrue(price_confirmation.property("visible"))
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
        combo = model_combo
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
        ai.navigate.emit("builder")
        QTest.qWait(150)
        base.close_qml_engine(engine, root)
        self.assertEqual(warnings, [])

    def test_openrouter_catalog_states_render_without_warnings(self):
        ai = self.connect_fixture()
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty("workspace", self.workspace)
        engine.rootContext().setContextProperty("ai", ai)
        engine.rootContext().setContextProperty("storagePath", str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(e.toString() for e in errors))
        engine.load(QUrl.fromLocalFile(str(base.APP_ROOT / "app/qml/Main.qml")))
        self.assertTrue(engine.rootObjects(), warnings)
        root = cast(QQuickWindow, engine.rootObjects()[0])
        ai.navigate.emit("settings")
        self.workspace.state["settings"] = dict(provider="openrouter", model="")

        def find(item, name):
            if item.objectName() == name:
                return item
            for child in item.childItems():
                found = find(child, name)
                if found is not None:
                    return found
            return None

        states = [
            (
                "empty",
                dict(
                    id="openrouter",
                    name="OpenRouter",
                    connected=False,
                    credentialStored=False,
                    models=[],
                ),
                False,
            ),
            (
                "disconnected",
                dict(
                    id="openrouter",
                    name="OpenRouter",
                    connected=False,
                    credentialStored=False,
                    models=[dict(id="cached/model", name="Cached", pricing="free")],
                    catalog=dict(status="not_loaded", error=""),
                ),
                False,
            ),
            (
                "refreshing",
                dict(
                    id="openrouter",
                    name="OpenRouter",
                    connected=True,
                    credentialStored=True,
                    models=[],
                    catalog=dict(status="refreshing", error=""),
                ),
                False,
            ),
            (
                "error",
                dict(
                    id="openrouter",
                    name="OpenRouter",
                    connected=True,
                    credentialStored=True,
                    models=[],
                    catalog=dict(status="error", error="Синтетическая ошибка каталога"),
                ),
                True,
            ),
            (
                "capabilities unavailable",
                dict(
                    id="openrouter",
                    name="OpenRouter",
                    connected=True,
                    credentialStored=True,
                    models=[],
                    catalog=dict(status="partial", error="Синтетическая ошибка capabilities"),
                ),
                True,
            ),
            (
                "stale account cache",
                dict(
                    id="openrouter",
                    name="OpenRouter",
                    connected=True,
                    credentialStored=True,
                    models=[dict(id="cached/model", name="Cached", pricing="free")],
                    catalog=dict(
                        status="stale",
                        source="account_cache",
                        updatedAt="2026-10-27T00:00:00.000Z",
                        error="Синтетическая ошибка сети",
                    ),
                ),
                True,
            ),
        ]
        for name, provider, error_visible in states:
            with self.subTest(state=name):
                ai.providers[2] = provider
                ai.changed.emit()
                QTest.qWait(50)
                error_label = find(root.contentItem(), "openrouter-catalog-error")
                self.assertIsNotNone(error_label)
                self.assertEqual(bool(error_label.property("visible")), error_visible)
                if error_visible:
                    self.assertIn("Синтетическая ошибка", error_label.property("text"))
                model_combo = find(root.contentItem(), "model-select")
                self.assertIsNotNone(model_combo)
                self.assertEqual(
                    bool(model_combo.property("enabled")), provider["connected"]
                )
                self.assertEqual(warnings, [])

        self.workspace.state["settings"] = dict(provider="openai-codex", model="fixture")
        ai.changed.emit()
        QTest.qWait(50)
        self.assertFalse(error_label.property("visible"))
        self.assertEqual(warnings, [])

        base.close_qml_engine(engine, root)
        self.assertEqual(warnings, [])
