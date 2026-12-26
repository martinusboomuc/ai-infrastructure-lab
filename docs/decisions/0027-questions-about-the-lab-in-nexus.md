# ADR-0027: Questions about the lab in Nexus, with a limit for each person and day

**Status:** Accepted
**Date:** 2026-12-26

## Context

[ADR-0012](0012-retrieval-over-the-lab-documentation.md) made the lab's documentation answer
questions, with citations checked in code. Until now only its operator could ask: from a terminal,
from Claude Code, or through the incident copilot. The [frontends roadmap](../roadmap/frontends.md)
asks for a question box in Nexus.

That changes who sends text to the language model. The `chat` deployment allows 10,000 tokens a
minute and is shared with the copilot, the explanations and the drafts of the Desk's letters. It is
GlobalStandard, so a prompt may be processed outside the EU
([ADR-0008](0008-foundry-and-ai-search-in-spaincentral.md)).

## Decision

1. **The Nexus backend answers `POST /api/ask`** by calling `ailayer.ask`, the function the command
   line, the MCP server and the copilot already use. The threshold, the prompt and the citation
   checks are the same ones.
2. **Every signed-in person with a role may ask.** The documentation is public, so there is nothing
   in an answer that one role may read and another may not.
3. **Each person has 50 questions a day,** counted by their Entra ID object id and the UTC day. A
   question has at most 300 characters. The model answers one question at a time, and the others
   wait for it.
4. **The count is in the backend's memory.** A restart sets it to zero.
5. **The question is not stored or logged.** The log has the outcome, the similarity, the tokens and
   the time. The page says that a language model in Azure reads the question, and asks people to leave
   out personal data.
6. **The page shows the text of each section cited,** as the model read it, with a link to the
   document. An answer that failed its checks is not shown; the page says that there is none.
7. **The evaluation can run through the endpoint,** with `ai-layer eval --through-nexus`, so what is
   measured is what a person gets.

## Alternatives considered

**A limit in the gateway, by address or by session.**
- It would protect every route at once, before a request reaches the backend.
- It lost because the gateway does not know what a request costs, and a page of Nexus makes many
  that cost nothing. The backend already has the person's verified identity.

**Counts in a database.**
- They would survive a restart.
- It lost because Nexus has no database, and this would be the only reason for one. A question costs
  about 0.001 USD, so a person who gets a second 50 after a restart costs about 0.05 USD more.

**A conversation, where each question builds on the ones before.**
- It is what people expect of a chat.
- It lost because each turn would send the earlier ones again, for more tokens a question, and the
  evaluation covers single questions only. A follow-up can be asked in full.

**Keeping the questions, to learn what the documentation lacks.**
- The refused ones would be a list of what to write next.
- It lost because people type names into a question box whatever the page says, and the lab would
  then hold them. The number of refusals is in the log.

## Consequences

- **A question box is one more way to spend the shared tokens.** Many questions in one minute can
  make a Desk draft or a diagnosis wait. The page says when the model is busy.
- **What a person types leaves the lab,** and code cannot tell a name from a service. The notice is
  the only control.
- **The page is as current as the index,** which a command refreshes after a change in the
  documentation.
- **An answer can be cited and still be wrong,** as ADR-0012 records. The sections beside it are
  there for a person to compare.
- **The limit holds for one backend.** With a second replica each would count apart.
- **An evaluation through the endpoint counts** towards the 50 questions of whoever runs it.
