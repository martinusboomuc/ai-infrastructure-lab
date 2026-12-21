"""Chunking and corpus selection (docs/decisions/0012)."""

from __future__ import annotations

from pathlib import Path

from ailayer.corpus import MAX_CHUNK_CHARS, build_corpus, chunk_document, doc_type

ADR = """# ADR-0099: Keep state somewhere safe

**Status:** Superseded by [ADR-0100](0100-x.md)
**Date:** 2026-01-01

## Context

Why it mattered.

## Decision

What was decided.

```bash
## not a heading inside a code block
```
"""


def test_each_section_is_a_chunk_that_carries_its_title_and_heading():
    chunks = chunk_document("docs/decisions/0099-keep-state.md", ADR)

    sections = [c.section for c in chunks]
    assert sections == ["ADR-0099: Keep state somewhere safe", "Context", "Decision"]
    decision = chunks[2]
    assert decision.content.startswith("ADR-0099: Keep state somewhere safe\nDecision\n\n")
    assert "## not a heading inside a code block" in decision.content
    assert decision.doc_type == "adr"
    assert decision.status.startswith("Superseded by")


def test_a_long_list_is_cut_between_lines():
    items = "\n".join(f"- item {i} " + "x" * 80 for i in range(60))
    chunks = chunk_document("docs/runbooks/long.md", f"# Long\n\n## Steps\n\n{items}\n")

    assert len(chunks) > 1
    assert all(len(c.content) <= MAX_CHUNK_CHARS + 40 for c in chunks)


def test_chunk_ids_are_stable_across_runs():
    first = chunk_document("docs/decisions/0099-keep-state.md", ADR)
    again = chunk_document("docs/decisions/0099-keep-state.md", ADR)
    assert [c.id for c in first] == [c.id for c in again]


def test_document_types_follow_the_path():
    assert doc_type("mlops/docs/decisions/0029-plain-language-explanations.md") == "adr"
    assert doc_type("docs/runbooks/notion-sync.md") == "runbook"
    assert doc_type("mlops/ROADMAP.md") == "roadmap"
    assert doc_type("nexus/README.md") == "readme"
    assert doc_type("mlops/docs/model-cards/credit-champion.md") == "model_card"
    assert doc_type("docs/runbooks/alerts/homelab-target-down.md") == "runbook"


def test_the_corpus_is_tracked_markdown_only(tmp_path):
    import subprocess

    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    (tmp_path / "README.md").write_text("# Lab\n\nTracked.\n")
    (tmp_path / "CLAUDE.md").write_text("# Instructions\n\nNot documentation.\n")
    (tmp_path / "notes.md").write_text("# Private\n\nNever added to Git.\n")
    subprocess.run(["git", "add", "README.md", "CLAUDE.md"], cwd=tmp_path, check=True)

    paths = {c.path for c in build_corpus(Path(tmp_path))}

    assert paths == {"README.md"}


def test_html_comments_are_left_out_of_the_chunks():
    text = "<!--\nA note for editors: canary-0000.\n-->\n\n# Title\n\n## Part\n\nBody text.\n"
    chunks = chunk_document("docs/x.md", text)
    assert chunks and all("canary-0000" not in c.content for c in chunks)
    assert chunks[0].title == "Title"
