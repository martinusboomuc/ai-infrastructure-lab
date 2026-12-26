"""Questions about the lab (docs/decisions/0027). The search and the model are replaced by a fake."""

from __future__ import annotations

import asyncio
import logging
from datetime import date

import pytest
from ailayer.ask import Answer, Source
from fastapi.testclient import TestClient

from app import ask, auth, main

SOURCE = Source(
    "S1", "ADR-0005", "Decision", "docs/a.md", "https://x/a.md", "Accepted", "adr", "Text"
)


@pytest.fixture(autouse=True)
def model(monkeypatch):
    """What the model answers, and the questions that reached it."""
    asked: list[str] = []

    def fake_ask(question, backend):
        asked.append(question)
        return Answer(
            question,
            "answered",
            "In Azure [S1].",
            0.8,
            sources=[SOURCE],
            llm={"prompt_tokens": 900, "completion_tokens": 60, "content": "raw", "latency_ms": 5},
        )

    monkeypatch.setattr(ask, "ask", fake_ask)
    monkeypatch.setattr(ask, "_backend", lambda: None)
    monkeypatch.setattr(ask, "_day", None)
    ask._asked.clear()
    return asked


def answer(question="Where is the state?", person="ana"):
    return asyncio.run(ask.answer(question, person))


def test_an_answer_carries_its_sources_and_how_many_questions_are_left(model):
    found = answer("  Where is\n the state? ")

    assert model == ["Where is the state?"]
    assert found["answer"] == "In Azure [S1]."
    assert found["sources"][0]["passage"] == "Text"
    assert found["left"] == ask.QUESTIONS_PER_DAY - 1
    # What the model wrote before the checks is for debugging, not for a page.
    assert found["llm"]["content"] is None


def test_the_limit_is_for_each_person_and_day(monkeypatch, model):
    monkeypatch.setattr(ask, "QUESTIONS_PER_DAY", 2)
    monkeypatch.setattr(ask, "_today", lambda: date(2026, 12, 27))
    assert [answer()["left"], answer()["left"]] == [1, 0]
    with pytest.raises(ask.AskError) as refused:
        answer()
    assert refused.value.status == 429
    assert len(model) == 2, "a refused question must not reach the model"

    assert answer(person="rui")["left"] == 1

    monkeypatch.setattr(ask, "_today", lambda: date(2026, 12, 28))
    assert answer()["left"] == 1


def test_questions_sent_together_do_not_pass_the_limit(monkeypatch, model):
    monkeypatch.setattr(ask, "QUESTIONS_PER_DAY", 3)

    async def together():
        return await asyncio.gather(
            *(ask.answer("Why?", "ana") for _ in range(8)), return_exceptions=True
        )

    results = asyncio.run(together())
    assert sum(isinstance(result, dict) for result in results) == 3
    assert len(model) == 3


@pytest.mark.parametrize("question", ["", "  \n ", "a" * (ask.MAX_QUESTION_CHARS + 1)])
def test_an_empty_or_long_question_is_refused_and_not_counted(question, model):
    with pytest.raises(ask.AskError) as refused:
        answer(question)
    assert refused.value.status == 422
    assert not model and not ask._asked


def test_a_failure_in_azure_says_which_without_its_details(monkeypatch):
    class Busy(Exception):
        status_code = 429

    for error, status, words in (
        (Busy("https://secret.example"), 503, "busy"),
        (RuntimeError("https://secret.example"), 502, "did not answer"),
    ):

        def fail(question, backend, error=error):
            raise error

        monkeypatch.setattr(ask, "ask", fail)
        with pytest.raises(ask.AskError, match=words) as failed:
            answer()
        assert failed.value.status == status
        assert "secret" not in failed.value.detail


def test_neither_the_question_nor_the_person_is_logged(caplog):
    with caplog.at_level(logging.DEBUG):
        answer("Is Ana Reis in the CRM?", "ana-id")
    assert "answered" in caplog.text
    assert "Reis" not in caplog.text and "ana-id" not in caplog.text


def test_the_route_counts_by_the_signed_in_person(monkeypatch):
    seen = []

    async def fake(question, person_id):
        seen.append((question, person_id))
        raise ask.AskError(429, "enough for today")

    monkeypatch.setattr(ask, "answer", fake)
    main.app.dependency_overrides[auth.signed_in] = lambda: auth.Person(
        "oid-1", "Ana Reis", frozenset({auth.ANALYST})
    )
    try:
        response = TestClient(main.app).post(
            "/api/ask", json={"question": "Why?", "person_id": "someone-else"}
        )
    finally:
        main.app.dependency_overrides.clear()
    assert (response.status_code, response.json()) == (429, {"detail": "enough for today"})
    assert seen == [("Why?", "oid-1")]
