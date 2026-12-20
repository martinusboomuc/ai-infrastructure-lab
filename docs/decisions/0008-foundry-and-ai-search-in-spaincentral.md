# ADR-0008: Run the AI layer on Foundry and AI Search Free in spaincentral, with Entra ID only

**Status:** Accepted. Decision 6 superseded in part by [ADR-0012](0012-retrieval-over-the-lab-documentation.md): the lab's public documentation may reach the chat deployment.
**Date:** 2026-12-20

## Context

The AI layer roadmap (`docs/roadmap/ai-layer.md`) needs a chat model, an embedding model and a
retrieval index. Phase 0 existed to find out what the subscription allows before anything is
built on it.

- **The subscription is Azure for Students.**
  - It has a spending limit, and it has already blocked Container Registry (mlops ADR-0010) and
    several regions (mlops ADR-0012).
  - The `bankml-budget` of 10 EUR a month is scoped to the whole subscription, so it covers this
    layer too.
- **Quota found on 2026-12-20 (`az cognitiveservices usage list`):**
  - In `spaincentral`, the only chat quota is `gpt-4.1-mini` GlobalStandard (200K tokens a
    minute) and `o4-mini` GlobalStandard.
    - `o4-mini` was deprecated on 2026-11-19.
    - `gpt-5-mini` and `gpt-4o-mini` have zero quota there.
    - So does every DataZoneStandard chat deployment.
  - `text-embedding-3-small` has 1,000K tokens a minute in both GlobalStandard and
    DataZoneStandard.
  - 75K of the `gpt-4.1-mini` quota is held by `martinusboom-5357-resource` in `bankml-data-rg`.
    It is an earlier AI Services account from a Microsoft Applied Skills exercise, and it has API
    keys enabled.
- **Lifecycle:**
  - `gpt-4.1-mini` 2025-04-14 is in Legacy status, with retirement on 2027-04-14.
  - `text-embedding-3-small` version 1 is GA until 2028-02-09.
- **Deployment through the CLI was refused.**
  - Creating the account and the project with `az cognitiveservices` succeeded.
  - Both model deployments were then rejected with:

    ```
    (715-123420) Our system has detected this request as unusual activity for your account.
    ```

  - The same two deployments, on the same account, succeeded minutes later through the Foundry
    portal.
  - The block is applied by Azure's fraud protection per request, and Microsoft does not publish
    its criteria. Why the CLI path was refused is therefore not known.

## Decision

1. **Region `spaincentral`**, the same as BankML, in a separate resource group `ai-layer-rg`.
   This keeps the layer's cost visible on its own and lets it be removed without touching BankML.
2. **One Foundry account, `aiinfralab-foundry`** (kind `AIServices`, S0, project management on),
   with one project, `ai-layer`.
3. **Two deployments:**

   | Deployment | Model | Type | Limit | Where prompts are processed |
   |---|---|---|---|---|
   | `chat` | `gpt-4.1-mini` 2025-04-14 | GlobalStandard | 10K tokens/min | Any Azure region |
   | `embed` | `text-embedding-3-small` 1 | DataZoneStandard | 50K tokens/min | EU Data Zone |

4. **Azure AI Search, Free tier**, `aiinfralab-search`. It has 50 MB and 3 indexes, and only
   one Free service is allowed per subscription.
5. **Entra ID only, no keys.**
   - `disableLocalAuth` is true on both services.
   - The operator holds three data-plane roles, each scoped to its own service:
     `Cognitive Services OpenAI User`, `Search Service Contributor` and
     `Search Index Data Contributor`.
   - Services will authenticate with managed identities (roadmap Task 2).
6. **The chat model receives only what the task needs.**
   - GlobalStandard is the only chat option the quota allows, so prompts may be processed
     outside the EU.
   - An explanation request carries the decision and its reason codes, never an applicant's or a
     transaction's record.
   - The lab's documents go only to the embedding deployment, which stays in the EU Data Zone.
7. **Model deployments are created in the portal** until the CLI path is shown to work. Terraform
   (Task 1) imports them rather than creating them.

**Phase 0 results, 2026-12-20, from the MacBook, authenticated through `az login`:**

| Check | Result |
|---|---|
| Chat, structured output (strict JSON schema) | 2.9 s, 78 tokens in, 52 out; named only the two features it was given |
| Embedding | 0.64 s, 1,536 dimensions |
| Hybrid query over three chunks, worded without the ADR's terms | ADR-0005 ranked first in both the keyword and the vector list (RRF score 0.0333 = 1/61 + 1/61) |
| Index size | 62,971 bytes for three chunks with vectors, so the Free tier holds roughly 2,000 chunks |

## Alternatives considered

**`swedencentral`.**
- It has the widest quota, including `gpt-4o-mini` Standard.
- It lost because `spaincentral` already has the one chat model needed, and both embedding types.
  A second region would split the lab's Azure footprint for no gain.

**Another chat model.**
- `gpt-5-mini` and `gpt-4o-mini` have zero quota in the region, and `o4-mini` is deprecated.
- `gpt-4.1-mini` retires on 2027-04-14. That is after the demo on 2027-01-11, and the deployment
  upgrades automatically when a new default version is available.

**Reuse `martinusboom-5357-resource`.**
- It already has a working `gpt-4.1-mini` deployment.
- It lost because it lives in `bankml-data-rg`, its name is portal-generated, and it has API keys
  enabled. A clean account with keys disabled from the start was cheaper than fixing all three.

**The Anthropic API directly, with local embeddings on `docker-01`.**
- It was held in reserve while the 715 block was unexplained.
- It lost once the portal deployment worked. Foundry keeps model access in the same tenant and
  Entra ID as the rest of the Azure footprint, with no extra key to store.

**pgvector on the MLflow Postgres, or Qdrant on k3s.**
- Both cost nothing.
- Both lost because they make retrieval depend on the homelab. That contradicts Task 8: the demo
  has to work with the homelab off.
- Both also need hybrid ranking built by hand, which AI Search provides.

**AI Search Basic.**
- It has semantic ranking and no storage concern.
- It lost on cost: about 70 EUR a month, seven times the whole budget.

**API keys stored in Key Vault.**
- This is a common pattern.
- It lost because both services support Entra ID. A key that does not exist cannot leak, and
  rotating it never needs doing.

## Consequences

- **No credential for the AI layer exists anywhere.** Running anything against it requires an
  Entra ID identity with the right role.
- **Search scores do not measure relevance.**
  - Hybrid ranking fuses ranks with RRF, so its scores say where a chunk ranked, not how good the
    match was.
  - "I don't know" in Task 4 has to be decided on the vector similarity, measured separately, not
    on the fused score.
- **The Free tier has no SLA**, and it is the subscription's only Free search service.
  - A second index set, for staging, would compete for the same 3 indexes.
- **Task 1 has to import, not create.**
  - Terraform has to bring in the two deployments.
  - If its create path hits the same 715 block, they stay managed in the portal, with
    `ignore_changes` so drift is visible but not fought.
- **`martinusboom-5357-resource` is still live, with keys enabled**, and holds 75K of the
  `gpt-4.1-mini` quota. Deleting it is part of Task 1.
- **The model retires on 2027-04-14.** Before then, the chat deployment has to move to the next
  model with quota, and the evaluation set (Task 7) is what shows whether the replacement is as
  good.
