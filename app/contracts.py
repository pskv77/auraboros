"""Python shapes for persisted state and the JSON boundary with Node/QML."""

from typing import Any, NotRequired, Protocol, TypedDict

# Untrusted/provider-specific JSON is validated at the IPC or SDK boundary.
type JsonObject = dict[str, Any]


class Camera(TypedDict):
    x: float
    y: float
    zoom: float


class Node(TypedDict):
    id: str
    parent: str
    kind: str
    title: str
    text: str
    x: float
    y: float
    status: NotRequired[str]
    error: NotRequired[str]
    options: NotRequired[list[str]]
    correct: NotRequired[int]
    answer: NotRequired[int]
    explanation: NotRequired[str]


class Course(TypedDict):
    id: str
    title: str
    goal: str
    demo: bool
    summary: NotRequired[str]
    type: NotRequired[str]


class Space(TypedDict):
    id: str
    course: str
    title: str
    sublesson: bool
    completed: bool
    nodes: list[Node]
    camera: Camera
    open: NotRequired[bool]
    goal: NotRequired[str]
    sourceSpace: NotRequired[str]
    sourceNode: NotRequired[str]


class Settings(TypedDict, total=False):
    provider: str
    model: str


class Appearance(TypedDict, total=False):
    font: str


class Lesson(TypedDict):
    title: str
    goal: str


class Plan(TypedDict):
    title: str
    summary: str
    goal: str
    type: str
    lessons: list[Lesson]


class State(TypedDict):
    courses: list[Course]
    spaces: list[Space]
    active: str
    collapsed: bool
    onboarded: NotRequired[bool]
    settings: NotRequired[Settings]
    appearance: NotRequired[Appearance]
    verified: NotRequired[list[str]]
    connections: NotRequired[dict[str, bool]]
    draftPlan: NotRequired[Plan]


class Model(TypedDict):
    id: str
    name: str


class Provider(TypedDict):
    id: str
    name: str
    connected: bool
    models: list[Model]


class Bridge(Protocol):
    def send(self, message: JsonObject) -> None: ...

    def close(self) -> None: ...
