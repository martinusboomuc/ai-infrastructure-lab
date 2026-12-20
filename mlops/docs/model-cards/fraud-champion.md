# Model Card: fraud — champion (lightgbm)

**Registered model:** `fraud-champion` version 3, alias `production`
**MLflow run:** `6c92349160e74222957571aff74e44ab`
**Exported:** 2026-12-20 with `python -m bankml.registry.export_model_cards`. MLflow holds the original; this copy is replaced after each promotion.

## Metrics by split

| Split | PR-AUC | ROC-AUC | Recall @ target FPR | Alert volume | Expected cost |
|---|---|---|---|---|---|
| train | 0.9841 | 0.9998 | 0.9973 | 0.0100 | 6849.0 |
| validation | 0.9712 | 0.9996 | 0.9901 | 0.0100 | 2537.0 |
| test | 0.9502 | 0.9990 | 0.9851 | 0.0100 | 5070.0 |

## Slice metrics

The tolerance applies to the drop in ROC-AUC against overall (ADR-0020). PR-AUC is shown with each slice's positive rate, because it moves with the base rate.

### train
- category='misc_net' (n=49873, positive rate 0.015): ROC-AUC=0.9999, PR-AUC=0.9910 — pass
- category='grocery_pos' (n=97474, positive rate 0.014): ROC-AUC=1.0000, PR-AUC=1.0000 — pass
- category='entertainment' (n=74334, positive rate 0.002): ROC-AUC=1.0000, PR-AUC=0.9935 — pass
- category='gas_transport' (n=103948, positive rate 0.005): ROC-AUC=1.0000, PR-AUC=0.9996 — pass
- category='misc_pos' (n=63039, positive rate 0.003): ROC-AUC=0.9988, PR-AUC=0.8691 — pass
- category='grocery_net' (n=35906, positive rate 0.003): ROC-AUC=0.9990, PR-AUC=0.8663 — pass
- category='shopping_net' (n=77089, positive rate 0.018): ROC-AUC=0.9999, PR-AUC=0.9926 — pass
- category='shopping_pos' (n=92235, positive rate 0.007): ROC-AUC=0.9998, PR-AUC=0.9834 — pass
- category='food_dining' (n=72436, positive rate 0.002): ROC-AUC=0.9992, PR-AUC=0.8622 — pass
- category='personal_care' (n=71915, positive rate 0.002): ROC-AUC=0.9993, PR-AUC=0.9218 — pass
- category='health_fitness' (n=67796, positive rate 0.002): ROC-AUC=0.9995, PR-AUC=0.8892 — pass
- category='travel' (n=32086, positive rate 0.003): ROC-AUC=0.9991, PR-AUC=0.8993 — pass
- category='kids_pets' (n=89336, positive rate 0.002): ROC-AUC=0.9993, PR-AUC=0.9081 — pass
- category='home' (n=97376, positive rate 0.002): ROC-AUC=0.9998, PR-AUC=0.9438 — pass
### validation
- category='shopping_net' (n=20161, positive rate 0.017): ROC-AUC=0.9998, PR-AUC=0.9889 — pass
- category='shopping_pos' (n=24109, positive rate 0.007): ROC-AUC=0.9996, PR-AUC=0.9693 — pass
- category='grocery_pos' (n=25532, positive rate 0.014): ROC-AUC=1.0000, PR-AUC=0.9994 — pass
- category='food_dining' (n=18881, positive rate 0.002): ROC-AUC=0.9961, PR-AUC=0.7014 — pass
- category='gas_transport' (n=27111, positive rate 0.004): ROC-AUC=1.0000, PR-AUC=0.9975 — pass
- category='misc_pos' (n=16458, positive rate 0.003): ROC-AUC=0.9956, PR-AUC=0.8550 — pass
- category='grocery_net' (n=9443, positive rate 0.003): ROC-AUC=0.9996, PR-AUC=0.8970 — pass
- category='misc_net' (n=13139, positive rate 0.014): ROC-AUC=0.9997, PR-AUC=0.9824 — pass
- category='entertainment' (n=19443, positive rate 0.002): ROC-AUC=0.9999, PR-AUC=0.9825 — pass
- category='kids_pets' (n=23395, positive rate 0.002): ROC-AUC=0.9983, PR-AUC=0.8228 — pass
- category='home' (n=25412, positive rate 0.002): ROC-AUC=0.9999, PR-AUC=0.9635 — pass
- category='personal_care' (n=18697, positive rate 0.003): ROC-AUC=0.9976, PR-AUC=0.8420 — pass
- category='health_fitness' (n=17832, positive rate 0.002): ROC-AUC=0.9990, PR-AUC=0.8561 — pass
- category='travel' (n=8360, positive rate 0.002): ROC-AUC=0.9977, PR-AUC=0.7140 — pass
### test
- category='gas_transport' (n=50396, positive rate 0.003): ROC-AUC=1.0000, PR-AUC=0.9933 — pass
- category='grocery_pos' (n=46924, positive rate 0.010): ROC-AUC=1.0000, PR-AUC=0.9994 — pass
- category='shopping_pos' (n=44189, positive rate 0.005): ROC-AUC=0.9995, PR-AUC=0.9305 — pass
- category='grocery_net' (n=17249, positive rate 0.002): ROC-AUC=0.9996, PR-AUC=0.8856 — pass
- category='shopping_net' (n=37054, positive rate 0.013): ROC-AUC=0.9997, PR-AUC=0.9837 — pass
- category='food_dining' (n=34873, positive rate 0.001): ROC-AUC=0.9960, PR-AUC=0.6572 — pass
- category='misc_net' (n=24446, positive rate 0.010): ROC-AUC=0.9995, PR-AUC=0.9571 — pass
- category='misc_pos' (n=30728, positive rate 0.002): ROC-AUC=0.9948, PR-AUC=0.7701 — pass
- category='entertainment' (n=35639, positive rate 0.002): ROC-AUC=0.9999, PR-AUC=0.9551 — pass
- category='travel' (n=15488, positive rate 0.002): ROC-AUC=0.9587, PR-AUC=0.6949 — pass
- category='health_fitness' (n=32520, positive rate 0.001): ROC-AUC=0.9946, PR-AUC=0.8797 — pass
- category='personal_care' (n=34810, positive rate 0.002): ROC-AUC=0.9887, PR-AUC=0.7557 — pass
- category='kids_pets' (n=43133, positive rate 0.001): ROC-AUC=0.9982, PR-AUC=0.8095 — pass
- category='home' (n=46526, positive rate 0.001): ROC-AUC=0.9999, PR-AUC=0.9208 — pass

## Known limitations

- Cost and slice-tolerance parameters are illustrative for a portfolio project, not a real bank's calibrated risk appetite.
- Dates in this pipeline are synthetic (ADR-0008) — Home Credit's raw data carries no real application dates.
- Reason codes are computed on a sample, not every prediction — see `src/bankml/evaluation/explain.py`.
