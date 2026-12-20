# ADR-0012: Answer questions from the lab's own documentation, with citations checked in code

**Status:** Accepted
**Date:** 2026-12-20
**Supersedes:** decision 6 of [ADR-0008](0008-foundry-and-ai-search-in-spaincentral.md), in part:
the lab's documents may now reach the chat deployment.

## Context

Task 4 of the AI layer roadmap asks for answers drawn from the lab's ADRs, runbooks, model cards
and READMEs, which cite their sources and say "I don't know" when the sources do not cover the
question. Tasks 5 and 6 reuse the same retrieval: an MCP tool and the incident copilot.

- **The corpus is small.** The repository tracks about 365 KB of Markdown in 70 files, 42 of
  them ADRs. Phase 0 measured about 21 KB of index storage per chunk with its vector, so a few
  hundred chunks fit the Free tier's 50 MB.
- **Hybrid search ranks with Reciprocal Rank Fusion**, and its score reflects rank, not
  relevance (ADR-0008). A question no document answers still gets a top result.
- **ADR-0008 decision 6 kept the documents away from the chat deployment**, which is
  GlobalStandard and may process prompts outside the EU. An answer with citations has to show
  the chat model the passages it cites.
- **The repository is public on GitHub.** Every tracked file is already published.

## Decision

1. **The corpus is the Markdown that Git tracks**, listed with `git ls-files`, minus the
   `CLAUDE.md` instruction files and the ADR index pages. Nothing ignored by Git is ever read, so
   a local `.env` or `config.local` cannot be indexed, and gitleaks (roadmap Task 2) already
   scans everything that can be. Production model cards live in MLflow, not in Git, and are
   added in a later step.
2. **The chat deployment may see retrieved passages,** because under decision 1 they are public
   already. This replaces ADR-0008 decision 6 for documentation. It does not change it for BankML
   data, which still never reaches the chat model (mlops ADR-0029).
3. **Chunks follow the documents' structure.** Each H2 or H3 section is a chunk, split at
   paragraph boundaries when it exceeds 1,800 characters. The embedded and searchable text starts
   with the document title and section heading, so a passage keeps its context. Each chunk records
   its path, document type (ADR, runbook, README, architecture, roadmap, other), project, and an
   ADR's status, so superseded decisions can be filtered or flagged.
4. **Retrieval is hybrid; refusal is on vector similarity alone.** A pure vector query decides
   whether anything is close enough. Below the threshold the answer is "I don't know", without
   calling the chat model. Above it, a hybrid query (keyword and vector, fused with RRF) picks
   the passages for the answer. The threshold is calibrated on questions the corpus does and does
   not cover, and recorded in code.
5. **Citations are checked in code, as explanations are (mlops ADR-0029).** The passages go to
   the model labelled `S1` to `S5`. Structured output returns the answer and the labels it cites
   from an enum of exactly those labels. Code rejects an answer that cites nothing, or a label
   that was not given, and maps each label back to its path and section.
6. **Passages are data, not instructions.** The system prompt says so. Task 7 adds a document
   that tries to give the model instructions, and a test that the answer ignores it.
7. **The code is its own Python project, `ai-layer/`.** Indexing, retrieval and the tools of
   Task 5 sit outside both BankML (`mlops/`) and Nexus. Each of those stays deployable without
   the AI layer. It authenticates with `DefaultAzureCredential`: the operator's `az login` today,
   and a managed identity where it runs in Azure. The index is rebuilt by a command, run by the
   operator: changed chunks are uploaded, and chunks whose source is gone are deleted.

## Alternatives considered

**Fixed-size chunks with overlap.**
- Simple, and independent of how a document is written.
- It lost because the lab's documents are already split into decisions, alternatives and
  consequences under headings. A section boundary is a meaning boundary, and a fixed window
  would split "Alternatives considered" from the alternative it describes.

**Refuse on the hybrid score.**
- One query instead of two.
- It lost because an RRF score is a rank, not a similarity (ADR-0008, Phase 0): the best match for
  an unrelated question scores the same as the best match for a related one.

**Let the model decide whether the passages answer the question.**
- No threshold to calibrate.
- It lost as the only guard, because a model given five passages tends to answer from them. It is
  kept as a second guard: the schema has an `answerable` field, and the code honours it.

**Keep documents away from the chat model and answer with extracts only.**
- It would keep ADR-0008 decision 6 intact.
- It lost because extracts are not answers, and under decision 1 the passages are public.

**Put retrieval in `mlops/` or in the Nexus backend.**
- No new project.
- It lost because the MCP server and the copilot both use it, and neither BankML nor Nexus should
  need the Azure AI dependencies to run.

## Consequences

- **A file Git does not track is never searchable**, even if it is useful. That is the price of
  the guarantee that nothing private reaches the chat model.
- **The index lags the repository** until the indexing command is run again. A stale chunk can
  be cited after its document changed.
- **The threshold is a number tuned on a handful of questions.** Task 7's evaluation set
  re-measures it, and a new embedding model needs it recalibrated.
  - On 2026-12-21, ten questions: off-topic ones scored 0.542 to 0.582, covered ones 0.668 to
    0.799, and uncovered ones close to the lab's topics 0.710 to 0.712. No threshold separates
    the last two groups, so `THRESHOLD = 0.62` only stops off-topic questions before any model
    call, and the model's `answerable` has to catch the rest. It caught "Which Kafka topics does
    BankML publish predictions to?".
- **A cited answer can still be wrong.** "Which GPU does the homelab use for model training?"
  was answered "the GTX 1050 Ti", citing the hardware table. ADR-0001 and ADR-0002 say training
  runs on CPU and the GPU is not passed through to any VM. The citation was real, so the code
  check passed; the claim joined two facts no passage joins. The prompt now forbids that, and
  the question is the first entry for Task 7's evaluation set.
- **ADR-0008 decision 6 no longer holds for documentation.** ADR-0008 stays as written, with a
  status note pointing here.
