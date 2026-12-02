# ADR-0028: Regularise the Fraud LightGBM's leaves, chosen on validation

**Status:** Accepted
**Date:** 2026-12-02

## Context

ADR-0024 promoted fraud-champion v1 over a failed gate and recorded that its SHAP reason codes
were in the hundreds, `amt` 818 for a score of 1e-6, with a base log-odds near -647. The model was
trained with LightGBM's default parameters.

A leaf's value is about -G / (H + lambda), the sum of gradients over the sum of hessians plus the
L2 penalty. With 0.6% positives, a leaf of almost only negatives that the model already scores
near zero has a hessian close to zero. The defaults allow that: `reg_lambda` is 0 and
`min_child_weight` is 0.001. Its value then explodes, and every later tree has to correct it.

Six settings were compared on 2026-12-02 on `docker-01`, trained on train and judged on
validation only (267,973 transactions). Test was not read.

| Setting | PR-AUC | ROC-AUC | Recall at 1% FPR | Largest leaf | Largest SHAP | Worst category, ROC-AUC |
| --- | --- | --- | --- | --- | --- | --- |
| Defaults (v1) | 0.779 | 0.967 | 0.944 | 64,545 | 41,558 | travel, 0.888 |
| `reg_lambda` 1, `min_child_weight` 1 | 0.967 | 0.9995 | 0.990 | 9.7 | 13.3 | misc_pos, 0.992 |
| `reg_lambda` 5, `min_child_weight` 1 | 0.971 | 0.9996 | 0.990 | 6.4 | 10.7 | misc_pos, 0.996 |
| `reg_lambda` 10, `min_child_weight` 5 | 0.971 | 0.9996 | 0.990 | 5.3 | 9.5 | misc_pos, 0.996 |
| `reg_lambda` 5, `min_child_weight` 1, rate 0.05, 300 trees | 0.975 | 0.9996 | 0.991 | 5.2 | 8.6 | food_dining, 0.994 |
| `reg_lambda` 5, `min_child_weight` 1, `min_child_samples` 100 | 0.971 | 0.9995 | 0.988 | 6.4 | 10.5 | food_dining, 0.994 |

The degenerate leaves were not only an explanation problem. They cost ranking quality, and the
category slices that failed v1's gate (ADR-0024) were where it showed most.

## Decision

1. **Fraud's LightGBM uses `reg_lambda: 5.0` and `min_child_weight: 1.0`,** set in
   `configs/fraud.yaml` under `modelling.lightgbm` and passed to `LGBMClassifier` over its
   defaults. Credit Risk's LightGBM challenger is unchanged.
2. **The smallest change that fixes the leaves.** Every regularised setting lands within 0.008
   PR-AUC of the others on validation. The slower learning rate is 0.004 better and takes three
   times as long; that difference is too small to choose on, from one validation period.
3. **The feature stages depend on the config keys they read, not the whole file.** `dvc.yaml`
   declares `raw_data`, `split`, `label.as_of`, `label.maturity_days` (and `synthetic_anchor` for
   Credit Risk) as DVC params. Before this, editing a model, evaluation or monitoring setting
   marked the features as changed, and both stages already showed as stale for that reason. The
   dates in both configs are quoted, because DVC cannot record a YAML date.
   - pandas reads a quoted date at microsecond resolution and a YAML date at second resolution,
     which moved every synthetic `APPLICATION_DATE` (ADR-0008) by a fraction of a second.
     `compute_application_dates` now pins the anchor to whole seconds.
   - Rebuilt with `dvc repro`, both feature files have the same md5 as before
     (`e87e2c44` for Credit Risk, `6cd17d9a` for Fraud), so no model is affected.
4. **Retrain and let the normal gate and promotion rule decide** (ADR-0019, ADR-0020). No
   override is planned.

## Alternatives considered

**Tune on a larger grid, or with a search library.**
- It lost because the problem was a numerical defect, not missing tuning. A wider search judged on
  one validation period would mostly fit noise between settings that are already within 0.008.

**Keep the defaults and clip SHAP values for display.**
- It lost because it hides the defect and keeps the 0.19 PR-AUC lost to it.

**`scale_pos_weight` or `is_unbalance`.**
- It lost because it rescales the probabilities that the alert budget and the logged scores rely
  on, and it does not bound a leaf whose hessian is close to zero.

**Early stopping on validation.**
- It lost for now because validation is what the setting was chosen on, and early stopping on it
  would leave no untouched period apart from test.

## Consequences

- **The next Fraud training run should register a much stronger candidate.** At validation's
  numbers it would pass the 0.005 PR-AUC rule against v1 and be promoted to production, and its
  reason codes would be on the log-odds scale.
- **Drift and performance restart for the new version.** Drift needs 500 of its predictions, about
  one day of replay; performance needs 25 frauds with outcomes after the 7-day delay, about two
  weeks.
- **A setting chosen on 2020-03 to 2020-06 is trusted for 2020-07 to 2020-12.** The test result of
  the retrained model is the check.
- **Editing a config key the feature pipeline reads still needs `dvc repro`;** editing any other
  key no longer does.
