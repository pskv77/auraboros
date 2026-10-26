"""Versioned verification records; material reliability is separate from mastery."""

import hashlib
import json
import uuid
from datetime import UTC, datetime
from typing import cast
from urllib.parse import urlsplit

from contracts import FactCheckRecord, FactCheckResult, JsonObject, Node


def content_version(node: Node) -> str:
    content = {key: node.get(key) for key in ("title", "text", "options", "correct", "explanation")}
    return hashlib.sha256(
        json.dumps(content, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def error_result(message: str) -> FactCheckResult:
    return dict(
        checkedAt=datetime.now(UTC).isoformat(),
        status="error",
        sources=[],
        claims=[],
        limitation=message[:3000],
    )


def checked_result(value: object) -> FactCheckResult:
    """Defend the Python/QML boundary even if a backend result is damaged."""
    try:
        if not isinstance(value, dict) or value.get("status") not in (
            "unchecked",
            "complete",
            "partial",
            "error",
        ):
            raise ValueError
        if not isinstance(value.get("checkedAt"), str) or not isinstance(
            value.get("limitation"), str
        ):
            raise ValueError
        sources, claims = value["sources"], value["claims"]
        if (
            not isinstance(sources, list)
            or len(sources) > 8
            or not isinstance(claims, list)
            or len(claims) > 40
        ):
            raise ValueError
        registry: dict[str, JsonObject] = {}
        for source in sources:
            if not isinstance(source, dict) or any(
                not isinstance(source.get(k), str) or len(source[k]) > 3000
                for k in ("id", "url", "title", "retrievedAt", "contentHash")
            ):
                raise ValueError
            url = urlsplit(source["url"])
            if (
                url.scheme not in ("http", "https")
                or not url.hostname
                or url.username
                or url.password
            ):
                raise ValueError
            if (
                source["id"] in registry
                or not isinstance(source.get("excerpts"), list)
                or any(not isinstance(e, str) or len(e) > 12000 for e in source["excerpts"])
                or len(source["excerpts"]) > 1
            ):
                raise ValueError
            registry[source["id"]] = source
        for claim in claims:
            if (
                not isinstance(claim, dict)
                or claim.get("verdict") not in ("confirmed", "refuted", "disputed", "insufficient")
                or claim.get("target") not in ("explanation", "quiz", "plan")
            ):
                raise ValueError
            if any(
                not isinstance(claim.get(k), str) or len(claim[k]) > 3000
                for k in ("id", "text", "explanation")
            ):
                raise ValueError
            citations = claim["citations"]
            if (
                not isinstance(citations, list)
                or len(citations) > 8
                or (claim["verdict"] != "insufficient" and not citations)
            ):
                raise ValueError
            for citation in citations:
                source = registry.get(citation["source"])
                quote = citation["quote"]
                if (
                    not source
                    or not isinstance(quote, str)
                    or not quote.strip()
                    or len(quote) > 1000
                    or not any(
                        " ".join(quote.split()) in " ".join(e.split()) for e in source["excerpts"]
                    )
                ):
                    raise ValueError
        return cast(FactCheckResult, value)
    except (ValueError, TypeError, KeyError, AttributeError):
        return error_result("Проверка источников не прошла валидацию. Учебный текст сохранён.")


def append_check(
    node: Node, space: str, provider: str, model: str, value: object
) -> FactCheckRecord:
    record: FactCheckRecord = dict(
        id=uuid.uuid4().hex,
        space=space,
        node=node["id"],
        revision=node.get("revision", 1),
        contentHash=content_version(node),
        provider=provider,
        model=model,
        result=checked_result(value),
    )
    node.setdefault("factChecks", []).append(record)
    node["reliability"] = reliability(node)
    return record


def reliability(node: Node) -> str:
    checks = [
        c
        for c in node.get("factChecks", [])
        if c["revision"] == node.get("revision", 1) and c["contentHash"] == content_version(node)
    ]
    if not checks:
        return "unchecked"
    result = next(
        (check["result"] for check in reversed(checks) if check["result"]["claims"]),
        checks[-1]["result"],
    )
    verdicts = {c["verdict"] for c in result["claims"]}
    for verdict in ("refuted", "disputed", "insufficient"):
        if verdict in verdicts:
            return verdict
    if result["status"] == "partial" and verdicts:
        return "insufficient"
    if result["status"] != "complete" or not verdicts:
        return "unchecked"
    return "confirmed"


def quiz_graded(nodes: list[Node], node: Node) -> bool:
    by_id = {n["id"]: n for n in nodes}
    current: Node | None = node
    seen: set[str] = set()
    while current and current["id"] not in seen:
        seen.add(current["id"])
        if reliability(current) in ("refuted", "disputed"):
            return False
        current = by_id.get(current["parent"])
    return True
