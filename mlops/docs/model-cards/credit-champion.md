# Model Card: credit — champion (scorecard)

**Registered model:** `credit-champion` version 3, alias `production`
**MLflow run:** `743167acc0054e6bba0b398b88bedd39`
**Exported:** 2026-12-20 with `python -m bankml.registry.export_model_cards`. MLflow holds the original; this copy is replaced after each promotion.

## Metrics by split

| Split | PR-AUC | ROC-AUC | Recall @ target FPR | Alert volume | Expected cost |
|---|---|---|---|---|---|
| train | 0.2263 | 0.7455 | 0.2330 | 0.1000 | 115912.0 |
| validation | 0.2209 | 0.7454 | 0.2348 | 0.1000 | 31828.0 |
| test | 0.2236 | 0.7469 | 0.2409 | 0.1000 | 20173.0 |

## Slice metrics

The tolerance applies to the drop in ROC-AUC against overall (ADR-0020). PR-AUC is shown with each slice's positive rate, because it moves with the base rate.

### train
- CODE_GENDER='M' (n=63124, positive rate 0.102): ROC-AUC=0.7355, PR-AUC=0.2470 — pass
- CODE_GENDER='F' (n=121177, positive rate 0.070): ROC-AUC=0.7462, PR-AUC=0.2122 — pass
- CODE_GENDER='XNA' (n=3, positive rate 0.000): ROC-AUC=N/A, PR-AUC=N/A — N/A (single class)
- NAME_EDUCATION_TYPE='Secondary / secondary special' (n=130909, positive rate 0.090): ROC-AUC=0.7409, PR-AUC=0.2399 — pass
- NAME_EDUCATION_TYPE='Higher education' (n=44927, positive rate 0.054): ROC-AUC=0.7383, PR-AUC=0.1615 — pass
- NAME_EDUCATION_TYPE='Incomplete higher' (n=6113, positive rate 0.083): ROC-AUC=0.7251, PR-AUC=0.2059 — pass
- NAME_EDUCATION_TYPE='Lower secondary' (n=2256, positive rate 0.109): ROC-AUC=0.7192, PR-AUC=0.2541 — pass
- NAME_EDUCATION_TYPE='Academic degree' (n=99, positive rate 0.030): ROC-AUC=0.8090, PR-AUC=0.1087 — pass
### validation
- CODE_GENDER='F' (n=33868, positive rate 0.068): ROC-AUC=0.7431, PR-AUC=0.2004 — pass
- CODE_GENDER='M' (n=17440, positive rate 0.103): ROC-AUC=0.7397, PR-AUC=0.2510 — pass
- NAME_EDUCATION_TYPE='Higher education' (n=12354, positive rate 0.055): ROC-AUC=0.7435, PR-AUC=0.1759 — pass
- NAME_EDUCATION_TYPE='Secondary / secondary special' (n=36590, positive rate 0.088): ROC-AUC=0.7406, PR-AUC=0.2328 — pass
- NAME_EDUCATION_TYPE='Incomplete higher' (n=1722, positive rate 0.084): ROC-AUC=0.6935, PR-AUC=0.1614 — FAIL
- NAME_EDUCATION_TYPE='Lower secondary' (n=619, positive rate 0.107): ROC-AUC=0.7486, PR-AUC=0.3339 — pass
- NAME_EDUCATION_TYPE='Academic degree' (n=23, positive rate 0.000): ROC-AUC=N/A, PR-AUC=N/A — N/A (single class)
### test
- CODE_GENDER='F' (n=21608, positive rate 0.070): ROC-AUC=0.7475, PR-AUC=0.2122 — pass
- CODE_GENDER='M' (n=11135, positive rate 0.097): ROC-AUC=0.7374, PR-AUC=0.2412 — pass
- NAME_EDUCATION_TYPE='Secondary / secondary special' (n=23139, positive rate 0.088): ROC-AUC=0.7399, PR-AUC=0.2391 — pass
- NAME_EDUCATION_TYPE='Higher education' (n=8053, positive rate 0.051): ROC-AUC=0.7399, PR-AUC=0.1358 — pass
- NAME_EDUCATION_TYPE='Incomplete higher' (n=1089, positive rate 0.089): ROC-AUC=0.7582, PR-AUC=0.2382 — pass
- NAME_EDUCATION_TYPE='Lower secondary' (n=443, positive rate 0.104): ROC-AUC=0.7381, PR-AUC=0.3066 — pass
- NAME_EDUCATION_TYPE='Academic degree' (n=19, positive rate 0.000): ROC-AUC=N/A, PR-AUC=N/A — N/A (single class)

## Known limitations

- Cost and slice-tolerance parameters are illustrative for a portfolio project, not a real bank's calibrated risk appetite.
- Dates in this pipeline are synthetic (ADR-0008) — Home Credit's raw data carries no real application dates.
- Reason codes are computed on a sample, not every prediction — see `src/bankml/evaluation/explain.py`.
