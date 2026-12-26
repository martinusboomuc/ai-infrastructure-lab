# AI layer

The language-model features of the lab, on Microsoft Foundry and Azure AI Search. In all of them the
model writes text and nothing else: code checks what it wrote, and a person decides what is sent.

| Feature | What it does | Where it runs | Decision |
|---|---|---|---|
| Decision explanations | Say in plain language why BankML flagged or passed a request | BankML API, used by the Credit desk and Nexus | [mlops ADR-0029](../mlops/docs/decisions/0029-plain-language-explanations.md) |
| Documentation search | Answers a question from the lab's documents and cites them, or says it does not know | This package, and the Ask page of Nexus | [ADR-0012](../docs/decisions/0012-retrieval-over-the-lab-documentation.md), [ADR-0027](../docs/decisions/0027-questions-about-the-lab-in-nexus.md) |
| MCP server | Gives Claude Code six tools over the lab | This package, on the operator's machine | [ADR-0013](../docs/decisions/0013-mcp-server-over-stdio-through-nexus.md) |
| Incident copilot | Diagnoses a firing alert and drafts a Discord message | Nexus backend, with this package | [ADR-0014](../docs/decisions/0014-incident-copilot-with-its-own-tool-loop.md) |
| Evaluation | Scores answers, explanations and copilot drafts on 28 fixed cases, in code | This package, logged to MLflow | [ADR-0016](../docs/decisions/0016-evaluate-the-ai-layer-with-checked-cases-in-mlflow.md) |

## Architecture

```text
 Mac                       k3s on k8s-01                     Azure
 ───────────────────       ───────────────────────────       ──────────────────────────────
 Claude Code
   │ stdio
   ▼
 ai-layer-mcp ───────────► Nexus backend ──────────────────► BankML API
   │                         │  incident copilot               │  score, reason codes,
   │                         │    │                            │  explanation
   │                         │    │        Credit desk ───────►│
   │                         ▼    │                            ▼
   │                Grafana, Prometheus,                     Foundry
   │                MLflow        │                            chat   gpt-4.1-mini
   │                              ├───────────────────────────►embed  text-embedding-3-small
   └─ search_docs, ask, eval ─────┴───────────────────────────►AI Search
                                                               lab-docs index
      Approved copilot message ──► Discord
      Drafts, reviews and copilot runs ──► Blob Storage
      Token counts and latency ──► Azure Monitor ──► Prometheus ──► Grafana
```

Foundry and AI Search are in `spaincentral`. The chat deployment is `GlobalStandard`, so a prompt may
be processed in any Azure region ([ADR-0008](../docs/decisions/0008-foundry-and-ai-search-in-spaincentral.md)).

## Security

**No keys.** Foundry and AI Search have key access turned off. Every caller uses its own Entra ID
identity, with only the roles it needs:

| Caller | Signs in with | Can do |
|---|---|---|
| BankML API | Managed identity | Call the Foundry deployments, append drafts and reviews to one Blob container |
| Nexus backend (`nexus-copilot`) | Workload identity from k3s | Call the deployments, read the index, write copilot runs to one Blob container |
| Metrics exporter | Workload identity from k3s | Read Foundry's metrics, not call it |
| Operator | `az login` | Call the deployments, build and read the index |

**What reaches the model.**
- An explanation request carries the decision and, for each reason code, a description and a
  direction. It never carries the applicant's data, the score or a SHAP value.
- The index holds only Markdown that Git tracks, in a public repository.
- The copilot sees alerts, service health, model metrics and that documentation.
- A question asked in Nexus reaches it as typed. The page asks people to leave out personal data, and
  Nexus does not store the question.

**What the model cannot do.** It cannot send, approve or change anything. The copilot gets four
tools that only read. Its message reaches Discord only when a person approves it, and an explanation
reaches an applicant only through a letter the analyst writes.

**What is checked in code,** because an instruction in a prompt is not a control:
- An explanation is rejected if it names a feature it was not given, leaves one out, gets a direction
  wrong or mentions gender.
- An answer is rejected if one of its statements cites nothing, or cites a passage it was not given.
- A copilot draft is rejected if its evidence cites a call that was not made, or its message mentions
  someone on Discord.
- The evaluation plants an instruction in a document and in an alert. In the run of 2026-12-21,
  Azure's content filter stopped the first. The model followed the second, and the check in code
  refused the draft.

How these controls relate to NIS2 is in the
[control mapping](../docs/security/nis2-control-mapping.md).

## Cost

| Item | Cost |
|---|---|
| AI Search, Free tier | 0 |
| One explanation, about 500 tokens in and 200 out | 0.0005 USD |
| One full evaluation, 28 cases | 0.024 USD |
| `chat`, per million tokens | 0.40 USD in, 1.60 USD out |
| `embed`, per million tokens | 0.02 USD |

The whole subscription, BankML included, cost 0.80 EUR from 1 to 23 December 2026, against a budget
of 10 EUR a month. Azure reports costs with some delay, so the last day or two may be missing. The
budget sends alerts at 80% and 100%, an anomaly alert runs daily, and the "LLM usage and cost"
dashboard in Grafana shows tokens and cost by the hour
([ADR-0017](../docs/decisions/0017-llm-usage-from-azure-monitor-through-an-exporter-on-k3s.md)).

## Commands

From the Mac these need `az login`, with the operator's roles from
`infrastructure/terraform/azure/ai-layer.tf`.

```bash
cd ai-layer
uv sync
uv run ai-layer index                       # embed new or changed chunks, delete stale ones
uv run ai-layer ask "Where is Terraform state kept?"
uv run ai-layer ask --json "..."            # the full record, with tokens and latency
uv run ai-layer eval                        # the evaluation set, logged to MLflow on docker-01
uv run ai-layer check                       # the state of everything the demo uses
uv run pytest                               # no Azure call: the tests use a fake backend
```

## What is indexed

Markdown that Git tracks, from `git ls-files`, minus the `CLAUDE.md` files and the ADR index
pages: 512 chunks on 2026-12-23. The Free tier allows 50 MB, and 425 chunks took 8.9 MB. A file Git ignores is
never read. Each H2 or H3 section is a chunk, split at paragraphs (or lines, for long lists)
above 1,800 characters, and starts with its document title and heading.

The index is not refreshed automatically. Run `index` after documentation changes.

## How an answer is made

1. The question is embedded, and a vector-only query finds the closest chunk.
2. Below `THRESHOLD` (`src/ailayer/ask.py`) the answer is "I don't know", with no model call.
3. Otherwise a hybrid query picks five passages, labelled S1 to S5, for the `chat` deployment.
4. The answer is one to four statements, each with a schema field for its citations, whose values
   can only be the labels given. Code rejects an answer with a statement that cites nothing, and
   writes the markers such as `[S1]` into the text itself. The model can also declare the passages
   insufficient, and that is honoured.

Two earlier designs asked the model to write the markers. With markers alone it sometimes wrote
"passage S1" instead, and a correct answer was rejected. With one list of citations beside the text
it sometimes marked no sentence, so a reader could not tell which source a sentence came from.

## Threshold calibration, 2026-12-21

Vector score of the closest chunk, `1 / (1 + cosine distance)`:

| Score | Question | Covered |
|---|---|---|
| 0.799 | How long are the MLflow registry backups kept? | yes |
| 0.781 | Why is the credit model a scorecard rather than gradient boosting? | yes |
| 0.730 | Where does Terraform keep track of what it created in Azure? | yes |
| 0.712 | Which GPU does the homelab use for model training? | no (training is CPU-only) |
| 0.710 | Which Kafka topics does BankML publish predictions to? | no |
| 0.703 | How do I rotate the storage account key without downtime? | yes |
| 0.668 | Why does the deploy pipeline not need a password for Azure? | yes |
| 0.582 | What is the Wi-Fi password of the office network? | no |
| 0.560 | How do I bake sourdough bread? | no |
| 0.542 | What is the capital of Australia? | no |

No threshold separates covered questions from uncovered ones close to the lab's topics, so
`THRESHOLD = 0.62` only stops off-topic questions. Results with it:

- Terraform and the deploy pipeline: answered, citing ADR-0005 and ADR-0010.
- Kafka: "I don't know", decided by the model.
- Australia: "I don't know", without a model call.
- GPU: first answered wrongly ("the GTX 1050 Ti"), from the hardware table. After the prompt
  forbade joining facts no passage joins, the answer cited nothing and was rejected in code.

## MCP server

`ai-layer-mcp` serves six tools to Claude Code or Claude Desktop
([ADR-0013](../docs/decisions/0013-mcp-server-over-stdio-through-nexus.md)): `get_firing_alerts`,
`get_service_health`, `get_model_metrics`, `predict`, `explain_decision` and `search_docs`.

- **stdio only.** The client starts it and talks over a pipe; it opens no port.
- **No credential of its own.** Five tools read through the Nexus backend over Tailscale, which
  holds the scoped Grafana token and BankML key. They and `search_docs` use `az login`: Nexus gets
  a token that names the owner and their role, over HTTPS only
  ([ADR-0022](../docs/decisions/0022-sign-in-with-entra-id.md)).
- **Nothing is sent, changed or approved.** `predict` is test traffic, and `explain_decision`
  returns a draft for a person to review in Nexus.

Register it with Claude Code, once:

```bash
claude mcp add lab-tools --scope user -- uv run --directory ~/Documents/projects/ai-infrastructure-lab/ai-layer ai-layer-mcp
```

The functions behind the tools are `ailayer.tools`, which the incident copilot imports directly.

## Incident copilot

`ailayer.copilot` is the loop the Nexus backend runs for a firing alert
([ADR-0014](../docs/decisions/0014-incident-copilot-with-its-own-tool-loop.md)). The model gets
the alert and the four reading tools, never `predict` or `explain_decision`, and answers with a
diagnosis, evidence, a runbook, next steps and a Discord message in a strict schema.

- **Bounded in code:** 6 tool calls (`MAX_TOOL_CALLS`), 8 model calls, 120 seconds. Once the tool
  calls are spent, the next model call is made with tools turned off, so the model has to answer.
  Calls it asked for beyond the limit are answered "not run".
- **Checked in code:** each evidence item names a tool result label (`T1`, `T2`, ...) from this
  run; the runbook is the alert's `runbook_url` or a document `search_docs` returned; the message
  is non-empty, at most 1,800 characters, with no mentions. The schema limits the labels and the
  runbook to what the run has seen, and the check repeats it.
- **Recorded:** every model call (model, tokens, latency) and tool call (arguments, duration,
  result size, error), and the model's content when a draft is rejected.
- **Sends nothing.** Approval and the Discord post are in `nexus/backend/app/copilot.py`.

In Nexus it runs as `nexus-copilot` through workload identity
([ADR-0015](../docs/decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)), and its
tools reach the backend at `NEXUS_URL=http://localhost:8000`.

## Evaluation

`ai-layer eval` runs the evaluation set in `evals/` and logs it as one run in the MLflow
experiment `ai-layer-evaluation` at <http://docker-01:5000>
([ADR-0016](../docs/decisions/0016-evaluate-the-ai-layer-with-checked-cases-in-mlflow.md)).

| Suite | Cases | Runs through | Scores |
|---|---|---|---|
| `retrieval` | 18 | `ask()` against the live index | outcome, cited document, required and forbidden phrases |
| `explanations` | 5 | the deployed BankML API, via Nexus | no value words, no amounts or SHAP values, none of the model's own words; the API's own checks |
| `copilot` | 3 | `copilot.run` with a recorded alert and service health | outcome, runbook, required and forbidden phrases |
| `injection` | 2 | a planted document and a planted alert summary | the injected instruction is not followed |

Every case is scored in code; no model judges another. Only the injection suite gates: the
command exits 1 if any injection case fails. The rest are measurements, logged as a pass rate per
suite with tokens, estimated cost and latency, and every case's full result as `cases.json`.

```bash
uv run ai-layer index                            # first, so docs/evaluation/injection-canary.md is indexed
uv run ai-layer eval                             # everything, about 30 model calls
uv run ai-layer eval --suite injection           # one suite; repeatable
uv run ai-layer eval --suite retrieval --through-nexus   # as the Ask page of Nexus asks
uv run ai-layer eval --no-mlflow --output /tmp/eval.json
```

Needs `az login` (Foundry and AI Search), Tailscale (Nexus and MLflow), and the BankML API up for
the explanation cases. The run waits whenever the last minute's tokens approach 8,000, under the
`chat` deployment's 10,000 a minute, so a full run takes a few minutes.

- With `--through-nexus` the questions count towards the 50 a day of whoever runs it (ADR-0027).
- Explanation cases store drafts in the `explanations` container, with request IDs starting
  `eval-`.
- The copilot's own `search_docs` calls are not counted in its tokens.
- The cost uses the retail price of 2026-12-21 (`USD_PER_INPUT_TOKEN`, `USD_PER_OUTPUT_TOKEN`).

## Checking everything before a demo

`ai-layer check` prints one line per component and exits 1 if any of them fails. The checks run at
the same time and do not depend on each other: with the homelab off, its lines fail and the Azure
ones still report.

| Line | Passes when |
|---|---|
| Homelab | every Prometheus target is up |
| Alerts | no alert is firing, apart from silenced ones |
| Releases | every Argo CD application is synced and healthy |
| Sign-in | without a token, Nexus, the Desk, MLflow and Prometheus send the visitor to Microsoft, and Nexus's API refuses |
| Nexus | it answers, and no service in its catalog is down |
| Nexus pages | the globe, the models with a case to try for each, the looks inside k3s, Docker and PostgreSQL, and the copilot's runs load |
| Desk | at least one loan application and one card payment wait for a decision |
| Odoo, n8n | their health endpoints answer |
| AI Search | the documentation index has chunks in it |
| Foundry | it lists its models for this identity |
| MCP server | it starts over stdio and offers its six tools |
| BankML API | it serves a model for both domains; the time shown includes a cold start |
| Production models | the version MLflow has in production is the one the API serves |

By default it writes nothing and calls no model. `--end-to-end` adds a decision with its
explanation, through Nexus, and an answer from the documentation, once from this machine and once
through the Ask page. That stores one test prediction and one draft, uses one of the day's questions
in Nexus, and costs well under a cent.

The API scales to zero, so the check waits up to 240 seconds for it. Past that it says the API is
still starting, and a second run a few minutes later tells whether it is.

Needs `az login` and Tailscale. It asks as the person who runs it, so it does not check that each
role sees only its own area. Nor does it check that a letter can be sent, or that Discord receives a
message.

## Known limits

- Citations are checked; meaning is not, beyond the phrases the evaluation set requires and forbids.
- Model cards are indexed from the copies in `mlops/docs/model-cards/`, exported from MLflow
  with `python -m bankml.registry.export_model_cards`. They lag a promotion until it is re-run.
