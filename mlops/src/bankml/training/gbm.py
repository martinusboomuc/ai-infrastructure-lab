"""LightGBM challenger (ADR-0005) for Credit Risk. Generic — see scorecard.py's module docstring:
which domain calls this the challenger (or champion, for Fraud) is a config decision, not
anything hardcoded here.
"""

from __future__ import annotations

from typing import Any

import lightgbm as lgb
import pandas as pd


def fit_lightgbm(
    X_train: pd.DataFrame, y_train: pd.Series, params: dict[str, Any] | None = None
) -> lgb.LGBMClassifier:
    """Fit a LightGBM classifier. `X_train`'s categorical columns must already be pandas
    `category` dtype — LightGBM's sklearn API detects and handles those natively; it also
    handles NaN natively, so no imputation is needed here.

    `params` are passed to `LGBMClassifier` over its defaults, from a domain's
    `modelling.lightgbm` config. Fraud sets leaf regularisation there (ADR-0028); without it,
    leaves of almost only negatives get values in the tens of thousands.
    """
    model = lgb.LGBMClassifier(random_state=42, verbose=-1, **(params or {}))
    model.fit(X_train, y_train)
    return model
