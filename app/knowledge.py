"""Evidence-based learning graph, request snapshots, and bounded course adaptation."""

import copy
import json
import re
import uuid
from typing import cast

from contracts import (
    Concept,
    JsonObject,
    KnowledgeRelation,
    KnowledgeState,
    LearningEvent,
    Observation,
    Space,
    State,
)
from factcheck import quiz_graded, reliability

GRAPH_ERROR = "Граф знаний не обновлён. Действия сохранены для следующего запроса в этой ветке."
COURSE_ERROR = "Изменения программы не прошли проверку. Текущий маршрут сохранён."


def normalize(value: str) -> str:
    return " ".join(value.casefold().split())


def migrate(state: State) -> None:
    """Extend the existing JSON without deriving evidence from historical content."""
    if state.get("schemaVersion", 0) > 2:
        raise ValueError("Эти данные созданы более новой версией Auraboros.")
    state.setdefault(
        "knowledge",
        dict(
            revision=0,
            sequence=0,
            concepts=[],
            events=[],
            observations=[],
            relations=[],
            camera=dict(x=60, y=60, zoom=1),
            error="",
        ),
    )
    for course in state["courses"]:
        course.setdefault(
            "lessonOrder",
            [
                s["id"]
                for s in state["spaces"]
                if s["course"] == course["id"] and not s["sublesson"]
            ],
        )
    for space in state["spaces"]:
        space.setdefault("skipped", False)
        for node in space["nodes"]:
            node.setdefault("revision", 1)
            node.setdefault("reliability", reliability(node))
        for node in space["nodes"]:
            if node["kind"] == "quiz":
                node["graded"] = quiz_graded(space["nodes"], node)
    state["schemaVersion"] = 2


def ordered_lessons(state: State, course_id: str) -> list[Space]:
    course = next(c for c in state["courses"] if c["id"] == course_id)
    spaces = {s["id"]: s for s in state["spaces"] if not s["sublesson"]}
    return [spaces[sid] for sid in course.get("lessonOrder", []) if sid in spaces]


def started(space: Space) -> bool:
    return space["completed"] or any(n["kind"] != "context" for n in space["nodes"])


def future_boundary(lessons: list[Space]) -> int:
    """Keep the route through the last started lesson intact, even after manual jumps."""
    return max((index + 1 for index, space in enumerate(lessons) if started(space)), default=0)


def bounded_text(value: object, limit: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(GRAPH_ERROR)
    return value.strip()


def array(value: object, limit: int) -> list:
    if not isinstance(value, list) or len(value) > limit:
        raise ValueError(GRAPH_ERROR)
    return value


class Knowledge:
    def __init__(self, state: State) -> None:
        self.state = state

    @property
    def data(self) -> KnowledgeState:
        return self.state["knowledge"]

    def record(
        self,
        kind: str,
        space: Space | None = None,
        node_id: str = "",
        payload: JsonObject | None = None,
        *,
        course: str = "",
        scope: str = "",
        event_id: str = "",
    ) -> LearningEvent:
        node = next((n for n in space["nodes"] if n["id"] == node_id), None) if space else None
        revision = node.get("revision", 1) if node else 0
        payload = payload or {}
        for event in self.data["events"]:
            if event_id and event["id"] == event_id:
                return event
            if (
                not event_id
                and event["state"] == "pending"
                and event["kind"] == kind
                and event["space"] == (space["id"] if space else "")
                and event["node"] == node_id
                and event["revision"] == revision
                and event["scope"] == scope
                and event["course"] == (space["course"] if space else course)
                and event["payload"] == payload
            ):
                return event
        self.data["sequence"] += 1
        event: LearningEvent = dict(
            id=event_id or uuid.uuid4().hex,
            sequence=self.data["sequence"],
            kind=kind,
            course=space["course"] if space else course,
            space=space["id"] if space else "",
            node=node_id,
            revision=revision,
            scope=scope,
            payload=copy.deepcopy(payload),
            state="pending",
        )
        self.data["events"].append(event)
        return event

    def invalidate(self, space_id: str, nodes: set[str]) -> None:
        for event in self.data["events"]:
            if event["space"] == space_id and event["node"] in nodes:
                event["state"] = "invalid"
        self.data["revision"] += 1
        self.data["error"] = ""
        valid = {e["id"] for e in self.data["events"] if e["state"] != "invalid"}
        for space in self.state["spaces"]:
            if (
                space.get("skippedBy")
                and not set(space["skippedBy"]) <= valid
                and not started(space)
            ):
                space.update(
                    skipped=False, skippedBy=[], adaptationReason="Основание пропуска отозвано."
                )

    def view(self) -> JsonObject:
        events = {e["id"]: e for e in self.data["events"] if e["state"] != "invalid"}
        observations = [o for o in self.data["observations"] if o["event"] in events]
        relations = [r for r in self.data["relations"] if r["event"] in events]
        active = {o["concept"] for o in observations}
        active.update(r[k] for r in relations for k in ("source", "target"))
        concepts: list[JsonObject] = []
        for concept in self.data["concepts"]:
            if concept["id"] not in active:
                continue
            evidence = sorted(
                [o for o in observations if o["concept"] == concept["id"]],
                key=lambda o: events[o["event"]]["sequence"],
            )
            diagnostic = [o for o in evidence if o["outcome"] in ("demonstrated", "gap")]
            latest = diagnostic[-1] if diagnostic else None
            status = (
                latest["outcome"]
                if latest
                else (
                    "learning"
                    if any(o["outcome"] == "introduced" for o in evidence)
                    else "unverified"
                )
            )
            sources = [dict(o, source=events[o["event"]]) for o in reversed(evidence)]
            concepts.append(
                dict(
                    concept,
                    status=status,
                    reason=latest["reason"]
                    if latest
                    else (evidence[-1]["reason"] if evidence else ""),
                    misconception=latest["misconception"] if latest and status == "gap" else "",
                    evidenceEvents=[latest["event"]]
                    if latest
                    and self.evidence_reliability(events[latest["event"]])
                    not in ("refuted", "disputed", "insufficient")
                    else [],
                    reliability=self.evidence_reliability(events[(latest or evidence[-1])["event"]])
                    if evidence
                    else "unchecked",
                    courses=sorted({events[o["event"]]["course"] for o in evidence} - {""}),
                    evidence=sources,
                )
            )
        unique = {(r["source"], r["target"], r["kind"]): r for r in relations}
        return dict(
            concepts=concepts,
            relations=list(unique.values()),
            pending=sum(e["state"] == "pending" for e in events.values()),
            error=self.data["error"],
            camera=self.data["camera"],
        )

    def search_graph(self, query: str) -> JsonObject:
        """Smart graph-based search for LLMs. Searches by name, synonyms, and domain."""
        view = self.view()
        concepts = view.get("concepts", [])
        relations = view.get("relations", [])
        
        query = query.casefold().strip()
        if not query:
            return dict(concepts=[], relations=[], error="Пустой запрос.")

        tokens = set(re.findall(r"\w{3,}", query))
        
        matched_concepts = []
        
        for c in concepts:
            search_text = " ".join([c["label"], c["domain"], *c.get("aliases", [])]).casefold()
            words = set(re.findall(r"\w{3,}", search_text))
            
            if tokens & words or query in search_text:
                matched_concepts.append({
                    "id": c["id"],
                    "label": c["label"],
                    "domain": c["domain"],
                    "status": c.get("status", "unverified"),
                    "reason": c.get("reason", ""),
                })
                
        if not matched_concepts:
            return dict(concepts=[], relations=[], error="В графе знаний ничего не найдено по этому запросу.")

        matched_concepts = matched_concepts[:10]
        matched_ids = {c["id"] for c in matched_concepts}

        matched_relations = [
            r for r in relations
            if r["source"] in matched_ids or r["target"] in matched_ids
        ][:20]

        return dict(
            concepts=matched_concepts,
            relations=matched_relations,
        )

    def evidence_reliability(self, event: LearningEvent) -> str:
        space = next((s for s in self.state["spaces"] if s["id"] == event["space"]), None)
        if not space:
            return "unchecked"
        nodes = {n["id"]: n for n in space["nodes"]}
        current = event["node"]
        seen: set[str] = set()
        result = "unchecked"
        while current in nodes and current not in seen:
            seen.add(current)
            status = reliability(nodes[current])
            if status in ("refuted", "disputed", "insufficient"):
                return status
            if status == "confirmed":
                result = status
            current = nodes[current]["parent"]
        return result

    def reconcile_reliability(self) -> None:
        events = {e["id"]: e for e in self.data["events"] if e["state"] != "invalid"}
        for space in self.state["spaces"]:
            for node in space["nodes"]:
                if node["kind"] == "quiz":
                    node["graded"] = quiz_graded(space["nodes"], node)
            if (
                space.get("skipped")
                and not started(space)
                and any(
                    e in events
                    and self.evidence_reliability(events[e])
                    in ("refuted", "disputed", "insufficient")
                    for e in space.get("skippedBy", [])
                )
            ):
                space.update(
                    skipped=False,
                    skippedBy=[],
                    adaptationReason="Достоверность основания пропуска оспорена.",
                )

    def request(
        self,
        text: str,
        *,
        space: Space | None = None,
        ancestors: set[str] | None = None,
        scope: str = "",
    ) -> JsonObject:
        eligible = []
        for event in self.data["events"]:
            if event["state"] != "pending":
                continue
            if space:
                belongs = (
                    event["space"] == space["id"]
                    and (not event["node"] or event["node"] in (ancestors or set()))
                ) or (not event["space"] and event["course"] == space["course"])
            else:
                belongs = bool(scope) and event["scope"] == scope
            if belongs:
                eligible.append(event)
        # Drain bounded batches while retaining the most recent learner action in full.
        batch: list[JsonObject] = []
        size = 0
        for event in reversed(eligible):
            wire_event = copy.deepcopy(event)
            if event["kind"] in ("explanation", "complete"):
                wire_event["payload"]["text"] = str(event["payload"].get("text", ""))[:6000]
            length = len(json.dumps(wire_event, ensure_ascii=False))
            if size + length > 64000 or len(batch) == 40:
                continue
            batch.append(cast(JsonObject, wire_event))
            size += length
        batch.reverse()
        view = self.view()
        tokens = set(re.findall(r"\w{3,}", text.casefold()))

        def rank(concept: JsonObject) -> tuple[int, str]:
            words = set(
                re.findall(
                    r"\w{3,}",
                    " ".join([concept["label"], concept["domain"], *concept["aliases"]]).casefold(),
                )
            )
            return (-len(tokens & words), concept["id"])

        matching = [c for c in view["concepts"] if rank(c)[0] < 0]
        matching.sort(key=rank)
        selected = {c["id"] for c in matching[:30]}
        if not selected:
            recent = sorted(
                view["concepts"],
                key=lambda c: max((o["source"]["sequence"] for o in c["evidence"]), default=0),
                reverse=True,
            )
            selected = {c["id"] for c in recent[:20]}
        direct = selected.copy()
        for relation in view["relations"]:
            if relation["target"] in direct or relation["source"] in direct:
                selected.update((relation["source"], relation["target"]))
        graph = [
            {
                k: c[k]
                for k in (
                    "id",
                    "label",
                    "domain",
                    "aliases",
                    "status",
                    "reason",
                    "misconception",
                    "evidenceEvents",
                    "reliability",
                )
            }
            for c in sorted(view["concepts"], key=rank)
            if c["id"] in selected
        ][:50]
        # Never attach source messages from other branches to the teaching prompt.
        return dict(
            revision=self.data["revision"],
            events=batch,
            outputEventId=uuid.uuid4().hex,
            graph=graph,
            relations=[
                {k: r[k] for k in ("source", "target", "kind")}
                for r in view["relations"]
                if r["source"] in {c["id"] for c in graph}
                and r["target"] in {c["id"] for c in graph}
            ][:100],
        )

    def apply(self, delta: JsonObject | None, request: JsonObject) -> set[str]:
        """Validate a complete patch against the captured request before committing it."""
        if not isinstance(delta, dict) or request["revision"] != self.data["revision"]:
            raise ValueError(GRAPH_ERROR)
        pending = {e["id"]: e for e in self.data["events"] if e["state"] == "pending"}
        allowed = {e["id"] for e in request["events"]} | {request["outputEventId"]}
        processed = array(delta.get("processedEvents"), 41)
        if any(not isinstance(e, str) for e in processed):
            raise ValueError(GRAPH_ERROR)
        processed_ids = set(processed)
        if not processed_ids or not processed_ids <= allowed or not processed_ids <= pending.keys():
            raise ValueError(GRAPH_ERROR)
        candidate = copy.deepcopy(self.data)
        known = {c["id"]: c for c in candidate["concepts"]}
        refs: dict[str, str] = {}
        keys = {
            (normalize(c["domain"]), normalize(name)): c["id"]
            for c in known.values()
            for name in [c["label"], *c["aliases"]]
        }
        for raw in array(delta.get("concepts"), 50):
            if not isinstance(raw, dict):
                raise ValueError(GRAPH_ERROR)
            ref = bounded_text(raw.get("id"), 120)
            label = bounded_text(raw.get("label"), 160)
            domain = bounded_text(raw.get("domain"), 160)
            aliases = [bounded_text(a, 160) for a in array(raw.get("aliases"), 12)]
            if ref in refs:
                raise ValueError(GRAPH_ERROR)
            matches = {
                keys[(normalize(domain), normalize(n))]
                for n in [label, *aliases]
                if (normalize(domain), normalize(n)) in keys
            }
            if ref in known:
                matches.add(ref)
            if len(matches) > 1 or (
                ref in known and normalize(known[ref]["domain"]) != normalize(domain)
            ):
                raise ValueError(GRAPH_ERROR)
            cid = next(iter(matches)) if matches else uuid.uuid4().hex
            if cid not in known:
                index = len(known)
                concept: Concept = dict(
                    id=cid,
                    label=label,
                    domain=domain,
                    aliases=aliases,
                    x=(index % 3) * 360,
                    y=(index // 3) * 210,
                )
                candidate["concepts"].append(concept)
                known[cid] = concept
            else:
                known[cid]["aliases"] = list(
                    dict.fromkeys([*known[cid]["aliases"], label, *aliases])
                )[:24]
            refs[ref] = cid
            for name in [label, *aliases]:
                keys[(normalize(domain), normalize(name))] = cid

        def concept_id(value: object) -> str:
            if not isinstance(value, str) or (value not in refs and value not in known):
                raise ValueError(GRAPH_ERROR)
            return refs.get(value, value)

        touched: set[str] = set()
        diagnostic_events: set[str] = set()
        pairs: set[tuple[str, str]] = set()
        for raw in array(delta.get("observations"), 200):
            if not isinstance(raw, dict) or raw.get("event") not in processed_ids:
                raise ValueError(GRAPH_ERROR)
            event = pending[raw["event"]]
            outcome = raw.get("outcome")
            if outcome not in ("unverified", "introduced", "demonstrated", "gap"):
                raise ValueError(GRAPH_ERROR)
            if outcome == "introduced" and event["kind"] not in (
                "explanation",
                "complete",
                "sublesson",
            ):
                raise ValueError(GRAPH_ERROR)
            if outcome in ("demonstrated", "gap"):
                if event["kind"] not in ("message", "quiz"):
                    raise ValueError(GRAPH_ERROR)
                if event["kind"] == "quiz" and event["payload"].get("outcome") == "ungraded":
                    raise ValueError(GRAPH_ERROR)
                if event["kind"] == "quiz" and (
                    (outcome == "demonstrated") != (event["payload"]["outcome"] == "correct")
                ):
                    raise ValueError(GRAPH_ERROR)
                diagnostic_events.add(event["id"])
            cid = concept_id(raw.get("concept"))
            if (event["id"], cid) in pairs:
                raise ValueError(GRAPH_ERROR)
            pairs.add((event["id"], cid))
            misconception = raw.get("misconception", "")
            if (
                not isinstance(misconception, str)
                or len(misconception) > 1000
                or (misconception and outcome != "gap")
            ):
                raise ValueError(GRAPH_ERROR)
            observation: Observation = dict(
                event=event["id"],
                concept=cid,
                outcome=cast(Observation, raw)["outcome"],
                reason=bounded_text(raw.get("reason"), 1000),
                misconception=misconception,
            )
            candidate["observations"].append(observation)
            touched.add(cid)
        for raw in array(delta.get("relations"), 100):
            if not isinstance(raw, dict) or raw.get("event") not in processed_ids:
                raise ValueError(GRAPH_ERROR)
            source, target = concept_id(raw.get("source")), concept_id(raw.get("target"))
            kind = raw.get("kind")
            if source == target or kind not in ("prerequisite", "part_of", "related"):
                raise ValueError(GRAPH_ERROR)
            if kind == "related":
                source, target = sorted((source, target))
            relation: KnowledgeRelation = dict(
                source=source,
                target=target,
                kind=cast(KnowledgeRelation, raw)["kind"],
                event=raw["event"],
            )
            candidate["relations"].append(relation)
            touched.update((source, target))
        if not set(refs.values()) <= touched:
            raise ValueError(GRAPH_ERROR)
        for event in candidate["events"]:
            if event["id"] in processed_ids:
                event["state"] = "processed"
        candidate["revision"] += 1
        candidate["error"] = ""
        self.state["knowledge"] = candidate
        return diagnostic_events

    def adapt(
        self,
        course_id: str,
        delta: JsonObject,
        diagnostic: set[str],
        *,
        complete: bool,
        allowed: set[str],
    ) -> None:
        """Only future, untouched lessons may be changed; validate everything first."""
        if not isinstance(delta, dict) or (not diagnostic and not complete):
            raise ValueError(COURSE_ERROR)
        reason = bounded_text(delta.get("reason"), 1000)
        evidence = array(delta.get("events"), 41)
        if not evidence or any(not isinstance(e, str) for e in evidence):
            raise ValueError(COURSE_ERROR)
        valid = {
            e["id"] for e in self.data["events"] if e["state"] == "processed" and e["id"] in allowed
        }
        if not set(evidence) <= valid or (not complete and not set(evidence) & diagnostic):
            raise ValueError(COURSE_ERROR)
        lessons = ordered_lessons(self.state, course_id)
        boundary = future_boundary(lessons)
        future = {s["id"]: s for s in lessons[boundary:]}
        additions = array(delta.get("add"), 10)
        skips = array(delta.get("skip"), 30)
        order = array(delta.get("order"), 30)
        if len(lessons) + len(additions) > 30 or any(
            not isinstance(s, str) or s not in future for s in skips
        ):
            raise ValueError(COURSE_ERROR)
        demonstrated = {
            event
            for c in self.view()["concepts"]
            if c["status"] == "demonstrated"
            for event in c["evidenceEvents"]
        }
        reliable = {
            e["id"]
            for e in self.data["events"]
            if self.evidence_reliability(e) not in ("refuted", "disputed", "insufficient")
        }
        if skips and (not set(evidence) & demonstrated or not set(evidence) <= reliable):
            raise ValueError(COURSE_ERROR)
        new_spaces: list[Space] = []
        refs = {sid: sid for sid in future}
        goals = {normalize(s.get("goal", "")) for s in lessons}
        for item in additions:
            if not isinstance(item, dict):
                raise ValueError(COURSE_ERROR)
            ref = bounded_text(item.get("id"), 120)
            title = bounded_text(item.get("title"), 160)
            goal = bounded_text(item.get("goal"), 3000)
            if (
                ref in refs
                or any(s["id"] == ref for s in self.state["spaces"])
                or normalize(goal) in goals
            ):
                raise ValueError(COURSE_ERROR)
            sid = uuid.uuid4().hex
            refs[ref] = sid
            goals.add(normalize(goal))
            new_spaces.append(
                dict(
                    id=sid,
                    course=course_id,
                    title=title,
                    goal=goal,
                    sublesson=False,
                    completed=False,
                    skipped=False,
                    nodes=[],
                    open=False,
                    camera=dict(x=170, y=120, zoom=1),
                    adaptationReason=reason,
                )
            )
        if (
            any(not isinstance(s, str) for s in order)
            or len(set(order)) != len(order)
            or set(order) != refs.keys()
        ):
            raise ValueError(COURSE_ERROR)
        new_order = [s["id"] for s in lessons[:boundary]] + [refs[s] for s in order]
        course = next(c for c in self.state["courses"] if c["id"] == course_id)
        course.update(lessonOrder=new_order, adaptationReason=reason)
        self.state["spaces"].extend(new_spaces)
        for sid, space in future.items():
            space.update(
                skipped=sid in skips,
                skippedBy=list(evidence) if sid in skips else [],
                adaptationReason=reason,
            )

    def syllabus(self, course_id: str) -> JsonObject:
        course = next(c for c in self.state["courses"] if c["id"] == course_id)
        lessons = ordered_lessons(self.state, course_id)
        boundary = future_boundary(lessons)
        return dict(
            goal=course["goal"],
            lessons=[
                dict(
                    id=s["id"],
                    title=s["title"],
                    goal=s.get("goal", "")[:500],
                    started=started(s),
                    skipped=s.get("skipped", False),
                    editable=index >= boundary,
                )
                for index, s in enumerate(lessons)
            ],
        )

    def wire(self, request: JsonObject) -> str:
        return json.dumps(request, ensure_ascii=False)
