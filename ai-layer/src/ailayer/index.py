"""Build and refresh the `lab-docs` index (docs/decisions/0012).

Each run reads the corpus from the working tree, embeds only chunks that are new or whose text
changed (by content hash), uploads them, and deletes chunks whose source is gone. Running it
twice in a row embeds nothing the second time.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from ailayer.azure import EMBED_DIMENSIONS, INDEX_NAME, Backend
from ailayer.corpus import Chunk, build_corpus

UPLOAD_BATCH = 100


def index_definition():
    from azure.search.documents.indexes.models import (
        HnswAlgorithmConfiguration,
        HnswParameters,
        SearchableField,
        SearchField,
        SearchFieldDataType,
        SearchIndex,
        SimpleField,
        VectorSearch,
        VectorSearchAlgorithmMetric,
        VectorSearchProfile,
    )

    text = SearchFieldDataType.String
    return SearchIndex(
        name=INDEX_NAME,
        fields=[
            SimpleField(name="id", type=text, key=True),
            SearchableField(name="content", type=text, analyzer_name="en.microsoft"),
            SearchableField(name="title", type=text, analyzer_name="en.microsoft"),
            SearchableField(name="section", type=text, analyzer_name="en.microsoft"),
            SimpleField(name="path", type=text, filterable=True),
            SimpleField(name="doc_type", type=text, filterable=True, facetable=True),
            SimpleField(name="project", type=text, filterable=True, facetable=True),
            SimpleField(name="status", type=text, filterable=True),
            SimpleField(name="content_hash", type=text),
            SearchField(
                name="vector",
                type=SearchFieldDataType.Collection(SearchFieldDataType.Single),
                searchable=True,
                vector_search_dimensions=EMBED_DIMENSIONS,
                vector_search_profile_name="default",
            ),
        ],
        vector_search=VectorSearch(
            algorithms=[
                HnswAlgorithmConfiguration(
                    name="hnsw",
                    parameters=HnswParameters(metric=VectorSearchAlgorithmMetric.COSINE),
                )
            ],
            profiles=[VectorSearchProfile(name="default", algorithm_configuration_name="hnsw")],
        ),
    )


def content_hash(chunk: Chunk) -> str:
    return hashlib.sha256(chunk.content.encode("utf-8")).hexdigest()


@dataclass
class IndexReport:
    chunks: int
    embedded: int
    unchanged: int
    deleted: int
    storage_bytes: int | None = None


def refresh(repo_root: Path, backend: Backend | None = None) -> IndexReport:
    backend = backend or Backend()
    backend.index_client.create_or_update_index(index_definition())

    chunks = build_corpus(repo_root)
    existing = {
        doc["id"]: doc["content_hash"]
        # Without `top` the service returns 50 documents; with it the client pages through all.
        for doc in backend.search_client.search(
            search_text="*", select=["id", "content_hash"], top=10_000
        )
    }
    current = {chunk.id: chunk for chunk in chunks}
    changed = [c for c in chunks if existing.get(c.id) != content_hash(c)]
    stale = [doc_id for doc_id in existing if doc_id not in current]

    vectors = backend.embed([c.content for c in changed])
    documents = [
        {
            "id": c.id,
            "content": c.content,
            "title": c.title,
            "section": c.section,
            "path": c.path,
            "doc_type": c.doc_type,
            "project": c.project,
            "status": c.status,
            "content_hash": content_hash(c),
            "vector": vector,
        }
        for c, vector in zip(changed, vectors, strict=True)
    ]
    for start in range(0, len(documents), UPLOAD_BATCH):
        backend.search_client.merge_or_upload_documents(documents[start : start + UPLOAD_BATCH])
    if stale:
        backend.search_client.delete_documents([{"id": doc_id} for doc_id in stale])

    stats = backend.index_client.get_service_statistics()
    return IndexReport(
        chunks=len(chunks),
        embedded=len(changed),
        unchanged=len(chunks) - len(changed),
        deleted=len(stale),
        storage_bytes=stats.counters.storage_size_counter.usage,
    )
