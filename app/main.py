"""Auraboros local-first learning workspace powered by Pi."""

import argparse
import ipaddress
import json
import math
import os
import sqlite3
import sys
import uuid
from pathlib import Path
from typing import cast
from urllib.parse import urlsplit

os.environ.setdefault("QT_QUICK_CONTROLS_STYLE", "Basic")

from ai import AIController
from contracts import Course, JsonObject, LearningEvent, Node, Space, State
from factcheck import quiz_graded
from knowledge import Knowledge, migrate
from PySide6.QtCore import Property, QObject, QStandardPaths, QTimer, QUrl, Signal, Slot
from PySide6.QtGui import QDesktopServices, QFont, QFontDatabase, QFontInfo, QGuiApplication
from PySide6.QtQml import QQmlApplicationEngine
from PySide6.QtQuick import QQuickWindow


def uid() -> str:
    return uuid.uuid4().hex


def initial_state() -> State:
    course: Course = {
        "id": uid(),
        "title": "Как учатся нейросети",
        "goal": "Понять обучение нейросетей с нуля",
        "demo": True,
    }
    space_id = uid()
    nodes: list[Node] = [
        {
            "id": "intro",
            "parent": "",
            "kind": "ai",
            "title": "Начнём с одной идеи",
            "text": "Нейросеть учится на примерах.\n\nПредставь, что ты учишься попадать мячом в корзину. После каждого броска ты замечаешь ошибку и немного меняешь движение.\n\nС моделью происходит похожее: предсказание → ошибка → небольшая корректировка.",
            "x": 0,
            "y": 0,
        },
        {
            "id": "question",
            "parent": "intro",
            "kind": "quiz",
            "title": "Проверим интуицию",
            "text": "Что помогает модели понять, насколько хорошим было её предсказание?",
            "options": ["Количество нейронов", "Функция потерь", "Скорость вычислений"],
            "correct": 1,
            "answer": -1,
            "explanation": "Функция потерь измеряет ошибку предсказания. По ней мы понимаем, насколько ответ модели отличается от ожидаемого.",
            "x": 0,
            "y": 455,
        },
        {
            "id": "side",
            "parent": "intro",
            "kind": "user",
            "title": "Мой вопрос",
            "text": "А как модель понимает, что именно нужно поменять?",
            "x": 440,
            "y": 70,
        },
        {
            "id": "side-answer",
            "parent": "side",
            "kind": "ai",
            "title": "Хороший следующий шаг",
            "text": "Для этого используют градиент — он показывает, как изменение параметров влияет на ошибку.\n\nЭту тему можно вынести в отдельный суб-урок и спокойно разобрать на примере.",
            "x": 440,
            "y": 360,
        },
    ]
    return {
        "courses": [course],
        "spaces": [
            {
                "id": space_id,
                "course": course["id"],
                "title": "01 · Обучение на примерах",
                "sublesson": False,
                "completed": False,
                "nodes": nodes,
                "camera": {"x": 220, "y": 75, "zoom": 0.76},
            }
        ],
        "active": space_id,
        "collapsed": False,
    }


DEFAULT_FONT = "JetBrainsMono Nerd Font"
_font_cache: list[str] | None = None


def available_fonts() -> list[str]:
    """Bundled font first, then installed families that can render Russian text."""
    global _font_cache
    if _font_cache is None:
        cyrillic = QFontDatabase.WritingSystem.Cyrillic
        usable: list[str] = []
        for family in QFontDatabase.families():
            if family.startswith(".") or QFontDatabase.isPrivateFamily(family):
                continue
            if cyrillic in QFontDatabase.writingSystems(family):
                usable.append(family)
        rest = sorted((f for f in usable if f != DEFAULT_FONT), key=str.lower)
        _font_cache = [DEFAULT_FONT, *rest]
    return list(_font_cache)


class Workspace(QObject):
    changed = Signal()
    notice = Signal(str)

    def __init__(self, db_path: str | Path) -> None:
        super().__init__()
        self.db = sqlite3.connect(db_path)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, data TEXT NOT NULL)"
        )
        row = self.db.execute("SELECT data FROM workspace WHERE id=1").fetchone()
        self.state: State = json.loads(row[0]) if row else initial_state()
        migrate(self.state)
        self.learning = Knowledge(self.state)
        self.state.setdefault("onboarded", False)
        self.state.setdefault("appearance", {}).setdefault("font", DEFAULT_FONT)
        for space in self.state["spaces"]:
            space.setdefault("open", True)
            for node in space["nodes"]:
                if node.get("status") == "streaming":
                    node.update(
                        status="interrupted",
                        title="Ответ прерван",
                        error="Приложение было закрыто во время ответа. Можно повторить запрос.",
                    )
        self.timer = QTimer(self)
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self.flush)
        self.ai = AIController(self, Path(db_path).parent)

    def view_data(self) -> State:
        return self.state

    # PySide accepts Qt type names at runtime; its constructor stub accepts only types.
    data = Property("QVariantMap", view_data, notify=changed)  # pyrefly: ignore[bad-argument-type]

    def view_font(self) -> str:
        return self.state["appearance"]["font"]

    font = Property(str, view_font, notify=changed)

    def knowledge_data(self) -> JsonObject:
        return self.learning.view()

    knowledge = Property("QVariantMap", knowledge_data, notify=changed)  # pyrefly: ignore[bad-argument-type]

    def record_learning(
        self,
        kind: str,
        space: Space | None = None,
        node_id: str = "",
        payload: JsonObject | None = None,
        **extra: str,
    ) -> LearningEvent:
        event = self.learning.record(kind, space, node_id, payload, **extra)
        self.save()
        self.flush()
        return event

    @Slot(float, float, float)
    def knowledgeCamera(self, x: float, y: float, zoom: float) -> None:
        if all(math.isfinite(v) for v in (x, y, zoom)) and 0.25 <= zoom <= 1.8:
            self.learning.data["camera"] = dict(x=x, y=y, zoom=zoom)
            self.save(False)

    @Slot(str, result="QVariantMap")
    def searchGraph(self, query: str) -> JsonObject:
        return self.learning.search_graph(query)

    @Slot(str)
    def openKnowledgeEvidence(self, event_id: str) -> None:
        event = next(
            (
                e
                for e in self.learning.data["events"]
                if e["id"] == event_id and e["state"] != "invalid"
            ),
            None,
        )
        if not event:
            return
        space_id = event["space"]
        if not space_id and event["course"]:
            course = next((c for c in self.state["courses"] if c["id"] == event["course"]), None)
            space_id = next(iter(course.get("lessonOrder", [])), "") if course else ""
        if any(s["id"] == space_id for s in self.state["spaces"]):
            self.activate(space_id)
            self.ai.navigate.emit("space")
            if event["node"]:
                self.ai.focusNode.emit(event["node"])

    def active_space(self) -> Space | None:
        return next((s for s in self.state["spaces"] if s["id"] == self.state["active"]), None)

    @Slot(str)
    def openSource(self, url: str) -> None:
        checks = [
            c["result"]
            for s in self.state["spaces"]
            for n in s["nodes"]
            if n["kind"] != "quiz" or n.get("answer", -1) != -1
            for c in n.get("factChecks", [])
        ]
        checks.extend(c["factCheck"] for c in self.state["courses"] if "factCheck" in c)
        plan = self.state.get("draftPlan")
        if plan and "factCheck" in plan:
            checks.append(plan["factCheck"])
        if not any(source["url"] == url for check in checks for source in check["sources"]):
            return
        try:
            parsed = urlsplit(url)
            hostname = parsed.hostname or ""
            if (
                parsed.scheme not in ("http", "https")
                or not hostname
                or parsed.username
                or parsed.password
                or hostname == "localhost"
                or hostname.endswith((".local", ".localhost"))
            ):
                return
            try:
                if not ipaddress.ip_address(hostname).is_global:
                    return
            except ValueError:
                if "." not in hostname:
                    return
            QDesktopServices.openUrl(QUrl(url))
        except ValueError:
            return

    def save(self, notify: bool = True) -> None:
        self.timer.start(200)
        if notify:
            self.changed.emit()

    @Slot()
    def flush(self) -> None:
        self.db.execute(
            "INSERT OR REPLACE INTO workspace VALUES (1, ?)",
            (json.dumps(self.state, ensure_ascii=False),),
        )
        self.db.commit()

    @Slot(result="QVariantList")
    def fonts(self) -> list[str]:
        return available_fonts()

    @Slot(str)
    def chooseFont(self, family: str) -> None:
        if family not in available_fonts():
            self.notice.emit("Такой шрифт недоступен.")
            return
        if self.state["appearance"]["font"] == family:
            return
        self.state["appearance"]["font"] = family
        self.applyFont()
        self.save()

    def applyFont(self) -> None:
        application = QGuiApplication.instance()
        if isinstance(application, QGuiApplication):
            application.setFont(QFont(self.state["appearance"]["font"], 10))

    @Slot(str)
    def activate(self, space_id: str) -> None:
        if any(s["id"] == space_id for s in self.state["spaces"]):
            next(s for s in self.state["spaces"] if s["id"] == space_id)["open"] = True
            self.state["active"] = space_id
            self.save()

    @Slot(str)
    def closeSpace(self, space_id: str) -> None:
        for space in self.state["spaces"]:
            if space["id"] == space_id:
                space["open"] = False
        if self.state["active"] == space_id:
            self.state["active"] = next(
                (s["id"] for s in self.state["spaces"] if s.get("open", True)), ""
            )
        self.save()

    @Slot(bool)
    def collapse(self, value: bool) -> None:
        self.state["collapsed"] = value
        self.save()

    @Slot(float, float, float)
    def camera(self, x: float, y: float, zoom: float) -> None:
        space = self.active_space()
        if space:
            space["camera"] = dict(x=x, y=y, zoom=zoom)
            self.save(False)

    @Slot(str, float, float)
    def move(self, node_id: str, x: float, y: float) -> None:
        space = self.active_space()
        if space:
            for node in space["nodes"]:
                if node["id"] == node_id:
                    node.update(x=x, y=y)
                    self.save(False)
                    return

    @Slot(str)
    def draft(self, parent_id: str) -> None:
        space = self.active_space()
        if not space:
            return
        parent = next((n for n in space["nodes"] if n["id"] == parent_id), None)
        existing = next(
            (n for n in space["nodes"] if n["kind"] == "draft" and n["parent"] == parent_id), None
        )
        if existing:
            self.notice.emit("Черновик вопроса уже открыт рядом с этим блоком")
            return
        x = parent["x"] + 440 if parent else 0
        y = parent["y"] + 40 if parent else 0
        while any(abs(n["x"] - x) < 410 and abs(n["y"] - y) < 450 for n in space["nodes"]):
            x += 440
        space["nodes"].append(
            dict(id=uid(), parent=parent_id, kind="draft", title="Твой вопрос", text="", x=x, y=y)
        )
        self.save()
        self.ai.focusNode.emit(space["nodes"][-1]["id"])

    @Slot(str, str)
    def updateDraft(self, node_id: str, text: str) -> None:
        space = self.active_space()
        for node in space["nodes"] if space else []:
            if node["id"] == node_id and node["kind"] == "draft" and node["text"] != text:
                node["text"] = text[:20000]
                self.save(False)

    @Slot(str, str)
    def submit(self, node_id: str, text: str) -> None:
        if self.ai.view_data()["busy"]:
            self.notice.emit("Сначала дождись ответа или останови его.")
            return
        text = text.strip()
        if not text:
            return
        space = self.active_space()
        node = next((n for n in space["nodes"] if n["id"] == node_id), None) if space else None
        if space is not None and node:
            if node["kind"] != "draft":
                return
            node.update(kind="user", title="Мой вопрос", text=text[:20000])
            self.record_learning("message", space, node_id, dict(text=node["text"]))
            self.ai.reply(space, node_id)

    @Slot(str)
    def discard(self, node_id: str) -> None:
        space = self.active_space()
        if space:
            space["nodes"] = [
                n for n in space["nodes"] if not (n["id"] == node_id and n["kind"] == "draft")
            ]
            self.save()

    @Slot(str, str)
    def edit(self, node_id: str, text: str) -> None:
        if self.ai.view_data()["busy"]:
            self.notice.emit("Сначала дождись ответа или останови его.")
            return
        space = self.active_space()
        if not space or not text.strip():
            return
        node = next((n for n in space["nodes"] if n["id"] == node_id and n["kind"] == "user"), None)
        if not node:
            return
        removed = {node_id}
        while True:
            descendants = {n["id"] for n in space["nodes"] if n["parent"] in removed}
            if descendants <= removed:
                break
            removed |= descendants
        space["nodes"] = [n for n in space["nodes"] if n["id"] not in removed or n["id"] == node_id]
        self.learning.invalidate(space["id"], removed)
        node["text"] = text.strip()[:20000]
        node["revision"] = node.get("revision", 1) + 1
        self.record_learning("message", space, node_id, dict(text=node["text"]))
        self.notice.emit("Продолжение этой ветки удалено. Суб-уроки сохранены.")
        if self.ai.view_data()["connected"]:
            self.ai.reply(space, node_id)

    @Slot(str, int)
    def answer(self, node_id: str, answer: int) -> None:
        space = self.active_space()
        for node in space["nodes"] if space else []:
            if (
                node["id"] == node_id
                and node["kind"] == "quiz"
                and node["answer"] == -1
                and (answer == -2 or 0 <= answer < len(node["options"]))
            ):
                node["answer"] = answer
                ungraded = not quiz_graded(space["nodes"], node) if space else False
                self.record_learning(
                    "quiz",
                    space,
                    node_id,
                    dict(
                        question=node["text"],
                        answer="Не знаю" if answer == -2 else node["options"][answer],
                        outcome="ungraded"
                        if ungraded
                        else "unknown"
                        if answer == -2
                        else "correct"
                        if answer == node["correct"]
                        else "incorrect",
                        explanation=node["explanation"],
                    ),
                )
                if space is not None and self.ai.view_data()["connected"]:
                    self.ai.reply(
                        space,
                        node_id,
                        "Разбери мой ответ на тест, затем продолжи урок с учётом результата.",
                    )
                return

    @Slot(str)
    def sublesson(self, node_id: str) -> None:
        parent = self.active_space()
        node = next((n for n in parent["nodes"] if n["id"] == node_id), None) if parent else None
        if parent is None or not node:
            return
        space_id = uid()
        title = "Разбираем: " + node["title"][:70]
        self.state["spaces"].append(
            dict(
                id=space_id,
                course=parent["course"],
                title=title,
                goal="Подробно разобраться в теме исходного блока: " + node["text"][:4000],
                sublesson=True,
                sourceSpace=parent["id"],
                sourceNode=node_id,
                completed=False,
                open=True,
                nodes=[
                    dict(
                        id=uid(),
                        parent="",
                        kind="context",
                        title="Отправная точка",
                        text=node["text"],
                        x=0,
                        y=0,
                    )
                ],
                camera=dict(x=200, y=100, zoom=1),
            )
        )
        self.state["active"] = space_id
        sublesson = self.active_space()
        assert sublesson is not None
        self.record_learning(
            "sublesson", sublesson, sublesson["nodes"][0]["id"], dict(text=node["text"])
        )
        self.notice.emit(
            "Суб-урок сохранён в курсе. Нажми «Начать объяснение», когда будешь готов."
        )

    @Slot(str, str)
    def create_course(self, title: str, goal: str) -> None:
        if not title.strip():
            return
        course: Course = dict(
            id=uid(), title=title.strip()[:120], goal=goal.strip()[:2000], demo=False
        )
        space_id = uid()
        self.state["courses"].append(course)
        self.state["spaces"].append(
            dict(
                id=space_id,
                course=course["id"],
                title="01 · Первый урок",
                sublesson=False,
                completed=False,
                nodes=[
                    dict(
                        id=uid(),
                        parent="",
                        kind="context",
                        title="Цель курса",
                        text=course["goal"] or course["title"],
                        x=0,
                        y=0,
                    )
                ],
                camera=dict(x=200, y=100, zoom=1),
            )
        )
        self.state["active"] = space_id
        course["lessonOrder"] = [space_id]
        self.record_learning(
            "course_created",
            payload=dict(title=course["title"], goal=course["goal"]),
            course=course["id"],
        )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--data-dir")
    parser.add_argument("--screenshot")
    parser.add_argument("--check-backend", action="store_true")
    args = parser.parse_args()
    if args.smoke:
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
        os.environ.setdefault("QT_QUICK_BACKEND", "software")
    app = QGuiApplication(sys.argv)
    app.setApplicationName("Auraboros Preview")
    app.setOrganizationName("Auraboros")
    font_path = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    for name in ("segoeui.ttf", "seguisb.ttf", "seguisym.ttf"):
        if (font_path / name).exists():
            QFontDatabase.addApplicationFont(str(font_path / name))
    for font_file in sorted(Path(__file__).with_name("fonts").glob("*.ttf")):
        if QFontDatabase.addApplicationFont(str(font_file)) == -1:
            raise RuntimeError(f"Unable to load bundled font: {font_file.name}")
    data_dir = Path(
        args.data_dir
        or QStandardPaths.writableLocation(QStandardPaths.StandardLocation.AppLocalDataLocation)
    )
    data_dir.mkdir(parents=True, exist_ok=True)
    workspace = Workspace(data_dir / "workspace.sqlite3")
    workspace.applyFont()
    engine = QQmlApplicationEngine()
    engine.rootContext().setContextProperty("workspace", workspace)
    engine.rootContext().setContextProperty("ai", workspace.ai)
    engine.rootContext().setContextProperty("storagePath", str(data_dir))
    engine.load(QUrl.fromLocalFile(str(Path(__file__).with_name("qml") / "Main.qml")))
    if not engine.rootObjects():
        return 1
    app.aboutToQuit.connect(workspace.ai.close)
    app.aboutToQuit.connect(workspace.flush)
    if not args.smoke and any(workspace.state.get("connections", {}).values()):
        QTimer.singleShot(0, workspace.ai.refresh)
    if args.smoke:

        def capture() -> None:
            root = cast(QQuickWindow, engine.rootObjects()[0])
            output = Path(args.screenshot or "preview.png").resolve()
            output.parent.mkdir(parents=True, exist_ok=True)
            ok = root.grabWindow().save(str(output))
            print(
                json.dumps(
                    dict(screenshot=str(output), saved=ok, font=QFontInfo(app.font()).family()),
                    ensure_ascii=False,
                ),
                flush=True,
            )
            app.exit(0 if ok else 2)

        if args.check_backend:
            workspace.ai.refresh()
            check_timer = QTimer(app)
            elapsed = [0]

            def check() -> None:
                elapsed[0] += 100
                if workspace.ai.operation is None:
                    check_timer.stop()
                    if not workspace.ai.providers[0]["models"]:
                        app.exit(3)
                    else:
                        capture()
                elif elapsed[0] > 40000:
                    check_timer.stop()
                    app.exit(4)

            check_timer.timeout.connect(check)
            check_timer.start(100)
        else:
            QTimer.singleShot(2000, capture)
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
