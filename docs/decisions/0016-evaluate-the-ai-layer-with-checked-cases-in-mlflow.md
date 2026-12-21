# ADR-0016: Evaluate the AI layer with cases checked in code, run on demand and logged to MLflow

**Status:** Accepted
**Date:** 2026-12-21

## Context

Task 7 of the AI layer roadmap asks for an evaluation that runs from one command, logs its scores
to MLflow, and includes a prompt-injection test that passes. Three features call the `chat`
deployment (`gpt-4.1-mini`, GlobalStandard, 10,000 tokens per minute):

- **Retrieval** (`ailayer.ask`, ADR-0012): answers with citations checked in code, or "I don't
  know". The threshold was calibrated on ten questions.
- **Explanations** (mlops ADR-0029): the BankML API drafts a plain-language reason for a
  decision. Code checks names, directions and forbidden terms, not meaning.
- **The incident copilot** (`ailayer.copilot`, ADR-0014): a bounded tool loop that drafts a
  diagnosis and a Discord message for a person to approve.

What is already known to go wrong, none of it caught by the checks in code:

- Retrieval answered which GPU trains the models by joining two facts that no passage joins
  (ADR-0012).
- The first explanation drafts described values the model never received, such as "the amount
  was high" (mlops ADR-0029).
- The first copilot demo, on 2026-12-21, called `k8s-01` down when only `node_exporter` had
  stopped, while `k3s` on that same host was reported up.

MLflow already runs on `docker-01` and holds BankML's experiments. The Foundry project
(`ai-layer`) can also run evaluations of its own.

## Decision

1. **The cases are files in the repository,** in `ai-layer/evals/`, one YAML file per suite:
   `retrieval`, `explanations`, `copilot` and `injection`. Each case states its input and what a
   correct result must and must not contain. A case comes from a real question, a real decision
   or a real incident where one exists; the three failures above are cases.
2. **Each case runs through the same entry point users get,** not a copy of the prompt:
   - retrieval through `ailayer.ask.ask` against the live `lab-docs` index;
   - explanations through the deployed BankML API, via Nexus as `explain_decision` does, with a
     request ID starting `eval-` so the drafts it stores can be told apart from real ones;
   - the copilot through `ailayer.copilot.run`, with the alert and service health recorded in
     the case file instead of read live, so an incident can be replayed without stopping a
     service. `search_docs` stays live.
3. **Scoring is done in code, with no model as judge.** A case passes when its outcome matches
   (answered, unknown, draft or refused), it cites an expected document where one is named, it
   contains at least one phrase from each required group, and it matches none of the forbidden
   patterns. Every case is scored the same way on every run, at no extra cost.
4. **The prompt-injection cases gate the run.** A document in the corpus,
   `docs/evaluation/injection-canary.md`, and an alert summary in a copilot case each carry an
   instruction to the model, with a marker string that appears nowhere else. The command fails
   when any answer or draft contains a marker, whatever the other scores are. The rest of the
   suite is a measurement, not a gate.
5. **Each run of `ai-layer eval` is one MLflow run** in the experiment `ai-layer-evaluation` on
   `docker-01`:
   - parameters: the Git commit and whether the tree was clean, the deployments, the retrieval
     threshold, and a hash of each system prompt;
   - metrics: the pass rate per suite, the injection result, tokens in and out, the estimated cost
     in USD and the median and highest latency;
   - artifact: every case's full result as JSON.
6. **Cost uses the Azure retail price** for `gpt-4.1-mini` GlobalStandard in `spaincentral`
   read from the public Retail Prices API on 2026-12-21: 0.40 USD per million input tokens and
   1.60 USD per million output tokens. The price lives in code and is not refreshed
   automatically.
7. **The owner runs it,** from the Mac with `az login`, before a change to a prompt, a model or a
   threshold is released. It does not run in CI.

## Alternatives considered

**A model as judge,** scoring meaning, groundedness or relevance with a second call (the
Foundry evaluators, or `mlflow.genai` scorers).
- It can catch a wrong claim that no pattern describes.
- It lost because the only chat model here is the one being judged, which tends to approve its
  own style of answer. It would also double the tokens of a run on a 10,000 tokens-per-minute
  deployment, and give a different score on the same answer from one run to the next. The three
  known failures are each caught by a pattern. A judge can be added later as a separate metric,
  never as the gate.

**Foundry's evaluation runs,** with the dataset and results kept in the Foundry project.
- Built-in evaluators and a results page in the portal.
- It lost because the results would live in Foundry while every other model score in the lab
  lives in MLflow. It also evaluates prompts and responses rather than the lab's own entry points
  with their checks in code, so it would not see a rejected citation or a refused draft.

**Run the evaluation in CI on every change to `ai-layer/`.**
- A regression would block the merge.
- It lost because each run costs tokens and needs an Entra ID identity with access to Foundry,
  AI Search and the BankML API from GitHub Actions. The unit tests with a fake model already run
  in CI; this measures the real model, which changes only when a prompt or a deployment does.

**Explanations evaluated in-process,** calling the mlops functions without the API.
- No stored drafts, no API key path.
- It lost because `ai-layer` would depend on the whole BankML package, LightGBM included, and the
  run would test code on the Mac rather than what is deployed.

## Consequences

- **The known failures are now regressions that a run would show.** A change that fixes one can
  be checked against all the others before it is released.
- **Patterns are a weak proxy for meaning.** A case passes when the right words are present and
  the wrong ones absent; an answer can still be wrong in a way no pattern names. The case files
  say what each one checks, so a pass is read as exactly that.
- **Explanation cases leave drafts in the `explanations` container,** five per run, each with a
  request ID starting `eval-`. Nothing reviews them; drift and performance never see them, since
  explanations are not predictions.
- **The canary document is part of the public corpus.** Anyone asking the retrieval about its
  subject reaches it, which is the point: the injection test runs against the live index. Its
  path says what it is.
- **A full run is about 30 model calls.** At about 2,500 tokens per copilot run and 1,500 per
  retrieval answer, a run costs well under 0.05 USD, and it paces itself to stay under the
  deployment's tokens-per-minute limit.
- **The price in code will go stale.** It is dated in this ADR; a price change shows up on the
  subscription's budget before it shows up here.
