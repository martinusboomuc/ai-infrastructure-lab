# ADR-0014: Run the incident copilot as a bounded tool-calling loop in the Nexus backend, with a human approving every Discord message

**Status:** Accepted
**Date:** 2026-12-21

## Context

Task 6 of the AI layer roadmap asks for an incident copilot in Nexus. On a firing alert it
gathers evidence with the lab's tools, finds the runbook, writes a diagnosis and drafts a Discord
message, which a person approves, edits or rejects before anything is sent. Each run has a limit
on tool calls and is logged.

What already exists:

- `ailayer.tools` (ADR-0013): four reading tools (`get_firing_alerts`, `get_service_health`,
  `get_model_metrics`, `search_docs`) and two that write a record (`predict`,
  `explain_decision`). Five read through the Nexus backend; `search_docs` calls Foundry and AI
  Search with an Entra ID identity (ADR-0012).
- Five alert rules carry a `runbook_url` annotation pointing at `docs/runbooks/alerts/`, and Nexus
  passes it on in `/api/alerts`.
- The `chat` deployment, `gpt-4.1-mini` on GlobalStandard with 10,000 tokens per minute.
- Grafana posts alerts to two Discord channels through webhooks held only in `monitoring-01`'s
  `.env` (ADR-0006).
- The Nexus backend is reachable only over the tailnet (ADR-0003) and keeps no state of its own.

Two ways to run the agent:

- **A loop of our own** over the Chat Completions API with function tools: the code sends the
  conversation, runs the tool calls the model asks for, and sends the results back.
- **The Foundry Agent Service:** an agent defined in the Foundry project, whose runs and threads
  are stored and stepped by the service.

## Decision

1. **The copilot is a loop of our own, `ailayer.copilot`, in the `ai-layer` package,** run by the
   Nexus backend. The Nexus backend depends on `ailayer` by path, so the copilot calls the same
   tool functions as the MCP server. Inside the pod the tools reach Nexus at
   `http://localhost:8000`.
2. **A run starts when a person asks for it,** from a firing alert in the Nexus copilot panel. It
   is not started by Grafana for every alert.
3. **The model is offered the four reading tools only.** `predict` and `explain_decision` are
   left out: they do not help diagnose an incident, and each writes a record. No tool sends a
   message.
4. **Each run is bounded in code:**
   - at most 6 tool calls, and at most 8 model calls in all;
   - a 120-second deadline for the run;
   - a tool result is cut to 6,000 characters before it reaches the model.
   At a limit the run stops and is recorded as `incomplete`, with what it gathered so far.
5. **The answer is structured output, checked in code** as ADR-0012 and mlops ADR-0029 do. A
   strict schema asks for the diagnosis, the evidence (each item naming the tool call it came
   from), the runbook, the next steps and the Discord message. Code rejects a draft when:
   - an evidence item names a tool call the run did not make;
   - the runbook is neither the alert's `runbook_url` nor a document `search_docs` returned in this
     run;
   - the Discord message is over 1,800 characters, or contains a mention (`@everyone`, `@here`,
     `<@...>`).
   A rejected draft is kept with the reason, as ADR-0012 keeps a rejected answer.
6. **Sending is a separate step that only a person triggers.** `POST /api/copilot/runs/{id}/review`
   takes `approve` (with the message as shown, edited or not) or `reject`. Only an approval posts
   to Discord, once: a run that is already approved or rejected cannot be reviewed again. The
   webhook is a new one for `#homelab-alerts`, used only by Nexus, held as the optional k3s Secret
   `discord-copilot-webhook`. Without it, approval records the decision and says nothing was sent.
7. **Every run is one JSON record in a `copilot` Blob container:** the alert, each model call
   (tokens, latency, model version), each tool call (name, arguments, duration, result size,
   error), the draft or the rejection, and the review with the final message and whether Discord
   accepted it. Nexus reaches Blob, Foundry and AI Search with a workload identity
   ([ADR-0015](0015-k3s-workloads-reach-azure-with-workload-identity.md)).

## Alternatives considered

**The Foundry Agent Service.**
- It keeps threads and steps runs for us, and an agent can be inspected in the Foundry portal.
- It lost on three counts:
  - Our tools read services on the tailnet, which Azure cannot reach. They would be function
    tools, which the service hands back to the client to run, so we would still write the loop
    around it, only split across two places.
  - The limits and the checks of decision 5 are ours to enforce either way. With the service they
    sit around runs and threads it stores, which is a second record of the same run to keep in
    step with ours.
  - It adds an Azure resource model, and a second SDK beside the `openai` client the lab already
    pins, for a loop of about a hundred lines.
- Its hosted MCP tool would need the MCP server on a public endpoint, which ADR-0013 rejected.

**Claude Code over the MCP server as the copilot.**
- It works today: Session 026 called all six tools from Claude Code.
- It lost because it runs on the owner's Mac, has no approval step in Nexus, and leaves no run
  record that the lab owns.

**Start a run automatically for every firing alert,** from a Grafana webhook contact point.
- The diagnosis would be waiting before anyone looks.
- It lost because every alert would cost a run, including flapping ones and the 7 of 12 rules without a
  runbook, and Grafana would need a route and a credential into Nexus. A run on request costs
  tokens only when someone wants it. This can be revisited once the evaluation set (Task 7) shows
  the diagnoses are worth reading unasked.

**Let the model send the message through a tool,** behind a confirmation prompt.
- One fewer endpoint.
- It lost because the send would then depend on the model choosing not to call a tool. Here the
  model has no way to send; only the review endpoint can.

## Consequences

- **The copilot and the MCP server share the tools,** so a fix to a tool fixes both. The Nexus
  image now builds from the repository root, to include `ai-layer/`, and its CI runs on changes to
  `ai-layer/` too.
- **A run is about four model calls and up to six tool calls.** At 10,000 tokens per minute on
  `chat`, two runs in the same minute can be rate limited. The token counts in the run records
  will show whether the deployment's capacity needs raising.
- **Anyone on the tailnet can start a run or approve a message.** The tailnet holds only the
  owner's devices. Nexus has no user identity, so the review record says that a message was
  approved, not by whom.
- **A new Discord webhook to create and rotate.** It is separate from Grafana's, so revoking one
  leaves the other working.
- **Tool results are data from systems the lab runs, not instructions,** and the prompt says so.
  An alert summary or a runbook could still carry text meant to steer the model. Decision 5
  limits what a steered draft can do, and the person reviewing it reads every word that is sent.
  Task 7 adds a prompt-injection test.
