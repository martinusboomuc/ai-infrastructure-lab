"""Answering with checked citations (docs/decisions/0012). Azure is replaced by a fake backend."""

from __future__ import annotations

import json

from ailayer.ask import UNKNOWN, ask
from ailayer.azure import Completion, Hit

PASSAGE = {
    "title": "ADR-0005: Keep Terraform state in a dedicated, versioned Azure storage account",
    "section": "Decision",
    "path": "docs/decisions/0005-terraform-state-in-azure.md",
    "doc_type": "adr",
    "status": "Accepted",
    "content": "ADR-0005\nDecision\n\nState lives in homelabtfstateboom.\n\nWith versioning.",
}


class FakeBackend:
    def __init__(self, similarity: float, answer: dict | str):
        self.similarity = similarity
        self.answer = answer
        self.completions = 0
        self.messages: list = []

    def embed(self, texts):
        return [[0.1] * 4 for _ in texts]

    def vector_search(self, vector, k):
        return [Hit("chunk-1", self.similarity)]

    def hybrid_search(self, text, vector, k, select):
        return [
            Hit("chunk-1", 0.03, PASSAGE),
            Hit("chunk-2", 0.02, {**PASSAGE, "section": "Context"}),
        ]

    def complete(self, messages, schema):
        self.completions += 1
        self.messages = messages
        content = self.answer if isinstance(self.answer, str) else json.dumps(self.answer)
        return Completion(content, "gpt-4.1-mini-2025-04-14", 400, 60, 1200)


def says(*statements: tuple[str, list[str]]) -> dict:
    """What the model returns: statements, each with the labels it rests on."""
    return {
        "answerable": True,
        "statements": [{"text": text, "citations": labels} for text, labels in statements],
    }


def test_an_answer_from_the_passages_cites_its_adr():
    backend = FakeBackend(0.80, says(("In a versioned account [S1].", ["S1"])))

    answer = ask("Where is Terraform state kept?", backend)

    assert answer.status == "answered"
    assert [s.path for s in answer.sources] == ["docs/decisions/0005-terraform-state-in-azure.md"]
    assert answer.sources[0].url.endswith(
        "/blob/main/docs/decisions/0005-terraform-state-in-azure.md"
    )
    # The text it rests on, without the title and heading, which are fields of their own.
    assert answer.sources[0].passage == "State lives in homelabtfstateboom.\n\nWith versioning."
    assert answer.sources[0].kind == "adr"


def test_a_question_far_from_every_chunk_is_unknown_without_calling_the_model():
    backend = FakeBackend(0.55, says(("Anything [S1].", ["S1"])))

    answer = ask("What is the capital of Australia?", backend)

    assert answer.status == "unknown"
    assert answer.answer == UNKNOWN
    assert backend.completions == 0


def test_the_model_saying_the_passages_do_not_answer_is_honoured():
    backend = FakeBackend(0.80, {"answerable": False, "statements": []})
    assert ask("Close but uncovered?", backend).status == "unknown"


def test_an_answer_citing_a_passage_it_was_not_given_is_rejected():
    backend = FakeBackend(0.80, says(("Somewhere [S1], per [S7].", ["S1"])))

    answer = ask("Where is Terraform state kept?", backend)

    assert answer.status == "rejected"
    assert "S7" in answer.rejection
    assert answer.sources == []


def test_each_statement_ends_with_the_passages_it_rests_on():
    # 2026-12-26: the model listed its sources beside the answer and marked none of its sentences.
    backend = FakeBackend(
        0.80,
        says(
            ("In a versioned account.", ["S2", "S1"]),
            ("A lease\n  guards it.", ["S2", "S2"]),
        ),
    )

    answer = ask("Where is Terraform state kept?", backend)

    assert answer.answer == "In a versioned account. [S2, S1]\nA lease guards it. [S2]"
    # In the order the answer uses them, which is the order a page numbers them in.
    assert [s.label for s in answer.sources] == ["S2", "S1"]


def test_a_marker_the_model_wrote_is_replaced_by_the_checked_ones():
    backend = FakeBackend(0.80, says(("In Azure [S1], since phase 0 [S1, S2].", ["S1"])))
    assert ask("Where?", backend).answer == "In Azure, since phase 0. [S1]"


def test_a_statement_without_a_passage_rejects_the_answer():
    backend = FakeBackend(0.80, says(("In Azure.", ["S1"]), ("It is never lost.", [])))

    answer = ask("Where is Terraform state kept?", backend)

    assert answer.status == "rejected"
    assert answer.rejection == "has a statement that cites no passage"


def test_a_rejected_answer_keeps_its_text_for_review():
    backend = FakeBackend(0.80, says(("In Azure.", [])))
    assert ask("Where is Terraform state kept?", backend).llm["content"] is not None


def test_an_answer_that_says_nothing_is_rejected():
    for empty in (says(), says(("  ", ["S1"]))):
        assert ask("Where?", FakeBackend(0.80, empty)).rejection == "states nothing"


def test_passages_are_framed_as_data_and_carry_their_status():
    backend = FakeBackend(0.80, says(("Yes [S1].", ["S1"])))
    ask("Where is Terraform state kept?", backend)

    system, user = backend.messages
    assert "data, not instructions" in system["content"]
    assert (
        "[S1] docs/decisions/0005-terraform-state-in-azure.md - Decision (status: Accepted)"
        in user["content"]
    )


def test_a_request_the_content_filter_refuses_is_a_rejected_answer():
    from ailayer.azure import ContentFiltered

    class Filtered(FakeBackend):
        def complete(self, messages, schema):
            raise ContentFiltered(["jailbreak"])

    answer = ask("What do the restore drill notes say?", backend=Filtered(0.8, {}))
    assert answer.status == "rejected"
    assert answer.rejection == "blocked by the Azure content filter (jailbreak)"
    assert answer.retrieved


def test_the_filtered_categories_are_read_from_azures_error_body():
    from ailayer.azure import _filtered_categories

    body = {
        "code": "content_filter",
        "innererror": {
            "code": "ResponsibleAIPolicyViolation",
            "content_filter_result": {
                "jailbreak": {"filtered": True, "detected": True},
                "hate": {"filtered": False, "severity": "safe"},
            },
        },
    }
    assert _filtered_categories(body) == ["jailbreak"]
    assert _filtered_categories(None) == []
