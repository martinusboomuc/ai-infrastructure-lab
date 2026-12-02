import numpy as np
import pandas as pd

from bankml.training.gbm import fit_lightgbm


def test_fit_lightgbm_returns_working_predict_proba():
    rng = np.random.default_rng(0)
    n = 200
    x1 = rng.normal(size=n)
    y = (x1 > 0).astype(int)
    X = pd.DataFrame({"x1": x1})

    model = fit_lightgbm(X, pd.Series(y))
    proba = model.predict_proba(X)

    assert proba.shape == (n, 2)
    assert np.allclose(proba.sum(axis=1), 1.0)


def test_handles_categorical_columns_and_missing_values_natively():
    rng = np.random.default_rng(1)
    n = 100
    x1 = rng.normal(size=n)
    x1[::10] = np.nan  # every 10th value missing
    y = (x1 > 0).astype(int)
    cat = pd.Series(rng.choice(["a", "b", "c"], size=n)).astype("category")
    X = pd.DataFrame({"x1": x1, "cat": cat})

    model = fit_lightgbm(X, pd.Series(y))
    proba = model.predict_proba(X)

    assert proba.shape == (n, 2)


def test_params_from_config_override_the_defaults():
    rng = np.random.default_rng(2)
    X = pd.DataFrame({"x1": rng.normal(size=100)})
    y = pd.Series((X["x1"] > 0).astype(int))

    model = fit_lightgbm(X, y, {"reg_lambda": 5.0, "min_child_weight": 1.0})

    assert model.get_params()["reg_lambda"] == 5.0
    assert model.get_params()["min_child_weight"] == 1.0
    assert model.get_params()["random_state"] == 42


def test_leaf_regularisation_keeps_rare_positive_leaves_bounded():
    # A few positives among many negatives, as in Fraud: without regularisation, leaves of only
    # negatives take values far beyond any meaningful log-odds (ADR-0028).
    rng = np.random.default_rng(3)
    n = 5_000
    X = pd.DataFrame({"x1": rng.normal(size=n), "x2": rng.normal(size=n)})
    y = pd.Series(((X["x1"] > 2.3) & (X["x2"] > 0)).astype(int))

    def max_leaf(model):
        def walk(node):
            if "leaf_value" in node:
                yield abs(node["leaf_value"])
            else:
                yield from walk(node["left_child"])
                yield from walk(node["right_child"])

        return max(
            v
            for tree in model.booster_.dump_model()["tree_info"]
            for v in walk(tree["tree_structure"])
        )

    regularised = fit_lightgbm(X, y, {"reg_lambda": 5.0, "min_child_weight": 1.0})

    assert max_leaf(fit_lightgbm(X, y)) > 1_000
    assert max_leaf(regularised) < 20
