"""Champion/challenger training + evaluation orchestration.

Domain-agnostic (ADR-0002): which model type is champion/challenger comes entirely from a
domain's config (e.g. configs/credit.yaml's `modelling` section), and which feature-preparation
functions apply comes from `bankml.features.<domain>.prepare`, resolved dynamically at call time
(`_load_prepare_module`) rather than imported by name — the actual bug Phase 6 found: this
module already took `domain` as a parameter, but silently always used credit's feature module
regardless, because the import at the top of the file was hardcoded. A parameter nobody's
implementation actually respects isn't domain-agnostic, just domain-agnostic-shaped.

This is the one place the temporal-split discipline (fit only on train) and the fair-lending
exclusion (never train on a protected attribute) are enforced — individual model-fitting
functions have no split or column-sensitivity awareness of their own, by design.

Every domain's `features/<domain>/prepare.py` must expose exactly three names for this to work:
`feature_columns`, `capture_categories`, `prepare_features` — the same three credit's already
does. This is the real, load-bearing interface contract between the core and a domain's feature
module; nothing enforces it beyond this docstring and an `ImportError`/`AttributeError` at
runtime if a domain's module doesn't match it.
"""

from __future__ import annotations

import argparse
import importlib
import json
import os
from pathlib import Path
from types import ModuleType

import mlflow
import pandas as pd
import yaml

from bankml.evaluation.explain import compute_reason_codes
from bankml.evaluation.metrics import compute_metrics
from bankml.evaluation.slices import compute_slice_metrics
from bankml.registry.gate import evaluate_gate
from bankml.registry.model_card import generate_model_card
from bankml.registry.promote import register_and_promote
from bankml.tracking import FIGURE_SPLITS, dvc_data_version, git_sha, log_run
from bankml.training.gbm import fit_lightgbm
from bankml.training.logistic import fit_logistic_regression
from bankml.training.scorecard import fit_scorecard


def _load_prepare_module(domain: str) -> ModuleType:
    return importlib.import_module(f"bankml.features.{domain}.prepare")


def train_and_evaluate(features_df: pd.DataFrame, config: dict, domain: str) -> dict:
    """Fit champion and challenger per `config["modelling"]`, score every split, and return
    fitted models plus metrics/slice-metrics per role per split.

    An immature row's label isn't trustworthy for evaluation, not just training (ADR-0004), so
    every split here is drawn only from `IS_MATURE == True` rows.
    """
    prepare = _load_prepare_module(domain)
    mature = features_df[features_df["IS_MATURE"]].copy()
    feature_columns = prepare.feature_columns(mature)
    categorical_columns = (
        mature[feature_columns].select_dtypes(include=["object", "str"]).columns.tolist()
    )
    # Captured once from every mature row (not per-split) and reused everywhere `prepare_features`
    # is called below, so training, evaluation and serving all encode categoricals identically —
    # see capture_categories's docstring for the bug this fixes.
    categories = prepare.capture_categories(mature, feature_columns)

    splits = {
        name: mature[mature["SPLIT"] == name]
        for name in ("train", "validation", "test")
        if (mature["SPLIT"] == name).any()
    }
    train_df = splits["train"]
    X_train = prepare.prepare_features(train_df, feature_columns, categories=categories)
    y_train = train_df["TARGET"]

    results: dict = {
        "models": {},
        "metrics": {},
        "slice_metrics": {},
        "reason_codes": {},
        "scores": {},
    }

    for role in ("champion", "challenger"):
        model_type = config["modelling"][role]
        if model_type == "scorecard":
            model = fit_scorecard(X_train, y_train, categorical_variables=categorical_columns)
        elif model_type == "lightgbm":
            model = fit_lightgbm(X_train, y_train, config["modelling"].get("lightgbm"))
        elif model_type == "logistic_regression":
            model = fit_logistic_regression(X_train, y_train)
        else:
            raise ValueError(f"unknown model type in modelling config: {model_type!r}")

        results["models"][role] = model
        results["metrics"][role] = {}
        results["slice_metrics"][role] = {}
        results["scores"][role] = {}

        for split_name, split_df in splits.items():
            X_split = prepare.prepare_features(split_df, feature_columns, categories=categories)
            y_split = split_df["TARGET"]
            y_score = model.predict_proba(X_split)[:, 1]

            results["metrics"][role][split_name] = compute_metrics(
                y_split, y_score, config["evaluation"]
            )
            results["slice_metrics"][role][split_name] = compute_slice_metrics(
                split_df, y_split, y_score, config["evaluation"]
            )
            if split_name in FIGURE_SPLITS:
                results["scores"][role][split_name] = (y_split, y_score)

        explain_split = splits.get("test", train_df)
        X_explain = prepare.prepare_features(explain_split, feature_columns, categories=categories)
        results["reason_codes"][role] = compute_reason_codes(model, model_type, X_explain)

    results["categories"] = categories
    results["splits"] = splits
    return results


def _print_report(results: dict, config: dict) -> None:
    for role in ("champion", "challenger"):
        model_type = config["modelling"][role]
        print(f"\n=== {role} ({model_type}) ===")
        for split_name, metrics in results["metrics"][role].items():
            print(
                f"  {split_name:>10}: PR-AUC={metrics['pr_auc']:.4f}  "
                f"ROC-AUC={metrics['roc_auc']:.4f}  "
                f"recall@FPR={metrics['recall_at_target_fpr']:.4f}  "
                f"alert_vol={metrics['alert_volume_fraction']:.4f}  "
                f"expected_cost={metrics['expected_cost']:.1f}"
            )
        for split_name, slice_result in results["slice_metrics"][role].items():
            for column, values in slice_result["slices"].items():
                flagged = [v for v, m in values.items() if m["within_tolerance"] is False]
                if flagged:
                    print(f"  {split_name:>10}: {column} outside tolerance for: {flagged}")


def main(domain: str = "credit") -> None:
    mlops_root = Path(__file__).resolve().parents[3]
    config_path = mlops_root / "configs" / f"{domain}.yaml"
    with open(config_path) as f:
        config = yaml.safe_load(f)

    data_root = Path(os.environ["BANKML_DATA_ROOT"])
    features_path = data_root / "processed" / domain / "features.parquet"
    features_df = pd.read_parquet(features_path)

    results = train_and_evaluate(features_df, config, domain)
    _print_report(results, config)

    for role in ("champion", "challenger"):
        model_type = config["modelling"][role]
        model_card = generate_model_card(
            domain, role, model_type, results["metrics"][role], results["slice_metrics"][role]
        )
        run_id = log_run(
            domain,
            role,
            model_type,
            results["models"][role],
            results["metrics"][role],
            results["slice_metrics"][role],
            results["reason_codes"][role],
            model_card,
            mlops_root,
            config["evaluation"],
            categories=results["categories"],
            reference=features_df[features_df["SPLIT"] == "train"],
            scores=results["scores"][role],
            datasets=results["splits"],
            features_path=features_path,
        )
        print(f"\nLogged {role} to MLflow run {run_id}")

        if role == "champion":
            gate_result = evaluate_gate(
                results["metrics"][role]["test"],
                results["slice_metrics"][role]["test"],
                results["reason_codes"][role],
                model_card,
                config,
            )
            # On the run, pass or fail, so a failed champion still says why, and
            # `bankml.registry.promote --run-id` can find the reasons if it is overridden.
            client = mlflow.MlflowClient()
            client.set_tag(run_id, "gate", "passed" if gate_result.passed else "failed")
            client.set_tag(run_id, "gate_reasons", json.dumps(gate_result.reasons))
            if gate_result.passed:
                version, decision = register_and_promote(
                    run_id,
                    f"{domain}-champion",
                    role,
                    model_type,
                    results["metrics"][role]["test"],
                    tags={
                        "run_id": run_id,
                        "git_sha": git_sha(),
                        "dvc_data_version": dvc_data_version(mlops_root),
                    },
                    max_pr_auc_regression=config["evaluation"]["gate"]["max_pr_auc_regression"],
                )
                outcome = "promoted to production" if decision.promote else "left as candidate"
                print(f"Gate PASSED — registered {domain}-champion v{version}, {outcome}")
                print(f"  {decision.reason}")
            else:
                print(f"Gate FAILED — not promoted. Reasons: {gate_result.reasons}")
                print(f"  Run {run_id} is tagged gate=failed. Overriding it is a written decision:")
                print(f"  python -m bankml.registry.promote --domain {domain} --run-id {run_id} \\")
                print('    --reason "<why, and the ADR that records it>"')


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--domain", default="credit")
    args = parser.parse_args()
    main(domain=args.domain)
