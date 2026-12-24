# ADR-0021: Filter the VMs' local network at Proxmox, and admit only the VPN and each other

**Status:** Accepted
**Date:** 2026-12-24

## Context

The lab's services are meant to be used through the VPN. The three VMs are also on the local network
of the building. It is shared, and its router and switches are not the lab's to configure. That
network also gives each VM a public IPv6 address, so what the internet can reach over IPv6 depends
on a router the lab does not control.

Every port a VM publishes is published on that network too. Some of those services have a login of
their own and others do not. Sign-in for the lab's applications is the next decision. It protects a
service from whoever can reach it, and does not reduce who can.

The VMs use the local network for three things:

- Tailscale, which carries everything the owner's devices do;
- Prometheus reading metrics from the other two VMs;
- Nexus and the BankML jobs on `k8s-01` calling MLflow, Prometheus, Grafana and the Pushgateway, and
  the MLflow backup on `docker-01` reporting to the Pushgateway.

The host is administered remotely, through the VPN. A mistake that closes the host cannot
be fixed on site the same day.

## Decision

1. **The Proxmox firewall filters each VM's network interface.** Incoming traffic is dropped unless a
   rule admits it, over IPv4 and IPv6. Outgoing traffic is not filtered.
2. **The rules admit** Tailscale's UDP port from anywhere, and the exact TCP ports one VM needs from
   another, by address. SSH from the local network is not admitted: it goes through the VPN, and the
   Proxmox console remains if the VPN fails.
3. **The rules are in Terraform,** in `infrastructure/homelab/firewall.tf`.
4. **The host itself is not filtered.** Proxmox's default rules admit administration from the local
   network only, which would close it to the VPN. Its web interface and SSH ask for a login.
5. **Turning the firewall on for the host is done by hand, once,** from two files in the repository.
   A timer undoes it if access is lost. Terraform's token can manage VMs and not the host, and stays
   that way.

## Alternatives considered

**A firewall inside each VM,** with nftables or ufw.
- It needs nothing from Proxmox.
- It lost because Docker and k3s write their own rules for the ports they publish, ahead of ufw's. A
  port would look closed in the configuration and be open. A process with root in a VM could also
  turn it off.

**Publishing every service on the VPN address only.**
- No firewall is involved.
- It lost because each service is configured in its own way, a NodePort applies to the whole node,
  and one forgotten service would be open without anything showing it.

**A separate network segment for the lab.**
- It is the usual design, and it would cover the host too.
- It lost because it needs the router or the switch.

**Sign-in alone.**
- It is needed anyway, because the VPN will not always hold only the owner's devices.
- It lost as the only control because exporters and SSH would stay reachable, and a flaw in a
  sign-in page would be exposed to the whole network.

## Consequences

- **The services are reached through the VPN only,** by the names they already have.
- **A new port between VMs needs a rule.** Without it, the caller times out, which does not look like
  a refusal.
- **The rules hold addresses that come from DHCP.** Prometheus already depends on the same ones. A
  VM whose address changes loses its metrics until both files are updated.
- **A device on the local network that takes a VM's address** is admitted to the ports that VM may
  use. Sign-in is the control for that case.
- **The host's own ports are still reachable on the local network,** behind their logins.
