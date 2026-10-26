"""Shared workspace lifecycle without inheriting unrelated test methods."""

import tempfile
import unittest
from pathlib import Path
from typing import cast

import main as module
from contracts import Space
from PySide6.QtGui import QFontDatabase, QGuiApplication

APP_ROOT = Path(__file__).resolve().parents[1]
app = cast(QGuiApplication, QGuiApplication.instance() or QGuiApplication([]))
for font_file in sorted((APP_ROOT / "app/fonts").glob("*.ttf")):
    QFontDatabase.addApplicationFont(str(font_file))


class WorkspaceCase(unittest.TestCase):
    def setUp(self) -> None:
        temp_root = APP_ROOT / "smoke-output" / "tests"
        temp_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=temp_root)
        self.path = Path(self.temp.name) / "test.sqlite3"
        self.workspace = module.Workspace(self.path)
        self.workspace.state["onboarded"] = True

    def tearDown(self) -> None:
        self.workspace.ai.close()
        self.workspace.timer.stop()
        self.workspace.db.close()
        assert Path(self.temp.name).resolve().is_relative_to(APP_ROOT.resolve())
        self.temp.cleanup()

    def current_space(self) -> Space:
        space = self.workspace.active_space()
        assert space is not None
        return space
