"""The lab's tools as an MCP server (docs/decisions/0013).

stdio only: Claude Code or Claude Desktop starts this as a subprocess and talks to it over a pipe.
It opens no port. Every tool is `ailayer.tools`; this file only describes them to the client.
"""

from __future__ import annotations

from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

from ailayer import tools

server = MCPServer(
    "lab-tools",
    instructions=(
        "Tools for the AI Infrastructure Lab: a Proxmox homelab with k3s, and BankML, a credit "
        "risk and fraud detection platform. Read alerts, service health and model metrics; "
        "search the lab's documentation before answering how something works or what to do "
        "about an alert. `predict` sends test traffic only, and `explain_decision` returns a "
        "draft for a person to review."
    ),
)

READ_ONLY = ToolAnnotations(read_only_hint=True, destructive_hint=False, open_world_hint=False)
# Each writes a log record (a test prediction, an explanation draft); neither changes anything
# else or reaches beyond the lab.
WRITES_A_RECORD = ToolAnnotations(
    read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=False
)


@server.tool(annotations=READ_ONLY)
def get_firing_alerts() -> dict[str, Any]:
    """The Grafana alerts firing now, newest first: name, severity, affected host or pod,
    summary, start time, and the runbook link where the rule has one."""
    return tools.get_firing_alerts()


@server.tool(annotations=READ_ONLY)
def get_service_health() -> dict[str, Any]:
    """Every service in the lab's catalog with its live status (up, down or unknown)."""
    return tools.get_service_health()


@server.tool(annotations=READ_ONLY)
def get_model_metrics(domain: tools.Domain | None = None) -> dict[str, Any]:
    """BankML models: production version, the newest versions with their gate results and test
    metrics, and live monitoring (drift, production performance). Optionally one domain."""
    return tools.get_model_metrics(domain)


@server.tool(annotations=WRITES_A_RECORD)
def predict(domain: tools.Domain, request: dict[str, Any]) -> dict[str, Any]:
    """Score one request with the production model, logged as test traffic that drift and
    performance monitoring ignore. `request` is a /predict/credit or /predict/fraud body. Returns
    the decision, score, threshold and reason codes."""
    return tools.predict(domain, request)


@server.tool(annotations=WRITES_A_RECORD)
def explain_decision(domain: tools.Domain, prediction: dict[str, Any]) -> dict[str, Any]:
    """A plain-language draft explaining a prediction returned by `predict`. It names only that
    prediction's reason codes and is stored as a draft until a person reviews it."""
    return tools.explain_decision(domain, prediction)


@server.tool(annotations=READ_ONLY)
def search_docs(question: str) -> dict[str, Any]:
    """Answer a question from the lab's ADRs, runbooks, model cards and READMEs, with the
    passages it cites, or "I don't know" when they do not cover it."""
    return tools.search_docs(question)


def main() -> None:
    server.run("stdio")


if __name__ == "__main__":
    main()
