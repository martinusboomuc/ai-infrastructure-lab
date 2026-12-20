"""Copy each domain's production model card from MLflow into the repository.

MLflow is the source: `tracking.py` logs `model_card.md` with every training run. The copy in
`docs/model-cards/` exists so the card is versioned with the code, readable on GitHub, and
searchable by the AI layer's retrieval, which reads only files Git tracks (lab ADR-0012). The card
holds aggregate metrics only. Re-run after a promotion; the header says which version it is.

Usage: MLFLOW_TRACKING_URI=... python -m bankml.registry.export_model_cards
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

MODEL_ALIAS = "production"
DOMAINS = ("credit", "fraud")
OUTPUT_DIR = Path(__file__).resolve().parents[3] / "docs" / "model-cards"


def with_provenance(card: str, name: str, version: str, run_id: str, exported: datetime) -> str:
    """`card` with a provenance block under its title."""
    title, _, body = card.partition("\n")
    provenance = (
        f"**Registered model:** `{name}` version {version}, alias `{MODEL_ALIAS}`\n"
        f"**MLflow run:** `{run_id}`\n"
        f"**Exported:** {exported:%Y-%m-%d} with `python -m bankml.registry.export_model_cards`. "
        "MLflow holds the original; this copy is replaced after each promotion.\n"
    )
    # Exactly one trailing newline: the card generator leaves none, and the end-of-file
    # pre-commit hook rejects that.
    return f"{title}\n\n{provenance}{body}".rstrip("\n") + "\n"


def export(output_dir: Path = OUTPUT_DIR) -> list[Path]:
    import mlflow.artifacts
    from mlflow import MlflowClient

    client = MlflowClient()
    output_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for domain in DOMAINS:
        name = f"{domain}-champion"
        version = client.get_model_version_by_alias(name, MODEL_ALIAS)
        card = mlflow.artifacts.load_text(f"runs:/{version.run_id}/model_card.md")
        path = output_dir / f"{name}.md"
        path.write_text(
            with_provenance(card, name, version.version, version.run_id, datetime.now(UTC))
        )
        written.append(path)
    return written


if __name__ == "__main__":
    for path in export():
        print(path)
