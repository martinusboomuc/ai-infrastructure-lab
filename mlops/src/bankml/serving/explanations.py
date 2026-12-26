"""Plain-language explanations of a served decision, drafted by the Foundry chat model (ADR-0029).

The model sees the decision and, for each reason code, the domain glossary's description of the
feature and the direction it pushed the decision. No value, score, identifier or other field of
the applicant or transaction is sent: the deployment may process prompts outside the EU (lab
ADR-0008).

What comes back is checked in code before anyone sees it, whatever the prompt and the JSON
schema asked for: every given factor exactly once and no other, each with the direction its SHAP
value implies, and no free text naming a feature that was not given or a forbidden term. A draft
that fails is stored as rejected, with the reason. One that passes is stored as a draft for a
person to approve or reject.

Records go to a local JSON-lines file always, and to the `explanations` Blob container when
storage is configured: the same two sinks as the prediction log.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from functools import cache, lru_cache
from pathlib import Path
from typing import Any, Literal

import yaml

from bankml.azure_credential import credential
from bankml.storage import container_client

logger = logging.getLogger("bankml.serving.explanations")

MLOPS_ROOT = Path(__file__).resolve().parents[3]
ENDPOINT_ENV_VAR = "FOUNDRY_OPENAI_ENDPOINT"
DEPLOYMENT_ENV_VAR = "FOUNDRY_CHAT_DEPLOYMENT"
DEFAULT_DEPLOYMENT = "chat"
API_VERSION = "2024-10-21"
TOKEN_SCOPE = "https://cognitiveservices.azure.com/.default"
AZURE_CONTAINER = "explanations"
MAX_COMPLETION_TOKENS = 800

Direction = Literal["towards_flag", "towards_pass"]
# An identifier as the pipeline names features: upper case with digits or underscores, such as
# EXT_SOURCE_2. Lower-case ones (`amt`, `category`) are ordinary words in an explanation and are
# not checked as identifiers.
_IDENTIFIER = re.compile(r"^(?=.*[A-Z])[A-Z0-9_]+$")


class ExplanationRefused(ValueError):
    """The request cannot be explained as given, so no model call is made (422)."""


class ExplanationUnavailable(RuntimeError):
    """Foundry could not be reached or did not answer (502)."""


@dataclass
class Completion:
    content: str
    deployment: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int


Completer = Callable[[list[dict[str, str]], dict[str, Any]], Completion]


def configured() -> bool:
    return bool(os.environ.get(ENDPOINT_ENV_VAR))


@cache
def domain_settings(domain: str) -> dict[str, Any]:
    with open(MLOPS_ROOT / "configs" / f"{domain}.yaml") as f:
        return yaml.safe_load(f)["explanations"]


def direction(shap_value: float) -> Direction:
    """A positive SHAP value raised the predicted probability, pushing the score towards the
    threshold and a flag."""
    return "towards_flag" if shap_value > 0 else "towards_pass"


def build_factors(domain: str, reason_codes: list[dict[str, Any]]) -> list[dict[str, str]]:
    glossary = domain_settings(domain)["features"]
    names = [code["feature"] for code in reason_codes]
    missing = [name for name in names if name not in glossary]
    if missing:
        raise ExplanationRefused(f"no glossary entry for {', '.join(missing)}")
    if len(set(names)) != len(names):
        raise ExplanationRefused("a feature appears more than once in the reason codes")
    return [
        {
            "feature": code["feature"],
            "description": glossary[code["feature"]],
            "direction": direction(code["shap_value"]),
        }
        for code in reason_codes
    ]


def build_messages(domain: str, decision: str, factors: list[dict[str, str]]) -> list[dict]:
    settings = domain_settings(domain)
    decisions = settings["decisions"]
    wording = settings["wording"]
    system = (
        f"You explain an automated decision about {settings['subject']} to a bank employee who "
        "reviews it. A decision is either 'flag', meaning "
        f"{decisions['flag']}, or 'pass', meaning {decisions['pass']}. "
        "You are given the factors that most influenced this decision, each with a description "
        "and the direction it pushed the decision. You are not given their values, and the same "
        "direction can come from a high value or a low one. So say only which way a factor "
        "pushed the decision; never say or imply whether it was high, low, large, small, long, "
        "short, frequent, rare, near or far. For the direction 'towards_flag', write that the "
        f"factor pushed the decision {wording['flag']}. For 'towards_pass', write that it pushed "
        f"the decision {wording['pass']}. The reader does not know the words 'flag' and 'pass', "
        "so never use them, or any form of them, in the summary or in an explanation. "
        "Explain the decision using only these factors. Do not mention any other attribute, do "
        "not state numbers or amounts, do not give advice, and do not guess at causes the "
        "descriptions do not state. "
        "Refer to each factor by its description, not its identifier. Return one entry per "
        "factor, in the order given, with the direction exactly as given. The summary is one or "
        "two plain sentences that name every factor and say which way it pushed. Name each one "
        "even when all pushed the same way. A person decides after reading it, so do not say what "
        "was decided or which side weighed more."
    )
    user = json.dumps({"decision": decision, "factors": factors}, indent=2)
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def response_schema(features: list[str]) -> dict[str, Any]:
    """Strict JSON schema whose `feature` enum is exactly the features given, so the schema
    itself cannot express any other."""
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["summary", "factors"],
        "properties": {
            "summary": {"type": "string"},
            "factors": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["feature", "direction", "explanation"],
                    "properties": {
                        "feature": {"type": "string", "enum": features},
                        "direction": {"type": "string", "enum": ["towards_flag", "towards_pass"]},
                        "explanation": {"type": "string"},
                    },
                },
            },
        },
    }


def validate(domain: str, factors: list[dict[str, str]], content: str) -> dict[str, Any]:
    """The parsed draft, or ValueError naming the first rule it breaks."""
    try:
        draft = json.loads(content)
        summary = draft["summary"]
        drafted = draft["factors"]
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise ValueError(f"not a draft in the expected shape: {exc}") from exc

    expected = {factor["feature"]: factor["direction"] for factor in factors}
    seen: list[str] = []
    for entry in drafted:
        feature = entry.get("feature")
        if feature not in expected:
            raise ValueError(f"names a feature it was not given: {feature!r}")
        if feature in seen:
            raise ValueError(f"names {feature} more than once")
        if entry.get("direction") != expected[feature]:
            raise ValueError(f"wrong direction for {feature}: it pushed {expected[feature]}")
        seen.append(feature)
    if set(seen) != set(expected):
        raise ValueError(f"leaves out {', '.join(sorted(set(expected) - set(seen)))}")

    settings = domain_settings(domain)
    not_given = [
        name for name in settings["features"] if name not in expected and _IDENTIFIER.match(name)
    ]
    text = " ".join([summary, *(entry.get("explanation", "") for entry in drafted)])
    for term in [*not_given, *settings.get("forbidden_terms", [])]:
        if re.search(rf"\b{re.escape(term)}\b", text, flags=re.IGNORECASE):
            raise ValueError(f"mentions {term!r}, which it was not given")
    return {"summary": summary, "factors": drafted}


@lru_cache(maxsize=1)
def _foundry_client():
    from azure.identity import get_bearer_token_provider
    from openai import AzureOpenAI

    return AzureOpenAI(
        azure_endpoint=os.environ[ENDPOINT_ENV_VAR],
        azure_ad_token_provider=get_bearer_token_provider(credential(), TOKEN_SCOPE),
        api_version=API_VERSION,
        timeout=30,
        max_retries=1,
    )


def complete_with_foundry(messages: list[dict[str, str]], schema: dict[str, Any]) -> Completion:
    deployment = os.environ.get(DEPLOYMENT_ENV_VAR, DEFAULT_DEPLOYMENT)
    started = time.perf_counter()
    try:
        response = _foundry_client().chat.completions.create(
            model=deployment,
            messages=messages,
            temperature=0,
            max_tokens=MAX_COMPLETION_TOKENS,
            response_format={
                "type": "json_schema",
                "json_schema": {"name": "explanation", "strict": True, "schema": schema},
            },
        )
    except Exception as exc:
        raise ExplanationUnavailable(f"{type(exc).__name__}: {exc}") from exc
    usage = response.usage
    return Completion(
        content=response.choices[0].message.content or "",
        deployment=deployment,
        model=response.model,
        prompt_tokens=usage.prompt_tokens if usage else 0,
        completion_tokens=usage.completion_tokens if usage else 0,
        latency_ms=round((time.perf_counter() - started) * 1000),
    )


def explanation_log_dir(domain: str) -> Path:
    override = os.environ.get("BANKML_EXPLANATION_LOG_DIR")
    root = Path(override) if override else Path(os.environ["BANKML_DATA_ROOT"]) / "explanations"
    log_dir = root / domain
    log_dir.mkdir(parents=True, exist_ok=True)
    return log_dir


def _append_to_azure_blob(record: dict, domain: str) -> None:
    blob_name = f"{domain}/{datetime.now(UTC):%Y-%m-%d}.jsonl"
    try:
        container = container_client(AZURE_CONTAINER)
        if container is None:
            return
        client = container.get_blob_client(blob_name)
        if not client.exists():
            client.create_append_blob()
        client.append_block(json.dumps(record, default=str) + "\n")
    except Exception:
        logger.exception("failed to append explanation record to Azure Blob (local copy written)")


def store(record: dict, domain: str) -> None:
    log_path = explanation_log_dir(domain) / f"{datetime.now(UTC):%Y-%m-%d}.jsonl"
    with open(log_path, "a") as f:
        f.write(json.dumps(record, default=str) + "\n")
    _append_to_azure_blob(record, domain)


def draft_explanation(
    domain: str,
    request: dict[str, Any],
    client: str,
    complete: Completer = complete_with_foundry,
) -> dict[str, Any]:
    """Draft, check and store one explanation. The returned record's `event` is `draft` when it
    passed and `rejected_by_validation` when it did not."""
    factors = build_factors(domain, request["reason_codes"])
    messages = build_messages(domain, request["decision"], factors)
    completion = complete(messages, response_schema([factor["feature"] for factor in factors]))

    record: dict[str, Any] = {
        "event": "draft",
        "explanation_id": str(uuid.uuid4()),
        "domain": domain,
        "request_id": request["request_id"],
        "model_version": request["model_version"],
        "decision": request["decision"],
        "reason_codes": request["reason_codes"],
        "llm": asdict(completion) | {"content": None},
        "client": client,
        "timestamp": datetime.now(UTC).isoformat(),
    }
    try:
        record |= validate(domain, factors, completion.content)
    except ValueError as exc:
        record |= {"event": "rejected_by_validation", "rejection": str(exc)}
        # Kept for the audit trail only: a rejected draft is never returned to the caller.
        record["llm"]["content"] = completion.content
    store(record, domain)
    return record


def record_review(
    domain: str,
    explanation_id: str,
    outcome: Literal["approved", "rejected"],
    reviewer: str,
    note: str | None,
    client: str,
) -> dict[str, Any]:
    record = {
        "event": "review",
        "explanation_id": explanation_id,
        "domain": domain,
        "outcome": outcome,
        "reviewer": reviewer,
        "note": note,
        "client": client,
        "timestamp": datetime.now(UTC).isoformat(),
    }
    store(record, domain)
    return record
