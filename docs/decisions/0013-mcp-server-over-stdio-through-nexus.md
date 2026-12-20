# ADR-0013: Serve the lab's tools over MCP from the Mac, through Nexus, with no credential of its own

**Status:** Accepted
**Date:** 2026-12-21

## Context

Task 5 of the AI layer roadmap asks for six tools in one Python module, exposed through an MCP
server that Claude Code and Claude Desktop can use, and reused by the incident copilot in Task 6:
`get_firing_alerts`, `get_service_health`, `get_model_metrics`, `predict`, `explain_decision` and
`search_docs`.

Each tool reads from a service that needs a credential:

- firing alerts come from Grafana, which needs a service account token;
- service health and model metrics come from Prometheus and MLflow on the LAN;
- `predict` and `explain_decision` call the BankML API, which needs a client key (mlops
  ADR-0017);
- `search_docs` calls Foundry and AI Search, which need an Entra ID identity (ADR-0008).

The Nexus backend on `k8s-01` already reads the first three and proxies predictions as test
traffic (mlops ADR-0025). It holds a Grafana Viewer token and the `nexus` client key as k3s
Secrets, and is reachable only over the tailnet (ADR-0003). The operator's `az login` already
holds the AI layer's data-plane roles.

The owner's requirement for this task: nothing new exposed.

## Decision

1. **The MCP server speaks stdio only.** Claude Code or Claude Desktop starts it as a
   subprocess on the Mac and talks to it over a pipe. It opens no port, so there is nothing on the
   network to reach or authenticate.
2. **Every tool except `search_docs` goes through the Nexus backend** (`http://k8s-01/api/...`).
   The MCP server holds no Grafana token, no BankML key and no storage credential. The tailnet is
   the access boundary, as it already is for the Nexus UI.
3. **`search_docs` runs in the process,** through `ailayer.ask` with the operator's `az login`
   (ADR-0012).
4. **Nexus gains what the tools need and nothing more:**
   - `POST /api/bankml/explain/{domain}`, a proxy to the BankML API's `/explain` with the `nexus`
     key (mlops ADR-0029);
   - the alert's `runbook_url` annotation in `/api/alerts`.
5. **No tool sends a message, changes configuration or approves anything.**
   - `predict` is always test traffic: Nexus sets `X-Traffic-Source: test`, so drift and
     performance skip it.
   - `explain_decision` returns a draft. Reviewing it is a person's action, not a tool.
   - The four reading tools are marked read-only in their MCP annotations. `predict` and
     `explain_decision` are not, because each writes a log record.
6. **The tools live in `ailayer.tools`,** separate from the MCP wrapper, so the Task 6 copilot
   calls the same functions without MCP.

## Alternatives considered

**The MCP server with its own credentials,** a BankML client key and a Grafana token in the
macOS Keychain.
- It would not depend on Nexus being up.
- It lost because it adds two credentials to create, store and rotate, for data Nexus already
  serves with scoped ones.

**An MCP server on k3s over HTTP.**
- It would always be on, and the copilot could share it.
- It lost because it is a listening service that needs its own authentication. A stdio server has
  no attack surface, and the copilot can import `ailayer.tools` directly.

**Direct calls to Prometheus, Grafana and MLflow from the tools.**
- One fewer hop.
- It lost because it duplicates Nexus's parsing of each source, and needs the Grafana token on
  the Mac.

## Consequences

- **The MCP server needs Tailscale and Nexus.** Off the tailnet, or with `k8s-01` down, five of
  the six tools fail with a clear error, and `search_docs` still works.
- **Anyone on the tailnet can call Nexus's explain proxy,** and each call costs tokens. The
  tailnet holds only the owner's devices. If it ever holds more, the proxy needs its own
  limit.
- **The copilot reaches the same data through the same code,** so a fix to a tool fixes both.
- **The MCP SDK is 2.x** (`mcp.server.mcpserver.MCPServer`). Examples written for 1.x
  (`FastMCP`) do not apply.
