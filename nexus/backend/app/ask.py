"""Questions about the lab, answered from its own documentation (docs/decisions/0027).

`ailayer.ask` finds the passages, asks the model and checks the citations (docs/decisions/0012).
This module adds what a shared page needs: a limit for each person and day, one question at a
time, and errors a person can read. The limit protects the `chat` deployment, whose 10,000 tokens
a minute the copilot and the Desk's drafts also use.

The question is not stored or logged. The counts are in memory, so a restart sets them to zero.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, date, datetime
from functools import cache
from typing import Any

from ailayer.ask import ask
from ailayer.azure import Backend

log = logging.getLogger("nexus.ask")

QUESTIONS_PER_DAY = 50
MAX_QUESTION_CHARS = 300


class AskError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


# How many each person asked, by their Entra ID object id, on the day it was last asked anything.
_asked: dict[str, int] = {}
_day: date | None = None
_one_at_a_time = asyncio.Lock()


@cache
def _backend() -> Backend:
    # Someone is waiting, so it gives up sooner than an index build does.
    return Backend(timeout=30, max_retries=2)


def _today() -> date:
    return datetime.now(UTC).date()


def _count(person_id: str) -> int:
    """Counts one question and returns how many are left. Nothing is awaited between reading the
    count and writing it, so two questions sent together cannot both be the last one."""
    global _day
    if _day != _today():
        _asked.clear()
        _day = _today()
    asked = _asked.get(person_id, 0)
    if asked >= QUESTIONS_PER_DAY:
        raise AskError(
            429, f"you have asked {QUESTIONS_PER_DAY} questions today, which is the limit"
        )
    _asked[person_id] = asked + 1
    return QUESTIONS_PER_DAY - asked - 1


async def answer(question: str, person_id: str) -> dict[str, Any]:
    question = " ".join(question.split())
    if not question or len(question) > MAX_QUESTION_CHARS:
        raise AskError(422, f"ask a question of up to {MAX_QUESTION_CHARS} characters")
    left = _count(person_id)
    try:
        async with _one_at_a_time:
            found = await asyncio.to_thread(ask, question, _backend())
    # Azure's clients raise many types. Each means the same to the reader: no answer this time.
    except Exception as exc:
        log.warning("question not answered: %s", type(exc).__name__)
        if getattr(exc, "status_code", None) == 429:
            raise AskError(503, "the language model is busy; try again in a minute") from exc
        raise AskError(502, "the search or the language model in Azure did not answer") from exc
    llm = found.llm or {}
    log.info(
        "question %s: similarity %.3f, %d sources, %d tokens, %d ms",
        found.status,
        found.similarity,
        len(found.sources),
        llm.get("prompt_tokens", 0) + llm.get("completion_tokens", 0),
        llm.get("latency_ms", 0),
    )
    # A rejected answer is in `llm.content`, for whoever runs `ailayer.ask` by hand. Not here.
    return found.to_dict() | {"llm": llm | {"content": None} if llm else None, "left": left}
