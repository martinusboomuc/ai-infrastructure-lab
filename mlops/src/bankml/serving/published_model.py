"""Read a domain's production model from Blob (ADR-0030).

`bankml.registry.publish` writes the `serving-models` container and describes its layout. This is
the only place the API gets a model from: it never asks MLflow, so it starts with the homelab off.
"""

from __future__ import annotations

import hashlib
import json
import logging
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Any

import mlflow.pyfunc

from bankml.registry.publish import CONTAINER, pointer_name, version_prefix
from bankml.storage import container_client

if TYPE_CHECKING:
    from azure.storage.blob import ContainerClient

# At every start MLflow warns, one line each, about the 170 or so training packages the API's image
# leaves out on purpose (ADR-0031). CI opens a model with the image's packages alone, and
# scikit-learn has a warning of its own for a model saved by another version of it.
logging.getLogger("mlflow.utils.requirements_utils").setLevel(logging.ERROR)


def _read(container: ContainerClient, name: str) -> bytes:
    return container.download_blob(name).readall()


def load_published_model(domain: str) -> tuple[Any, dict]:
    """The model `production.json` names, and its `serving.json`.

    Every file is compared with its published SHA-256 before the model is loaded, because loading
    it runs the pickle inside. A missing blob, a different hash or no storage raises.
    """
    container = container_client(CONTAINER)
    if container is None:
        raise RuntimeError(
            "The API reads its models from Blob: set AZURE_STORAGE_ACCOUNT_URL or "
            "AZURE_STORAGE_CONNECTION_STRING"
        )
    version = json.loads(_read(container, pointer_name(domain)))["version"]
    prefix = version_prefix(domain, version)
    serving = json.loads(_read(container, f"{prefix}/serving.json"))

    with tempfile.TemporaryDirectory() as tmp:
        for relative, expected in serving["files"].items():
            name = f"{prefix}/model/{relative}"
            content = _read(container, name)
            if hashlib.sha256(content).hexdigest() != expected:
                raise RuntimeError(f"{name} does not match its published SHA-256")
            path = Path(tmp, relative)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        loaded = mlflow.pyfunc.load_model(tmp)
    # unwrap_python_model() reaches past pyfunc's uniform predict(X) to the actual
    # ScorecardModel/LGBMClassifier (see registry/pyfunc_model.py): reason codes need the real
    # object's own SHAP explainer, not just a probability.
    return loaded.unwrap_python_model().model, serving
