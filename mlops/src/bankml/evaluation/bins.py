"""How each range of a scorecard's features moves its estimate, as plain data.

The bins exist only inside the saved model, and reading them there means unpickling it with
optbinning installed. Training logs them next to the run's other evidence instead, so Nexus can
show them without either. The file holds aggregates over the training rows and nothing about one
applicant.

The effect of a bin is the reason code serving would give for it: the coefficient times the
distance from the training population's mean WoE (`ScorecardModel.reference_woe`). It is read by
passing one value of each bin through the model's own transform, not from the binning table: for a
missing value the table reports the WoE it observed, while the transform uses 0.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Any

import pandas as pd

if TYPE_CHECKING:
    from bankml.training.scorecard import ScorecardModel

FEATURE_BINS_FILE = "feature_bins.json"


def _ranges(variable) -> list[tuple[dict[str, Any], Any]]:
    """Each bin in the binning table's order, with one value that falls in it."""
    if variable.dtype == "categorical":
        return [({"values": [str(v) for v in group]}, group[0]) for group in variable.splits]
    edges = [float(edge) for edge in variable.splits]
    starts, ends = [None, *edges], [*edges, None]
    # A bin includes its lower edge. The first has none, so anything under its upper edge will do.
    values = [edges[0] - 1 if edges else 0.0, *edges]
    return [
        ({"from": start, "to": end}, value)
        for start, end, value in zip(starts, ends, values, strict=True)
    ]


def scorecard_bins(model: ScorecardModel) -> dict[str, Any]:
    """`{features: {name: {iv, coefficient, bins: [{from, to | values | missing, share,
    positive_rate, woe, effect}]}}}`, over the training rows."""
    names = list(model.reference_woe.columns)
    bins: dict[str, list[dict[str, Any]]] = {}
    probes: dict[str, list[Any]] = {}
    iv: dict[str, float] = {}
    for name in names:
        variable = model.binning_process.get_binned_variable(name)
        table = variable.binning_table.build()
        iv[name] = float(table.loc["Totals", "IV"])
        ranges = _ranges(variable)
        rows = list(zip(ranges, table.iloc[: len(ranges)].to_dict("records"), strict=True))
        # After the bins come "Special", "Missing" and the totals.
        missing = table.iloc[len(ranges) + 1].to_dict()
        if missing["Count"] > 0:
            rows.append((({"missing": True}, None), missing))
        bins[name] = [
            {
                **where,
                "share": float(row["Count (%)"]),
                # Not the table's "Event rate", which is 0 for a bin where every row is positive.
                "positive_rate": float(row["Event"] / row["Count"]),
            }
            for (where, _), row in rows
        ]
        probes[name] = [value for (_, value), _ in rows]

    longest = max(len(values) for values in probes.values())
    frame = pd.DataFrame(
        {name: values + values[:1] * (longest - len(values)) for name, values in probes.items()}
    )
    woe = model.binning_process.transform(frame)

    features = {}
    for name, coefficient in zip(names, model.logistic_regression.coef_[0], strict=True):
        mean = float(model.reference_woe[name].iloc[0])
        for found, value in zip(bins[name], woe[name], strict=False):
            found["woe"] = float(value)
            found["effect"] = float(coefficient) * (float(value) - mean)
        features[name] = {
            "iv": iv[name],
            "coefficient": float(coefficient),
            "bins": bins[name],
        }
    if not all(math.isfinite(b["effect"]) for f in features.values() for b in f["bins"]):
        raise ValueError("a bin has no finite effect")
    return {"features": features}
