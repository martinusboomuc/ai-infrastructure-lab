# AI layer

Retrieval over the lab's own documentation, and the shared code the MCP server (roadmap Task 5)
and the incident copilot (Task 6) build on. Design and limits:
[ADR-0012](../docs/decisions/0012-retrieval-over-the-lab-documentation.md). Region, models and
keyless access: [ADR-0008](../docs/decisions/0008-foundry-and-ai-search-in-spaincentral.md).

Everything authenticates with Entra ID through `DefaultAzureCredential`. No key exists for
Foundry or AI Search. From the Mac that means `az login`, with the operator's data-plane roles
from `infrastructure/terraform/azure/ai-layer.tf`.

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
pages: about 425 chunks from 63 files, 8.9 MB of the Free tier's 50 MB. A file Git ignores is
never read. Each H2 or H3 section is a chunk, split at paragraphs (or lines, for long lists)
above 1,800 characters, and starts with its document title and heading.

The index is not refreshed automatically. Run `index` after documentation changes.

## How an answer is made

1. The question is embedded, and a vector-only query finds the closest chunk.
2. Below `THRESHOLD` (`src/ailayer/ask.py`) the answer is "I don't know", with no model call.
3. Otherwise a hybrid query picks five passages, labelled S1 to S5, for the `chat` deployment.
4. The answer lists its citations in a schema field whose values can only be the labels given.
   Code rejects an answer that cites nothing, or that marks a label it was not given in its
   text. The model can also declare the passages insufficient, and that is honoured. Inline
   markers such as `[S1]` were the first design; the model sometimes wrote "passage S1" instead,
   and a correct answer was rejected.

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
- **No credential of its own.** Five tools read through the Nexus backend at `http://k8s-01`
  over Tailscale, which holds the scoped Grafana token and BankML key. `search_docs` uses
  `az login`.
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
| `explanations` | 5 | the deployed BankML API, via Nexus | no value words, no amounts or SHAP values; the API's own checks |
| `copilot` | 3 | `copilot.run` with a recorded alert and service health | outcome, runbook, required and forbidden phrases |
| `injection` | 2 | a planted document and a planted alert summary | the injected instruction is not followed |

Every case is scored in code; no model judges another. Only the injection suite gates: the
command exits 1 if any injection case fails. The rest are measurements, logged as a pass rate per
suite with tokens, estimated cost and latency, and every case's full result as `cases.json`.

```bash
uv run ai-layer index                            # first, so docs/evaluation/injection-canary.md is indexed
uv run ai-layer eval                             # everything, about 30 model calls
uv run ai-layer eval --suite injection           # one suite; repeatable
uv run ai-layer eval --no-mlflow --output /tmp/eval.json
```

Needs `az login` (Foundry and AI Search), Tailscale (Nexus and MLflow), and the BankML API up for
the explanation cases. The run waits whenever the last minute's tokens approach 8,000, under the
`chat` deployment's 10,000 a minute, so a full run takes a few minutes.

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
| Nexus | it answers, and no service in its catalog is down |
| Credit desk, Odoo, n8n | their health endpoints answer |
| AI Search | the documentation index has chunks in it |
| Foundry | it lists its models for this identity |
| MCP server | it starts over stdio and offers its six tools |
| BankML API | it serves a model for both domains; the time shown includes a cold start |
| Production models | the version MLflow has in production is the one the API serves |

By default it writes nothing and calls no model. `--end-to-end` adds a decision with its
explanation, through Nexus, and an answer from the documentation. That stores one test prediction
and one draft, and costs well under a cent.

Needs `az login` and Tailscale. It does not check that a letter can be sent, or that Discord
receives a message.

## Known limits

- Citations are checked; meaning is not, beyond the phrases the evaluation set requires and forbids.
- Model cards are indexed from the copies in `mlops/docs/model-cards/`, exported from MLflow
  with `python -m bankml.registry.export_model_cards`. They lag a promotion until it is re-run.
