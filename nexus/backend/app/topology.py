"""Combines live Tailscale presence with Prometheus health into the node graph the frontend
renders. The known-host table below is this project's one hardcoded piece of homelab-specific
knowledge — everything else (presence, health) is queried live, never assumed.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import httpx

from app.prometheus import HostHealth, get_health_by_role
from app.tailscale import get_tailnet_status

# Tailscale hostname -> (node id, display label, node type, Prometheus `role` label if monitored,
# parent node id). Personal devices (macbook/iphone) have no `role` — they were never added to
# prometheus.yml's node_exporter scrape config, and never will be; their only signal is Tailscale
# presence.
_KNOWN_HOSTS: dict[str, tuple[str, str, str, str | None, str | None]] = {
    "pve01": ("pve01", "Proxmox Host", "host", "proxmox", None),
    "k8s-01": ("k8s-01", "k8s-01", "vm", "k8s-01", "pve01"),
    "docker-01": ("docker-01", "docker-01", "vm", "docker-01", "pve01"),
    "monitoring-01": ("monitoring-01", "monitoring-01", "vm", "monitoring-01", "pve01"),
}
# Keyed by Tailscale `OS`, not `HostName` — a phone's HostName is an unhelpful generic value
# ("localhost" observed in practice), but its OS is a reliable, meaningful signal.
_PERSONAL_DEVICE_OS: dict[str, tuple[str, str]] = {
    "macOS": ("macbook", "MacBook"),
    "iOS": ("iphone", "iPhone"),
}

# Prometheus scrapes every 15 seconds, so asking it more often than this finds nothing new.
_HEALTH_FRESH_S = 10.0


@dataclass
class Place:
    name: str
    latitude: float
    longitude: float


# Tailscale tells which of its relays a device is nearest to, not where the device is. This is the
# city shown for each: the relay's own, except for the two the lab's owner is near.
_PLACES: dict[str, Place] = {
    "Madrid": Place("Faro", 37.02, -7.93),
    "Amsterdam": Place("Rotterdam", 51.92, 4.48),
    "London": Place("London", 51.5, -0.12),
    "Paris": Place("Paris", 48.86, 2.35),
    "Frankfurt": Place("Frankfurt", 50.11, 8.68),
    "Nuremberg": Place("Nuremberg", 49.45, 11.08),
    "Warsaw": Place("Warsaw", 52.23, 21.01),
    "Helsinki": Place("Helsinki", 60.17, 24.94),
}


@dataclass
class TopologyNode:
    id: str
    label: str
    type: str  # host | vm | laptop | phone
    parent: str | None
    online: bool
    tailscale_ip: str | None
    health: HostHealth | None = field(default=None)
    # Personal devices only, while connected, and only where the relay has a city above.
    place: Place | None = None


_health: dict[str, HostHealth] = {}
_health_read_at = float("-inf")


async def _host_health() -> dict[str, HostHealth]:
    global _health, _health_read_at
    if time.monotonic() - _health_read_at >= _HEALTH_FRESH_S:
        _health_read_at = time.monotonic()
        try:
            _health = await get_health_by_role()
        except (httpx.HTTPError, KeyError, ValueError):
            # Prometheus being unreachable, slow, or returning an unexpected shape shouldn't take
            # down presence — a node with no health data still renders, just without
            # CPU/memory/disk figures.
            _health = {}
    return _health


async def get_topology() -> list[TopologyNode]:
    peers = await get_tailnet_status()
    health_by_role = await _host_health()

    nodes = []
    for peer in peers:
        if peer.hostname in _KNOWN_HOSTS:
            node_id, label, node_type, role, parent = _KNOWN_HOSTS[peer.hostname]
            nodes.append(
                TopologyNode(
                    id=node_id,
                    label=label,
                    type=node_type,
                    parent=parent,
                    online=peer.online,
                    tailscale_ip=peer.tailscale_ip,
                    health=health_by_role.get(role) if role else None,
                )
            )
        elif peer.os in _PERSONAL_DEVICE_OS:
            node_id, label = _PERSONAL_DEVICE_OS[peer.os]
            node_type = "laptop" if peer.os == "macOS" else "phone"
            nodes.append(
                TopologyNode(
                    id=node_id,
                    label=label,
                    type=node_type,
                    parent=None,
                    online=peer.online,
                    tailscale_ip=peer.tailscale_ip,
                    place=_PLACES.get(peer.relay or "") if peer.online else None,
                )
            )

    # A phone on mobile data can reach the internet through another country, and then its nearest
    # relay is there. The two devices travel together, so the laptop says where both are.
    laptop = next((node for node in nodes if node.type == "laptop" and node.place), None)
    if laptop:
        for node in nodes:
            if node.type == "phone" and node.online:
                node.place = laptop.place
    return nodes
