"""Python shapes for persisted state and the JSON boundary with Node/QML."""

from typing import Any, Literal, NotRequired, Protocol, TypedDict

# Untrusted/provider-specific JSON is validated at the IPC or SDK boundary.
type JsonObject = dict[str, Any]


class Camera(TypedDict):
    x: float
    y: float
    zoom: float


class Source(TypedDict):
    id: str
    url: str
    title: str
    retrievedAt: str
    contentHash: str
    excerpts: list[str]


class Citation(TypedDict):
    source: str
    quote: str


class Claim(TypedDict):
    id: str
    text: str
    target: Literal["explanation", "quiz", "plan"]
    verdict: Literal["confirmed", "refuted", "disputed", "insufficient"]
    explanation: str
    citations: list[Citation]


class FactCheckResult(TypedDict):
    checkedAt: str
    status: Literal["unchecked", "complete", "partial", "error"]
    sources: list[Source]
    claims: list[Claim]
    limitation: str


class FactCheckRecord(TypedDict):
    id: str
    space: str
    node: str
    revision: int
    contentHash: str
    provider: str
    model: str
    result: FactCheckResult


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
    revision: NotRequired[int]
    factChecks: NotRequired[list[FactCheckRecord]]
    reliability: NotRequired[str]
    graded: NotRequired[bool]
    diagramCode: NotRequired[str]      
    imageUrl: NotRequired[str]         
    imagePrompt: NotRequired[str]      
    questionnaire: NotRequired[list[dict]] 


class Course(TypedDict):
    id: str
    title: str
    goal: str
    demo: bool
    summary: NotRequired[str]
    type: NotRequired[str]
    lessonOrder: NotRequired[list[str]]
    adaptationReason: NotRequired[str]
    factCheck: NotRequired[FactCheckResult]
    factCheckStale: NotRequired[bool]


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
    skipped: NotRequired[bool]
    skippedBy: NotRequired[list[str]]
    adaptationReason: NotRequired[str]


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
    knowledgeScope: NotRequired[str]
    factCheck: NotRequired[FactCheckResult]
    factCheckStale: NotRequired[bool]


class Concept(TypedDict):
    id: str
    label: str
    domain: str
    aliases: list[str]
    x: float
    y: float


class LearningEvent(TypedDict):
    id: str
    sequence: int
    kind: str
    course: str
    space: str
    node: str
    revision: int
    scope: str
    payload: JsonObject
    state: Literal["pending", "processed", "invalid"]


class Observation(TypedDict):
    event: str
    concept: str
    outcome: Literal["unverified", "introduced", "demonstrated", "gap"]
    reason: str
    misconception: str


class KnowledgeRelation(TypedDict):
    source: str
    target: str
    kind: Literal["prerequisite", "part_of", "related"]
    event: str


class KnowledgeState(TypedDict):
    revision: int
    sequence: int
    concepts: list[Concept]
    events: list[LearningEvent]
    observations: list[Observation]
    relations: list[KnowledgeRelation]
    camera: Camera
    error: str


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
    webAccess: NotRequired[JsonObject]
    draftPlan: NotRequired[Plan]
    schemaVersion: NotRequired[int]
    knowledge: NotRequired[KnowledgeState]


class Model(TypedDict):
    id: str
    name: str
    label: NotRequired[str]
    pricing: NotRequired[Literal["free", "paid", "unknown"]]
    price: NotRequired[str]
    cost: NotRequired[dict[str, float | None]]
    capabilities: NotRequired[list[str]]
    supportedParameters: NotRequired[list[str]]
    structuredOutput: NotRequired[Literal["supported", "unsupported", "unknown"]]
    contextWindow: NotRequired[int | None]
    maxTokens: NotRequired[int | None]
    pricingConfirmation: NotRequired[str]
    reasoningMode: NotRequired[Literal["required", "supported", "unsupported", "unknown"]]


class Provider(TypedDict):
    id: str
    name: str
    connected: bool
    models: list[Model]
    credentialStored: NotRequired[bool]
    serviceStatus: NotRequired[str]
    serviceAvailable: NotRequired[bool | None]
    modelsAvailability: NotRequired[str]
    rejectedModelIds: NotRequired[list[str]]
    catalog: NotRequired[JsonObject]


class Bridge(Protocol):
    def send(self, message: JsonObject) -> None: ...

    def close(self) -> None: ...
