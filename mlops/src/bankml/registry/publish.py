"""Publish the production models to Blob, where the serving API reads them (ADR-0030).

MLflow decides what is in production. This copies the result to the `serving-models` container, so
the API starts without MLflow or the homelab:

    <domain>/<version>/model/...      the model's files, as MLflow stores them
    <domain>/<version>/serving.json   what serving needs from the run, and each file's SHA-256
    <domain>/production.json          the version to serve, written last

A publish that fails halfway leaves `production.json` alone, and the API keeps the version it had.

Promotion publishes by itself (`bankml.registry.promote`). To publish again whatever `production`
points to, for example after changing the alias by hand:

    python -m bankml.registry.publish --domain credit
"""

from __future__ import annotations

import argparse
import hashlib
import json
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING

import mlflow
from mlflow import MlflowClient

from bankml.storage import container_client

if TYPE_CHECKING:
    from azure.storage.blob import ContainerClient

CONTAINER = "serving-models"
DOMAINS = ("credit", "fraud")
PRODUCTION_ALIAS = "production"


def registered_model_name(domain: str) -> str:
    return f"{domain}-champion"


def version_prefix(domain: str, version: str) -> str:
    return f"{domain}/{version}"


def pointer_name(domain: str) -> str:
    return f"{domain}/production.json"


def _put_json(container: ContainerClient, name: str, content: dict) -> None:
    container.upload_blob(name, json.dumps(content, indent=2).encode(), overwrite=True)


def publishing_container() -> ContainerClient | None:
    """Where to publish, or None when this registry is not the shared one.

    Only an MLflow server publishes. A run against a local SQLite registry also promotes its first
    model, and that must never become what the API serves. With a server and no storage
    configured this raises, so a promotion stops before it changes anything.
    """
    if not mlflow.get_tracking_uri().startswith(("http://", "https://")):
        return None
    container = container_client(CONTAINER)
    if container is None:
        raise RuntimeError(
            "Promoting also publishes the model to Blob: set AZURE_STORAGE_ACCOUNT_URL or "
            "AZURE_STORAGE_CONNECTION_STRING"
        )
    return container


def upload_version(
    client: MlflowClient, container: ContainerClient, domain: str, version: str
) -> dict:
    """Copy one version's files and its `serving.json`. The API does not see it yet."""
    name = registered_model_name(domain)
    run_id = client.get_model_version(name, version).run_id
    run = client.get_run(run_id)
    prefix = version_prefix(domain, version)
    files: dict[str, str] = {}
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(mlflow.artifacts.download_artifacts(f"models:/{name}/{version}", dst_path=tmp))
        for path in sorted(p for p in root.rglob("*") if p.is_file()):
            content = path.read_bytes()
            relative = path.relative_to(root).as_posix()
            files[relative] = hashlib.sha256(content).hexdigest()
            container.upload_blob(f"{prefix}/model/{relative}", content, overwrite=True)
    serving = {
        "model_name": name,
        "model_version": version,
        "run_id": run_id,
        "model_type": run.data.params["model_type"],
        # The threshold the gate evaluated, never recomputed.
        "threshold": run.data.metrics["test_alert_threshold"],
        "categories": mlflow.artifacts.load_dict(f"runs:/{run_id}/categorical_levels.json"),
        "files": files,
    }
    _put_json(container, f"{prefix}/serving.json", serving)
    return serving


def point_production(container: ContainerClient, domain: str, version: str) -> None:
    """Make `version` the one the API loads at its next start."""
    _put_json(container, pointer_name(domain), {"version": version})


def publish_production(client: MlflowClient, container: ContainerClient, domain: str) -> dict:
    """Publish whatever version the `production` alias points to."""
    name = registered_model_name(domain)
    version = str(client.get_model_version_by_alias(name, PRODUCTION_ALIAS).version)
    serving = upload_version(client, container, domain, version)
    point_production(container, domain, version)
    return serving


def main() -> None:
    parser = argparse.ArgumentParser(description="Publish the production models to Blob.")
    parser.add_argument("--domain", choices=[*DOMAINS, "all"], default="all")
    args = parser.parse_args()

    container = publishing_container()
    if container is None:
        parser.error("MLFLOW_TRACKING_URI is not an MLflow server, so there is nothing to publish")
    client = MlflowClient()
    for domain in DOMAINS if args.domain == "all" else (args.domain,):
        serving = publish_production(client, container, domain)
        print(
            f"{serving['model_name']} v{serving['model_version']} published "
            f"({len(serving['files'])} files, threshold {serving['threshold']:.4f})"
        )


if __name__ == "__main__":
    main()
