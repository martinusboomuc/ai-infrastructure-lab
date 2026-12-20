# ADR-0029: Plain-language explanations of a decision, drafted by a model and checked in code

**Status:** Accepted
**Date:** 2026-12-20

## Context

`/predict/credit` and `/predict/fraud` return a decision with its top five SHAP reason codes
(`evaluation/explain.py`): feature names and signed contributions. A reviewer has to know what
`EXT_SOURCE_2` or `AMT_DEVIATION_FROM_CC_CATEGORY_AVG` means before the list says anything.

The AI layer roadmap (`docs/roadmap/ai-layer.md`, Task 3) asks for an explanation in plain
language from the Foundry chat model, with three requirements:

- the explanation names only the features it was given, enforced in code, not only asked for in
  the prompt;
- it is a draft until a person approves or rejects it, and the outcome is stored;
- tokens, latency and model version are logged per call.

The chat deployment is `gpt-4.1-mini` GlobalStandard, so a prompt may be processed outside the EU
(lab ADR-0008). Only what the task needs may be sent.

## Decision

1. **`POST /explain/{domain}` on the serving API**, behind the same API keys. Its body is what
   `/predict/{domain}` returned: `request_id`, `model_version`, `decision` and `reason_codes`.
   The API reaches Foundry with its managed identity (`Cognitive Services OpenAI User` on the
   account), and answers 503 while `FOUNDRY_OPENAI_ENDPOINT` is unset.
2. **The model receives the decision and, for each reason code, a description and a direction.
   Nothing else.**
   - No feature values, no score, no applicant or transaction fields, no identifiers. The
     explanation says which factors moved the decision and which way, not by how much.
   - The direction comes from the sign of the SHAP value, computed in code: a positive value
     pushed the score towards `flag`.
   - The descriptions are a glossary per domain, in `configs/<domain>.yaml` under
     `explanations.features`. A reason code whose feature has no glossary entry is refused (422)
     before any model call: the model is never asked to guess what a column means.
3. **Structured output with a strict JSON schema built per request.** Each factor's `feature`
   is an enum of exactly the features given, so the schema itself cannot express another one.
4. **The same rules are checked again in code, and a draft that breaks any of them is
   rejected**, stored with the reason, and answered with 502:
   - every factor names a given feature, and every given feature appears exactly once;
   - each factor's direction matches the sign of its SHAP value;
   - no free text mentions a feature identifier of the domain that was not given, or a term in
     `explanations.forbidden_terms`. For Credit Risk this includes gender, which is excluded
     from the model as a fair-lending decision.

   The schema alone is not trusted: a provider change, a model version change or a bug in schema
   handling would otherwise pass straight to a reviewer.
5. **Every explanation is a draft.** `POST /explanations/{domain}/{explanation_id}/review` records
   `approved` or `rejected`, the reviewer and an optional note. Drafts, rejections by validation
   and reviews are appended to the `explanations` Blob container
   (`<domain>/YYYY-MM-DD.jsonl`), and to a local file, the same two sinks as the prediction log.
   The API's identity gets `Storage Blob Data Contributor` on that container only.
6. **Each call logs** deployment, model version as returned by the service, prompt and
   completion tokens, latency, and the validation outcome. Temperature is 0.

## Alternatives considered

**Explain inside `/predict`.**
- One call instead of two.
- It lost because every prediction, including replay traffic, would pay a model call, and a
  slow or failed explanation would delay or fail a decision that was already made.

**Read the decision back from the prediction log by `request_id`, instead of taking it in the
body.**
- The explanation would be bound to what was actually served.
- It lost for now because finding one record means listing and reading the day's blobs. The
  caller is an authenticated client, the request id is stored with the draft, and a person
  reviews every draft before it is used.

**Send the feature values too.**
- The explanation could say "the requested amount is high relative to income".
- It lost because values are the applicant's or cardholder's data, sent to a deployment that
  may process it outside the EU, and a number in free text cannot be checked against anything
  without the values. It can be revisited with an EU Data Zone chat deployment, which has no
  quota today (lab ADR-0008).

**Validate with a second model call ("judge").**
- It can catch wrong meaning, not only wrong names.
- It lost because it is non-deterministic, doubles cost and latency, and still needs the code
  checks underneath. The evaluation set in Task 7 measures meaning offline instead.

## Consequences

- **The explanation cannot invent a factor without being rejected**, and the test suite proves
  it with a fake model response that names one.
- **It can still describe a given factor badly.** The checks are on names, directions and
  forbidden terms, not on meaning. That is what the human review and Task 7's evaluation set
  are for.
- **The first real drafts invented values.** On 2026-12-20 both passed every check and still
  said "lower credit scores", "a shorter duration in the current job" and "the amount was high",
  none of which the model can know: a direction can come from a high value or a low one. The
  prompt now says so and forbids value words. A value claim is still not caught in code, so
  Task 7's evaluation set has to score it.
- **The glossary is part of the domain config.** A new feature needs an entry, or its decisions
  can no longer be explained; the 422 says which feature is missing.
- **A Foundry outage affects explanations only.** Predictions do not depend on it.
