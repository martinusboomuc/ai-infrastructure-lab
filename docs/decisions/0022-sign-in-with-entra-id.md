# ADR-0022: Sign in to the lab's applications with Entra ID, with roles only the owner assigns

**Status:** Accepted
**Date:** 2026-12-24

## Context

[ADR-0021](0021-vm-firewall-on-proxmox.md) closed the local network, so the applications are reached
through the VPN only. Whoever is on the VPN can still use the ones that have no sign-in. The Credit
desk records the name its reviewer types, which proves nothing. Nexus lets anyone start a diagnosis
and approve the message it sends.

What the sign-in has to meet:

- **Creating an account must not give access.** Deciding a credit case is a sensitive action. Nobody
  gets there by signing up, by being invited, or by reaching the page.
- **The server decides.** Hiding a button is not a control.
- **Machines have no person to sign in for them:** Prometheus, the scheduled jobs, n8n, and the MCP
  server on the owner's Mac.
- **Memory is short on `k8s-01`** (ADR-0020), and the lab avoids stored credentials where the
  platform allows it (ADR-0015).

The lab already has an Entra ID directory with one account, the owner's.

## Decision

1. **Entra ID is the identity provider,** with one application for the lab. It accepts accounts of
   the lab's own directory only.
2. **Access is an assignment, and only the owner makes it.** The application requires a role, so
   Entra ID refuses everyone else before the lab sees a request. The assignments are in Terraform,
   and nothing in the applications can create an account or change a role.
3. **Two roles.** An `analyst` reads the pages and decides cases. An `administrator` can also run the
   incident copilot, approve its messages and open the internal tools. A token with no known role is
   refused.
4. **One gateway handles the sign-in,** oauth2-proxy on k3s, called by Traefik for every request. It
   authenticates to Entra ID with its service account token, so there is no client secret. Its one
   secret encrypts the session cookie, and is in Key Vault with the others.
5. **Each application checks the token itself,** its signature, its audience and the role, in the
   code that performs the action. Going around the gateway gives nothing. The reviewer of a decision
   is the person in the token.
6. **A session lasts eight hours,** and is renewed with Entra ID at least once an hour. Removing a
   role takes effect at the next renewal.
7. **HTTPS uses the VPN's certificates.** Entra ID only returns a sign-in to an HTTPS address.
   Traefik gets the certificate for `k8s-01`'s name from Tailscale and renews it.
8. **MLflow and Prometheus are opened through the gateway,** by an administrator. Machines keep the
   direct paths ADR-0021 lists. Grafana, Argo CD, Odoo, n8n and Proxmox keep the sign-in they have.
9. **The MCP server uses a token of the owner's own `az login`.** It has no credential of its own.

## Alternatives considered

**Tailscale's identity headers.** Tailscale can tell an application which user is connecting.
- There is no extra page, no extra service and no password.
- It lost because it identifies the device's owner, not the person at it, and an unlocked laptop
  would be enough to decide a case. The roles would also be in the VPN's policy, not with the
  identities.

**Keycloak or Authentik on the homelab.**
- It would be self-hosted and independent of a vendor.
- It lost because either needs a database and more memory than `k8s-01` has left, and the lab would
  store passwords and run its own recovery and MFA.

**Sign-in written into each application.**
- Every application would be independent, with no gateway to fail.
- It lost because the same security code would exist twice, in Python and in TypeScript, and MLflow
  and Prometheus would still need something in front of them.

**The gateway alone, with the applications trusting its headers.**
- It is less code.
- It lost because any other pod that reaches the application could send the same headers.

**Accounts created by the user, with approval afterwards.**
- It is how most public sites work.
- It lost because it starts from an account that exists and has to be refused. Here the account and
  the role both have to be given first.

## Consequences

- **A new person takes two steps by the owner:** an account in the directory and a role in Terraform.
- **The addresses change** from `http://k8s-01` to `https://k8s-01.tailfb8c1f.ts.net`. The name
  appears in the public certificate logs. It resolves and answers only on the VPN.
- **Signing in depends on Microsoft.** If Entra ID is down, nobody new gets in. Grafana, Argo CD and
  Proxmox still work with their own accounts.
- **The owner's account is the one to protect.** Whoever controls it controls the roles. It needs
  MFA, which the directory's security defaults require.
- **Traefik gets access to the VPN daemon's socket on `k8s-01`,** to ask for certificates. It has to
  be limited to that when it is set up.
- **The direct ports of MLflow and Prometheus stay open to the VPN,** whose devices are all the
  owner's. Before anyone else joins the VPN, its policy has to close them.
