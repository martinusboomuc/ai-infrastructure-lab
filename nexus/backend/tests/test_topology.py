"""What the globe asks for every few seconds: who is on the VPN, and near which city."""

from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from app import tailscale, topology

DEVICES = [
    {
        "hostname": "k8s-01",
        "os": "linux",
        "connectedToControl": True,
        "addresses": ["100.64.0.1", "fd7a::1"],
        "clientConnectivity": {"latency": {"Madrid": {"preferred": True, "latencyMs": 9}}},
    },
    {
        "hostname": "localhost",
        "os": "iOS",
        "connectedToControl": True,
        "addresses": ["100.64.0.2"],
        "clientConnectivity": {
            "endpoints": ["203.0.113.7:41641"],
            "latency": {
                "Frankfurt": {"latencyMs": 14},
                "Amsterdam": {"preferred": True, "latencyMs": 4},
            },
        },
    },
    {"hostname": "mac", "os": "macOS", "connectedToControl": False, "addresses": []},
]


class Tailscale:
    """Tailscale's API, as a list of the requests it got."""

    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.status = 200
        self.devices = DEVICES

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/oauth/token"):
            return httpx.Response(200, json={"access_token": "t", "expires_in": 3600})
        self.requests.append(request)
        return httpx.Response(self.status, json={"devices": self.devices})


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr("time.monotonic", lambda: now[0])
    return now


@pytest.fixture
def api(monkeypatch, clock):
    api = Tailscale()
    client = httpx.AsyncClient
    monkeypatch.setattr(
        tailscale.httpx, "AsyncClient", lambda: client(transport=httpx.MockTransport(api))
    )
    monkeypatch.setenv("TS_OAUTH_CLIENT_ID", "id")
    monkeypatch.setenv("TS_OAUTH_CLIENT_SECRET", "secret")
    monkeypatch.setattr(tailscale, "_token", None)
    monkeypatch.setattr(tailscale, "_peers", [])
    monkeypatch.setattr(tailscale, "_failure", None)
    monkeypatch.setattr(tailscale, "_lock", asyncio.Lock())
    for name in ("_answered_at", "_next_request_at"):
        monkeypatch.setattr(tailscale, name, float("-inf"))

    async def no_health():
        return {}

    monkeypatch.setattr(topology, "get_health_by_role", no_health)
    monkeypatch.setattr(topology, "_health_read_at", float("-inf"))
    return api


def nodes() -> dict[str, topology.TopologyNode]:
    return {node.id: node for node in asyncio.run(topology.get_topology())}


def test_a_connected_device_has_the_city_of_its_nearest_relay(api):
    found = nodes()
    assert found["iphone"].place == topology.Place("Rotterdam", 51.92, 4.48)
    assert found["macbook"].place is None
    assert found["k8s-01"].place is None
    assert api.requests[0].url.params["fields"] == "all"


def test_a_relay_without_a_city_leaves_the_device_without_one(api):
    phone = {**DEVICES[1], "clientConnectivity": {"latency": {"Tokyo": {"preferred": True}}}}
    api.devices = [phone]
    assert nodes()["iphone"].online
    assert nodes()["iphone"].place is None


def test_a_phone_on_mobile_data_is_where_the_laptop_is(api):
    phone = {**DEVICES[1], "clientConnectivity": {"latency": {"Warsaw": {"preferred": True}}}}
    laptop = {**DEVICES[2], "connectedToControl": True}
    laptop["clientConnectivity"] = {"latency": {"Amsterdam": {"preferred": True}}}
    api.devices = [phone, laptop]
    assert nodes()["iphone"].place == nodes()["macbook"].place == topology._PLACES["Amsterdam"]


def test_a_phone_alone_has_its_own_city(api):
    api.devices = [
        {**DEVICES[1], "clientConnectivity": {"latency": {"Warsaw": {"preferred": True}}}},
        DEVICES[2],
    ]
    assert nodes()["iphone"].place.name == "Warsaw"


def test_public_addresses_never_leave_the_backend(api):
    peers = asyncio.run(tailscale.get_tailnet_status())
    assert "203.0.113.7" not in json.dumps([vars(peer) for peer in peers])


def test_many_pages_share_one_request(api, clock):
    async def ten_pages():
        await asyncio.gather(*(tailscale.get_tailnet_status() for _ in range(10)))

    asyncio.run(ten_pages())
    assert len(api.requests) == 1
    clock[0] += tailscale._FRESH_S
    asyncio.run(ten_pages())
    assert len(api.requests) == 2


def test_past_the_rate_limit_the_last_answer_stands_and_tailscale_rests(api, clock):
    nodes()
    api.status = 429
    clock[0] += 5
    assert nodes()["iphone"].online
    clock[0] += tailscale._REST_S - 1
    assert nodes()["iphone"].online
    assert len(api.requests) == 2


def test_tailscale_rests_even_when_it_never_answered(api, clock):
    api.status = 429
    for _ in range(3):
        with pytest.raises(httpx.HTTPStatusError):
            nodes()
        clock[0] += 5
    assert len(api.requests) == 1


def test_an_old_answer_does_not_hide_a_failure(api, clock):
    nodes()
    api.status = 500
    clock[0] += tailscale._STALE_S
    with pytest.raises(httpx.HTTPStatusError):
        nodes()
