import importlib.util
import os
import tempfile
import unittest
import sys
from pathlib import Path

os.environ['QT_QPA_PLATFORM'] = 'offscreen'
os.environ['QT_QUICK_BACKEND'] = 'software'
from PySide6.QtCore import QPoint, QPointF, QUrl, Qt, QObject
from PySide6.QtGui import QGuiApplication, QWheelEvent
from PySide6.QtQml import QQmlApplicationEngine
from PySide6.QtQuick import QQuickWindow
from PySide6.QtTest import QTest

APP_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(APP_ROOT/'app'))
spec = importlib.util.spec_from_file_location('auraboros', APP_ROOT / 'app/main.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
app = QGuiApplication.instance() or QGuiApplication([])


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        temp_root = APP_ROOT / 'smoke-output' / 'tests'
        temp_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=temp_root)
        self.path = Path(self.temp.name) / 'test.sqlite3'
        self.workspace = module.Workspace(self.path)
        self.workspace.state['onboarded'] = True

    def tearDown(self):
        self.workspace.timer.stop()
        self.workspace.db.close()
        assert Path(self.temp.name).resolve().is_relative_to(APP_ROOT.resolve())
        self.temp.cleanup()

    def test_edit_prunes_only_descendants_and_preserves_sublesson(self):
        original = self.workspace.state['active']
        self.workspace.sublesson('side-answer')
        sublesson = self.workspace.state['active']
        self.workspace.activate(original)
        self.workspace.edit('side', 'Новый вопрос')
        ids = {n['id'] for n in self.workspace.active_space()['nodes']}
        self.assertIn('question', ids)
        self.assertNotIn('side-answer', ids)
        self.assertTrue(any(s['id'] == sublesson and s['sublesson'] for s in self.workspace.state['spaces']))

    def test_quiz_cannot_be_answered_twice_and_persists(self):
        self.workspace.answer('question', 1)
        self.workspace.answer('question', 0)
        self.workspace.camera(-150, 220, .6)
        self.workspace.move('intro', 120, -70)
        self.workspace.flush()
        restored = module.Workspace(self.path)
        try:
            lesson = restored.active_space()
            self.assertEqual(next(n for n in lesson['nodes'] if n['id']=='question')['answer'], 1)
            self.assertEqual(lesson['camera'], dict(x=-150, y=220, zoom=.6))
            self.assertEqual(lesson['nodes'][0]['x'], 120)
        finally:
            restored.db.close()

    def test_draft_becomes_message_and_is_not_duplicated(self):
        self.workspace.draft('intro')
        self.workspace.draft('intro')
        drafts = [n for n in self.workspace.active_space()['nodes'] if n['kind']=='draft']
        self.assertEqual(len(drafts), 1)
        self.workspace.submit(drafts[0]['id'], 'Мой вопрос')
        self.assertEqual(drafts[0]['kind'], 'user')

    def test_canvas_zoom_pan_and_drag(self):
        engine = QQmlApplicationEngine()
        engine.rootContext().setContextProperty('workspace', self.workspace)
        engine.rootContext().setContextProperty('ai', self.workspace.ai)
        engine.rootContext().setContextProperty('storagePath', str(self.path.parent))
        warnings = []
        engine.warnings.connect(lambda errors: warnings.extend(str(e.toString()) for e in errors))
        engine.load(QUrl.fromLocalFile(str(APP_ROOT/'app/qml/Main.qml')))
        self.assertTrue(engine.rootObjects(), warnings)
        root = engine.rootObjects()[0]
        QTest.qWait(300)
        self.assertTrue(root.flags() & Qt.FramelessWindowHint)
        for name in ('window-minimize','window-maximize','window-close'):
            self.assertIsNotNone(root.findChild(QObject,name))
        before = root.property('zoom')
        event = QWheelEvent(QPointF(1000,400),QPointF(1000,400),QPoint(),QPoint(0,120),Qt.NoButton,Qt.NoModifier,Qt.NoScrollPhase,False)
        QGuiApplication.sendEvent(root,event)
        QTest.qWait(60)
        self.assertGreater(root.property('zoom'), before)
        pan = root.property('panX')
        QTest.mousePress(root,Qt.LeftButton,Qt.NoModifier,QPoint(1200,500))
        QTest.mouseMove(root,QPoint(1250,550),20)
        QTest.mouseRelease(root,Qt.LeftButton,Qt.NoModifier,QPoint(1250,550))
        QTest.qWait(60)
        self.assertGreater(root.property('panX'),pan)
        def find_visual(item, name):
            if item.objectName() == name:
                return item
            for child in item.childItems():
                found = find_visual(child, name)
                if found is not None:
                    return found
            return None
        card=find_visual(root.contentItem(),'node-intro')
        self.assertIsNotNone(card)
        x0=card.property('x')
        start=card.mapToScene(QPointF(150,39)).toPoint()
        QTest.mousePress(root,Qt.LeftButton,Qt.NoModifier,start)
        QTest.mouseMove(root,start+QPoint(20,20),20)
        QTest.mouseMove(root,start+QPoint(70,70),20)
        QTest.mouseRelease(root,Qt.LeftButton,Qt.NoModifier,start+QPoint(70,70))
        QTest.qWait(60)
        self.assertGreater(card.property('x'),x0)
        self.assertEqual(warnings,[])
        root.close()
        engine.deleteLater()
        app.processEvents()


if __name__ == '__main__':
    unittest.main()
