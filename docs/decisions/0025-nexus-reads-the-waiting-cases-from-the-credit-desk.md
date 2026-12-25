# ADR-0025: Nexus reads how many cases wait from the Credit desk, with the viewer's own session

**Status:** Accepted
**Date:** 2026-12-26

## Context

Nexus is getting a page that shows the path of a loan application, step by step, and how many are
waiting at each step. The applications are in Odoo. Only the Credit desk and n8n read them, each with
its own key.

Nexus is the lab's operations view. ADR-0018 kept the analyst's screen out of it, to limit what each
application can reach. The [frontends roadmap](../roadmap/frontends.md) asks for numbers only: Nexus
never learns who the applicants are.

Both applications are on one address, behind one sign-in, and accept the same roles
([ADR-0022](0022-sign-in-with-entra-id.md)).

## Decision

1. **The Credit desk answers `GET /desk/api/numbers`** with the number of applications in each stage,
   and when the oldest of them was received. It asks Odoo for those two fields and no others, so
   there is no name or amount to leave out.
2. **The Nexus page asks it from the browser,** with the session of the person who is looking. The
   gateway adds the person's token, and the Credit desk verifies it, as on every other request.
3. **Nothing in Nexus gets a key to the CRM,** and the Nexus backend takes no part in it.

## Alternatives considered

**A read-only Odoo key for the Nexus backend.**
- It needs no change in the Credit desk.
- It lost because an Odoo key carries all of its user's rights. Nexus would be able to read every
  name and email address in order to show four numbers, and there would be one more key that expires.

**Counts as Prometheus metrics of the Credit desk.**
- They would have a history, and an alert could fire on a queue that grows.
- It lost because Prometheus is outside the cluster and has no session. The Credit desk would need a
  port open to it, or a token of its own, for numbers that nobody asked to follow over time. This can
  be revisited if someone does.

**The Nexus backend asks the Credit desk, and passes on the person's token.**
- The page would talk to one server only.
- It lost because a service that receives a token should not send it to another one. It also adds a
  step that changes nothing in the answer.

## Consequences

- The Nexus frontend depends on an answer of another application. A test in Nexus compares the stage
  names with those of the Credit desk.
- When the Credit desk or Odoo does not answer, the page still shows the path and says that the
  numbers are not known.
- Anyone with a role in the lab sees the numbers. They could already open the Credit desk.
- The numbers are as fresh as the page's last question. There is no history.
- Card payments have no numbers yet, because nothing keeps them. They come with their own work area.
