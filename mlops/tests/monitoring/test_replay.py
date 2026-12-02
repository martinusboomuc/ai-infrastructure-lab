"""Replay sender (ADR-0016). Blob storage and HTTP are replaced with in-memory fakes."""

from __future__ import annotations

import io
import urllib.error

import pytest

import bankml.monitoring.replay as replay


def test_next_batch_wraps_at_the_end_of_the_file():
    lines = ["a", "b", "c", "d", "e"]

    batch, next_position = replay.next_batch(lines, position=3, batch_size=4)

    assert batch == ["d", "e", "a", "b"]
    assert next_position == 2


def test_next_batch_never_sends_one_request_twice_in_a_run():
    batch, next_position = replay.next_batch(["a", "b"], position=1, batch_size=10)

    assert batch == ["b", "a"]
    assert next_position == 1


def test_next_batch_of_an_empty_file_is_empty():
    assert replay.next_batch([], position=7, batch_size=10) == ([], 0)


def test_a_request_file_streams_its_lines_and_skips_blank_ones():
    import gzip

    request_file = replay.RequestFile(gzip.compress(b'{"a": 1}\n\n{"a": 2}\n{"a": 3}\n'))

    assert len(request_file) == 3
    assert replay.next_batch(request_file, position=2, batch_size=2) == (
        ['{"a": 3}', '{"a": 1}'],
        1,
    )


class _Response:
    def __init__(self, status):
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_post_request_marks_the_request_as_replay(monkeypatch):
    seen = {}

    def fake_urlopen(request, timeout):
        seen["url"] = request.full_url
        seen["source"] = request.get_header("X-traffic-source")
        seen["auth"] = request.get_header("Authorization")
        return _Response(200)

    monkeypatch.setattr(replay.urllib.request, "urlopen", fake_urlopen)

    status = replay.post_request("https://api.example/", "/predict/credit", "{}", "k" * 32)

    assert status == 200
    assert seen == {
        "url": "https://api.example/predict/credit",
        "source": "replay",
        "auth": "Bearer " + "k" * 32,
    }


def _failing(code, calls):
    def fake_urlopen(request, timeout):
        calls.append(code)
        raise urllib.error.HTTPError(request.full_url, code, "error", {}, io.BytesIO())

    return fake_urlopen


def test_post_request_retries_only_when_no_replica_took_the_request(monkeypatch):
    monkeypatch.setattr(replay.time, "sleep", lambda seconds: None)
    calls = []

    monkeypatch.setattr(replay.urllib.request, "urlopen", _failing(503, calls))
    assert replay.post_request("https://api.example", "/predict/credit", "{}", "key") == 503
    assert len(calls) == 1 + replay._RETRIES

    for code in (500, 504, 422):
        calls.clear()
        monkeypatch.setattr(replay.urllib.request, "urlopen", _failing(code, calls))
        assert replay.post_request("https://api.example", "/predict/credit", "{}", "key") == code
        assert len(calls) == 1


def test_post_request_retries_a_connection_that_failed_before_sending(monkeypatch):
    monkeypatch.setattr(replay.time, "sleep", lambda seconds: None)
    attempts = iter([urllib.error.URLError(ConnectionRefusedError()), _Response(200)])

    def fake_urlopen(request, timeout):
        outcome = next(attempts)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    monkeypatch.setattr(replay.urllib.request, "urlopen", fake_urlopen)

    assert replay.post_request("https://api.example", "/predict/credit", "{}", "key") == 200


def test_post_request_does_not_resend_after_a_timeout(monkeypatch):
    # The ingress holds a request through a cold start after the client gives up, so a resend
    # would be scored and logged a second time (ADR-0027).
    monkeypatch.setattr(replay.time, "sleep", lambda seconds: None)
    calls = []

    def fake_urlopen(request, timeout):
        calls.append(request)
        raise TimeoutError("timed out")

    monkeypatch.setattr(replay.urllib.request, "urlopen", fake_urlopen)

    assert replay.post_request("https://api.example", "/predict/credit", "{}", "key") == 0
    assert len(calls) == 1


def test_wait_until_ready_waits_out_a_cold_start(monkeypatch):
    monkeypatch.setattr(replay.time, "sleep", lambda seconds: None)
    seen = []
    attempts = iter([TimeoutError("timed out"), _Response(200)])

    def fake_urlopen(url, timeout):
        seen.append((url, timeout))
        outcome = next(attempts)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    monkeypatch.setattr(replay.urllib.request, "urlopen", fake_urlopen)

    assert replay.wait_until_ready("https://api.example/") is True
    assert seen[0] == ("https://api.example/health", replay._READY_TIMEOUT_SECONDS)


@pytest.fixture
def fake_store(monkeypatch):
    store = {"lines": [f'{{"applicant_id": {i}}}' for i in range(5)], "cursor": 3}
    monkeypatch.setattr(replay, "load_requests", lambda domain: store["lines"])
    monkeypatch.setattr(replay, "read_cursor", lambda domain: store["cursor"])
    monkeypatch.setattr(
        replay, "write_cursor", lambda domain, position: store.__setitem__("cursor", position)
    )
    monkeypatch.setattr(replay, "wait_until_ready", lambda api_url: True)
    return store


def test_run_replay_sends_a_batch_and_advances_the_cursor(monkeypatch, fake_store):
    sent = []
    monkeypatch.setattr(
        replay, "post_request", lambda url, endpoint, body, key: sent.append(body) or 200
    )

    result = replay.run_replay("credit", "https://api.example", "key", batch_size=3)

    assert sent == ['{"applicant_id": 3}', '{"applicant_id": 4}', '{"applicant_id": 0}']
    assert result["sent"] == 3
    assert result["failed"] == 0
    assert fake_store["cursor"] == 1


def test_run_replay_counts_failures_and_still_moves_on(monkeypatch, fake_store):
    statuses = iter([200, 500, 422])
    monkeypatch.setattr(replay, "post_request", lambda url, endpoint, body, key: next(statuses))

    result = replay.run_replay("credit", "https://api.example", "key", batch_size=3)

    assert result["sent"] == 1
    assert result["failed"] == 2
    assert result["statuses"] == {"200": 1, "422": 1, "500": 1}
    assert fake_store["cursor"] == 1


def test_run_replay_sends_nothing_when_the_api_never_comes_up(monkeypatch, fake_store):
    monkeypatch.setattr(replay, "wait_until_ready", lambda api_url: False)
    sent = []
    monkeypatch.setattr(
        replay, "post_request", lambda url, endpoint, body, key: sent.append(body) or 200
    )

    with pytest.raises(RuntimeError, match="nothing was sent"):
        replay.run_replay("credit", "https://api.example", "key", batch_size=3)

    assert sent == []
    assert fake_store["cursor"] == 3
