from datetime import UTC, datetime

from bankml.registry.export_model_cards import with_provenance


def test_the_provenance_block_sits_under_the_title():
    card = "# Model Card: credit — champion (scorecard)\n\n## Metrics by split\n"

    exported = with_provenance(
        card, "credit-champion", "3", "abc123", datetime(2026, 12, 21, tzinfo=UTC)
    )

    lines = exported.splitlines()
    assert lines[0] == "# Model Card: credit — champion (scorecard)"
    assert lines[2] == "**Registered model:** `credit-champion` version 3, alias `production`"
    assert "**MLflow run:** `abc123`" in exported
    assert "2026-12-21" in exported
    assert exported.endswith("## Metrics by split\n")


def test_the_copy_ends_with_exactly_one_newline():
    for card in ("# Title\n\nbody", "# Title\n\nbody\n\n\n"):
        exported = with_provenance(card, "x", "1", "r", datetime(2026, 12, 21, tzinfo=UTC))
        assert exported.endswith("body\n")
