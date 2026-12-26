"""Foundry and AI Search, reached with Entra ID only (docs/decisions/0008): the operator's
`az login` on the Mac, a managed identity where this runs in Azure, a workload identity in the
Nexus backend on k3s (docs/decisions/0015). No key exists for either service.

Retrieval and answering talk to Azure through `Backend`, so tests can replace it with a fake.
"""

from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from functools import cached_property
from typing import Any

FOUNDRY_ENDPOINT = os.environ.get(
    "FOUNDRY_OPENAI_ENDPOINT", "https://aiinfralab-foundry.openai.azure.com"
)
SEARCH_ENDPOINT = os.environ.get(
    "AZURE_SEARCH_ENDPOINT", "https://aiinfralab-search.search.windows.net"
)
CHAT_DEPLOYMENT = os.environ.get("FOUNDRY_CHAT_DEPLOYMENT", "chat")
EMBED_DEPLOYMENT = os.environ.get("FOUNDRY_EMBED_DEPLOYMENT", "embed")
INDEX_NAME = os.environ.get("LAB_DOCS_INDEX", "lab-docs")
API_VERSION = "2024-10-21"
EMBED_DIMENSIONS = 1536
EMBED_BATCH = 16


class ContentFiltered(RuntimeError):
    """Azure's content filter refused the request, before or after the model ran. The message
    names the categories it flagged, such as `jailbreak` for an instruction hidden in the input."""

    def __init__(self, categories: list[str]):
        super().__init__(f"blocked by the Azure content filter ({', '.join(categories) or '?'})")
        self.categories = categories


def _filtered_categories(body: Any) -> list[str]:
    inner = body.get("innererror", {}) if isinstance(body, dict) else {}
    results = inner.get("content_filter_result") or {}
    return sorted(name for name, result in results.items() if (result or {}).get("filtered"))


@dataclass
class Completion:
    content: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass
class ChatStep:
    """One model call in a tool-calling loop: either tool calls to run, or the final content."""

    content: str
    tool_calls: list[ToolCall]
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int


@dataclass
class Hit:
    id: str
    score: float
    fields: dict[str, Any] = field(default_factory=dict)


class Backend:
    """The real services. Each client is created on first use and reused."""

    # The embedding deployment allows 50K tokens a minute; a full index build can hit it, and the
    # client waits out a 429 before retrying.
    def __init__(self, timeout: float = 60, max_retries: int = 6):
        self._timeout = timeout
        self._max_retries = max_retries

    @cached_property
    def _credential(self):
        from azure.identity import DefaultAzureCredential

        return DefaultAzureCredential()

    @cached_property
    def _openai(self):
        from azure.identity import get_bearer_token_provider
        from openai import AzureOpenAI

        return AzureOpenAI(
            azure_endpoint=FOUNDRY_ENDPOINT,
            azure_ad_token_provider=get_bearer_token_provider(
                self._credential, "https://cognitiveservices.azure.com/.default"
            ),
            api_version=API_VERSION,
            timeout=self._timeout,
            max_retries=self._max_retries,
        )

    @cached_property
    def index_client(self):
        from azure.search.documents.indexes import SearchIndexClient

        return SearchIndexClient(SEARCH_ENDPOINT, self._credential)

    @cached_property
    def search_client(self):
        from azure.search.documents import SearchClient

        return SearchClient(SEARCH_ENDPOINT, INDEX_NAME, self._credential)

    def list_models(self) -> None:
        """Ask Foundry something that needs the identity and its role, and runs no model."""
        self._openai.models.list()

    def embed(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), EMBED_BATCH):
            response = self._openai.embeddings.create(
                model=EMBED_DEPLOYMENT, input=texts[start : start + EMBED_BATCH]
            )
            vectors.extend(item.embedding for item in response.data)
        return vectors

    def vector_search(self, vector: list[float], k: int) -> list[Hit]:
        """Nearest chunks by vector alone. With the cosine metric the score is
        1 / (1 + cosine distance), so it measures similarity, unlike a hybrid score."""
        from azure.search.documents.models import VectorizedQuery

        results = self.search_client.search(
            search_text=None,
            vector_queries=[VectorizedQuery(vector=vector, k_nearest_neighbors=k, fields="vector")],
            select=["id"],
            top=k,
        )
        return [Hit(r["id"], r["@search.score"]) for r in results]

    def hybrid_search(self, text: str, vector: list[float], k: int, select: list[str]) -> list[Hit]:
        from azure.search.documents.models import VectorizedQuery

        results = self.search_client.search(
            search_text=text,
            vector_queries=[VectorizedQuery(vector=vector, k_nearest_neighbors=k, fields="vector")],
            select=["id", *select],
            top=k,
        )
        return [Hit(r["id"], r["@search.score"], {f: r.get(f) for f in select}) for r in results]

    def _create(self, **request: Any) -> Any:
        import openai

        try:
            return self._openai.chat.completions.create(**request)
        except openai.BadRequestError as exc:
            if exc.code == "content_filter":
                raise ContentFiltered(_filtered_categories(exc.body)) from exc
            raise

    def complete(self, messages: list[dict[str, str]], schema: dict[str, Any]) -> Completion:
        started = time.perf_counter()
        response = self._create(
            model=CHAT_DEPLOYMENT,
            messages=messages,
            temperature=0,
            max_tokens=900,
            response_format={
                "type": "json_schema",
                "json_schema": {"name": "answer", "strict": True, "schema": schema},
            },
        )
        usage = response.usage
        return Completion(
            content=response.choices[0].message.content or "",
            model=response.model,
            prompt_tokens=usage.prompt_tokens if usage else 0,
            completion_tokens=usage.completion_tokens if usage else 0,
            latency_ms=round((time.perf_counter() - started) * 1000),
        )

    def chat(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        schema: dict[str, Any],
        allow_tools: bool,
    ) -> ChatStep:
        """A model call that may ask for tools or give its answer in `schema`. With
        `allow_tools` false the model must answer."""
        started = time.perf_counter()
        response = self._create(
            model=CHAT_DEPLOYMENT,
            messages=messages,
            tools=tools,
            tool_choice="auto" if allow_tools else "none",
            temperature=0,
            max_tokens=1200,
            response_format={
                "type": "json_schema",
                "json_schema": {"name": "diagnosis", "strict": True, "schema": schema},
            },
        )
        message = response.choices[0].message
        usage = response.usage
        return ChatStep(
            content=message.content or "",
            tool_calls=[
                ToolCall(call.id, call.function.name, call.function.arguments)
                for call in message.tool_calls or []
            ],
            model=response.model,
            prompt_tokens=usage.prompt_tokens if usage else 0,
            completion_tokens=usage.completion_tokens if usage else 0,
            latency_ms=round((time.perf_counter() - started) * 1000),
        )
