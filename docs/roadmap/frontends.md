# Roadmap: frontends

A new design for the lab's two web applications, and one sign-in in front of them. Nexus becomes a
globe that shows where the lab runs and opens every service, with pages for decisions, models,
alerts and services. The Credit desk gets the same design and a second work area, for card payments
the fraud model stops.

The design was chosen on 2026-12-24 from a working prototype with live data. The prototype is not in
the repository: it is the reference for the look, not code to copy.

Each task has **exit criteria**: a condition that can be checked. A task is done when its criteria
pass. The work has to be finished by 2027-01-09, so that the demo on 2027-01-11 includes it. Tasks 1
to 4 come first. If time runs out, Task 5 is the first to move after the demo.

The constraints of the [AI layer roadmap](ai-layer.md) apply here too: Azure for Students with a
spending limit, a 10 EUR monthly budget, and no secrets in the repository. New dependencies are at
least two weeks old and pinned.

---

## Task 1: Access

Reaching a service should not be enough to use it. Today some applications rely on the private
network alone, and the Credit desk records a reviewer's name that the reviewer typed.

- [x] A firewall around the three VMs on Proxmox, in Terraform, that admits the VPN and the traffic
      the VMs need between themselves. Nothing changes on the router, which is not the lab's
- [x] An ADR for sign-in: one identity provider for the lab's own applications, HTTPS on the private
      network, and which services sit behind it. Entra ID is the first candidate, because the lab
      already uses it for every workload
- [x] Sign-in on Nexus and the Credit desk, and on the tools that have none of their own
- [x] Two roles, analyst and administrator, checked on the server. An analyst decides cases. Only an
      administrator starts a diagnosis or approves its message
- [x] The reviewer of a decision comes from the session and can no longer be typed
- [x] Machine traffic keeps working without a person: Prometheus, the scheduled jobs, n8n and the
      MCP server
- [x] The [NIS2 mapping](../security/nis2-control-mapping.md) updated with the result

**Exit criteria:** without a session, each protected application answers with a redirect to the
sign-in or a 401. From a device on the local network and outside the VPN, no application on the VMs
answers. An analyst is refused an administrator's action by the server. The scheduled jobs of the
following night succeed, and no Prometheus target is down.

## Task 2: Nexus, the globe and the services

- [x] The globe with day, night and automatic light, stars and clouds, and the homelab, Azure and
      the connected devices on it. The textures are NASA images in the public domain
- [x] A device appears and disappears within a few seconds of joining or leaving the VPN, without
      more calls to Tailscale's API than it allows
- [x] The homelab opens into its three machines, and each machine into its own services
- [x] The service catalog lists all 25 services, each with its page, where it has one, and its README
- [x] Docker, PostgreSQL and k3s get a read-only page inside Nexus with their live state from
      Prometheus. PostgreSQL needs an exporter with a user that can only read statistics
- [x] The old 3D room and its code removed
- [x] A plain page with the same links when the browser cannot draw 3D, keyboard access to
      everything, and no movement for people who ask for less of it
- [x] Self-hosted fonts and textures: the page loads nothing from outside the lab

**Exit criteria:** every link in the catalog opens. The page is usable on the owner's phone and with
the keyboard alone. A phone that joins the VPN appears within five seconds.

## Task 3: Nexus, decisions, models and alerts

- [ ] **Decisions:** the path of a loan application and of a card payment, step by step, with the
      number of cases waiting. Nexus reads numbers only, never who the applicants are
- [x] **Models:** results in plain words, the versions, and the data behind each model: training,
      validation, test and left-out rows, their dates and rate of positives, and every feature. The
      numbers come from the MLflow run of the version in production, not from text in the page
- [x] **Models, try a case:** a form with readable names and units, the answer against the
      threshold, and what moved it
- [x] **Alerts:** what is firing, and the copilot's diagnoses with what it read, what it could not
      read, and who approved the message

**Exit criteria:** the row counts shown for both models equal those of their MLflow runs. A case
scored from the form is logged as test traffic. A diagnosis can be asked for, edited, approved and
sent from the new page.

## Task 4: One desk for credit and fraud

Credit and fraud are different work, done by different people, with the same steps: a model stops a
case, a person decides, and the decision is recorded.

- [ ] An ADR for the fraud queue: one application with two work areas or two applications, where
      fraud cases are kept, and which roles see them. One application is the first candidate, because
      sign-in, review and audit are the same code
- [ ] The new design on the credit work area: the queue, the case, the estimate, the draft and the
      letter
- [ ] The fraud work area: payments the model stopped, the card's recent payments, the estimate and
      its explanation, and a decision to release or block
- [ ] The decision recorded in the BankML API with the person who made it, for both

**Exit criteria:** one loan application and one card payment go from the queue to a recorded decision
by a signed-in person. A failure of any service leaves the case where it was, with the error shown.

## Task 5: Ask the lab

- [ ] A question box in Nexus that answers from the lab's documentation and cites the sections it
      used, with the retrieval of [ADR-0012](../decisions/0012-retrieval-over-the-lab-documentation.md)
- [ ] For signed-in people only, with a limit on questions per person and day

**Exit criteria:** the retrieval evaluation passes through the new endpoint. A question the
documentation does not answer is refused. The limit is tested.

## Task 6: Ready for the demo

- [ ] READMEs of Nexus and the Credit desk, the root README and the screenshots updated
- [ ] `ai-layer check` covers the sign-in and the new pages
- [ ] The whole path rehearsed on the machine and network used for the demo

**Exit criteria:** `ai-layer check --end-to-end` passes on 2027-01-10, and the path is walked twice
without a correction.
