"""Add the scorecard's bins to the run of the model in production, when training did not log them.

Runs from before `bankml.evaluation.bins` existed have no `feature_bins.json`. This reads the
registered model and adds that one file to its run. The model, its metrics and its alias stay as
they are, and a run that already has the file is left alone.

Usage: MLFLOW_TRACKING_URI=... python -m bankml.registry.log_feature_bins --domain credit
"""

from __future__ import annotations

import argparse

import mlflow
from mlflow import MlflowClient

from bankml.evaluation.bins import FEATURE_BINS_FILE, scorecard_bins
from bankml.registry.publish import PRODUCTION_ALIAS, registered_model_name


def log_feature_bins(domain: str) -> str:
    client = MlflowClient()
    name = registered_model_name(domain)
    version = client.get_model_version_by_alias(name, PRODUCTION_ALIAS)
    label = f"{name} v{version.version}, run {version.run_id}"
    if any(f.path == FEATURE_BINS_FILE for f in client.list_artifacts(version.run_id)):
        return f"{label}: already has {FEATURE_BINS_FILE}, nothing written"
    if version.tags.get("model_type") != "scorecard":
        return f"{label}: not a scorecard, nothing written"
    wrapped = mlflow.pyfunc.load_model(f"models:/{name}/{version.version}").unwrap_python_model()
    bins = scorecard_bins(wrapped.model)
    client.log_dict(version.run_id, bins, FEATURE_BINS_FILE)
    return f"{label}: wrote {FEATURE_BINS_FILE}, {len(bins['features'])} features"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--domain", default="credit", choices=("credit", "fraud"))
    print(log_feature_bins(parser.parse_args().domain))


if __name__ == "__main__":
    main()
