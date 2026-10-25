from typing import cast

import support as base
from PySide6.QtCore import QObject, QPoint, QPointF, Qt, QUrl
from PySide6.QtGui import QGuiApplication, QWheelEvent
from PySide6.QtQml import QQmlApplicationEngine
from PySide6.QtQuick import QQuickWindow
from PySide6.QtTest import QTest
from support import APP_ROOT, app, module


class WorkspaceTests(base.WorkspaceCase):
    def test_edit_prunes_only_descendants_and_preserves_sublesson(self):
        original = self.workspace.state["active"]
        self.workspace.sublesson("side-answer")
        sublesson = self.workspace.state["active"]
        self.workspace.activate(original)
        self.workspace.edit("side", "Новый вопрос")
        ids = {n["id"] for n in self.current_space()["nodes"]}
        self.assertIn("question", ids)
        self.assertNotIn("side-answer", ids)
        self.assertTrue(
            any(s["id"] == sublesson and s["sublesson"] for s in self.workspace.state["spaces"])
        )

    def test_quiz_cannot_be_answered_twice_and_persists(self):
        self.workspace.answer("question", 1)
        self.workspace.answer("question", 0)
        self.workspace.camera(-150, 220, 0.6)
        self.workspace.move("intro", 120, -70)
        self.workspace.flush()
        restored = module.Workspace(self.path)
        try:
            lesson = restored.active_space()
            assert lesson is not None
            self.assertEqual(next(n for n in lesson["nodes"] if n["id"] == "question")["answer"], 1)
            self.assertEqual(lesson["camera"], dict(x=-150, y=220, zoom=0.6))
            self.assertEqual(lesson["nodes"][0]["x"], 120)
        finally:
            restored.db.close()

    def test_draft_becomes_message_and_is_not_duplicated(self):
        self.workspace.draft("intro")
        self.workspace.draft("intro")
        drafts = [n for n in self.current_space()["nodes"] if n["kind"] == "draft"]
        self.assertEqual(len(drafts), 1)
        self.workspace.submit(drafts[0]["id"], "Мой вопрос")
        self.assertEqual(drafts[0]["kind"], "user")

    def test_font_choice_is_listed_persists_and_rejects_unknown(self):
        fonts = self.workspace.fonts()
        self.assertIn(module.DEFAULT_FONT, fonts)
        self.assertEqual(self.workspace.font, module.DEFAULT_FONT)
        target = next((f for f in fonts if f != module.DEFAULT_FONT), None)
        if target is None:
            self.skipTest("No installed font with Cyrillic support was found")
        self.workspace.chooseFont(target)
        self.assertEqual(self.workspace.font, target)
        self.assertEqual(app.font().family(), target)
        self.workspace.chooseFont("Шрифт, которого нет")
        self.assertEqual(self.workspace.font, target)
        self.workspace.flush()
        restored = module.Workspace(self.path)
        try:
            self.assertEqual(restored.font, target)
            self.assertIn(target, restored.fonts())
        finally:
            restored.db.close()

    def test_font_change_reaches_every_text_item(self):
        self.workspace.applyFont()
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty("workspace", self.workspace)
        engine.rootContext().setContextProperty("ai", self.workspace.ai)
        engine.rootContext().setContextProperty("storagePath", str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(str(e.toString()) for e in errors))
        engine.load(QUrl.fromLocalFile(str(APP_ROOT / "app/qml/Main.qml")))
        self.assertTrue(engine.rootObjects(), warnings)
        root = cast(QQuickWindow, engine.rootObjects()[0])
        QTest.qWait(300)
        target = next((f for f in self.workspace.fonts() if f != module.DEFAULT_FONT), None)
        if target is None:
            self.skipTest("No installed font with Cyrillic support was found")
        self.workspace.chooseFont(target)
        QTest.qWait(300)
        families = []
        for item in root.findChildren(QObject):
            if item.metaObject().indexOfProperty("font") < 0:
                continue
            families.append(item.property("font").family())
        self.assertGreater(len(families), 100, "QML tree did not render any fonted items")
        self.assertEqual(sorted(set(families)), [target], warnings)
        self.assertEqual(warnings, [])
        root.close()
        engine.deleteLater()
        app.processEvents()

    def test_canvas_zoom_pan_and_drag(self):
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty("workspace", self.workspace)
        engine.rootContext().setContextProperty("ai", self.workspace.ai)
        engine.rootContext().setContextProperty("storagePath", str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(str(e.toString()) for e in errors))
        engine.load(QUrl.fromLocalFile(str(APP_ROOT / "app/qml/Main.qml")))
        self.assertTrue(engine.rootObjects(), warnings)
        root = cast(QQuickWindow, engine.rootObjects()[0])
        QTest.qWait(300)
        self.assertTrue(root.flags() & Qt.WindowType.FramelessWindowHint)
        for name in ("window-minimize", "window-maximize", "window-close"):
            self.assertIsNotNone(root.findChild(QObject, name))
        before = root.property("zoom")
        event = QWheelEvent(
            QPointF(1000, 400),
            QPointF(1000, 400),
            QPoint(),
            QPoint(0, 120),
            Qt.MouseButton.NoButton,
            Qt.KeyboardModifier.NoModifier,
            Qt.ScrollPhase.NoScrollPhase,
            False,
        )
        QGuiApplication.sendEvent(root, event)
        QTest.qWait(60)
        self.assertGreater(root.property("zoom"), before)
        pan = root.property("panX")
        QTest.mousePress(
            root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, QPoint(1200, 500)
        )
        QTest.mouseMove(root, QPoint(1250, 550), 20)
        QTest.mouseRelease(
            root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, QPoint(1250, 550)
        )
        QTest.qWait(60)
        self.assertGreater(root.property("panX"), pan)

        def find_visual(item, name):
            if item.objectName() == name:
                return item
            for child in item.childItems():
                found = find_visual(child, name)
                if found is not None:
                    return found
            return None

        card = find_visual(root.contentItem(), "node-intro")
        self.assertIsNotNone(card)
        x0 = card.property("x")
        start = card.mapToScene(QPointF(150, 39)).toPoint()
        QTest.mousePress(root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start)
        QTest.mouseMove(root, start + QPoint(20, 20), 20)
        QTest.mouseMove(root, start + QPoint(70, 70), 20)
        QTest.mouseRelease(
            root, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start + QPoint(70, 70)
        )
        QTest.qWait(60)
        self.assertGreater(card.property("x"), x0)
        self.assertEqual(warnings, [])
        root.close()
        engine.deleteLater()
        app.processEvents()
