"""Replay sender (ADR-0016). Blob storage and HTTP are replaced with in-memory fakes."""

from __future__ import annotations

import io
import json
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
    def __init__(self, status, content=b"{}"):
        self.status = status
        self._content = content

    def read(self):
        return self._content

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

    assert status == (200, b"{}")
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
    assert replay.post_request("https://api.example", "/predict/credit", "{}", "key") == (503, b"")
    assert len(calls) == 1 + replay._RETRIES

    for code in (500, 504, 422):
        calls.clear()
        monkeypatch.setattr(replay.urllib.request, "urlopen", _failing(code, calls))
        answer = replay.post_request("https://api.example", "/predict/credit", "{}", "key")
        assert answer == (code, b"")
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

    assert replay.post_request("https://api.example", "/predict/credit", "{}", "key")[0] == 200


def test_post_request_does_not_resend_after_a_timeout(monkeypatch):
    # The ingress holds a request through a cold start after the client gives up, so a resend
    # would be scored and logged a second time (ADR-0027).
    monkeypatch.setattr(replay.time, "sleep", lambda seconds: None)
    calls = []

    def fake_urlopen(request, timeout):
        calls.append(request)
        raise TimeoutError("timed out")

    monkeypatch.setattr(replay.urllib.request, "urlopen", fake_urlopen)

    assert replay.post_request("https://api.example", "/predict/credit", "{}", "key")[0] == 0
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
        replay, "post_request", lambda url, endpoint, body, key: sent.append(body) or (200, b"")
    )

    result = replay.run_replay("credit", "https://api.example", "key", batch_size=3)

    assert sent == ['{"applicant_id": 3}', '{"applicant_id": 4}', '{"applicant_id": 0}']
    assert result["sent"] == 3
    assert result["failed"] == 0
    assert fake_store["cursor"] == 1


def test_run_replay_counts_failures_and_still_moves_on(monkeypatch, fake_store):
    statuses = iter([200, 500, 422])
    monkeypatch.setattr(replay, "post_request", lambda *_: (next(statuses), b""))

    result = replay.run_replay("credit", "https://api.example", "key", batch_size=3)

    assert result["sent"] == 1
    assert result["failed"] == 2
    assert result["statuses"] == {"200": 1, "422": 1, "500": 1}
    assert fake_store["cursor"] == 1


def test_run_replay_sends_nothing_when_the_api_never_comes_up(monkeypatch, fake_store):
    monkeypatch.setattr(replay, "wait_until_ready", lambda api_url: False)
    sent = []
    monkeypatch.setattr(
        replay, "post_request", lambda url, endpoint, body, key: sent.append(body) or (200, b"")
    )

    with pytest.raises(RuntimeError, match="nothing was sent"):
        replay.run_replay("credit", "https://api.example", "key", batch_size=3)

    assert sent == []
    assert fake_store["cursor"] == 3


@pytest.fixture
def desk(tmp_path, monkeypatch):
    """A desk whose answers the test sets, and what it was sent."""
    monkeypatch.setattr(replay.time, "sleep", lambda seconds: None)
    token = tmp_path / "token"
    token.write_text("job-token\n")
    desk = replay.Desk("http://desk.example/desk/", str(token))
    desk.answers, desk.received = [], []

    def fake_urlopen(request, timeout):
        desk.received.append(request)
        outcome = desk.answers.pop(0) if desk.answers else 201
        if isinstance(outcome, Exception):
            raise outcome
        if outcome >= 400:
            raise urllib.error.HTTPError(request.full_url, outcome, "error", {}, io.BytesIO())
        return _Response(outcome)

    monkeypatch.setattr(replay.urllib.request, "urlopen", fake_urlopen)
    return desk


PAYMENT = '{"transaction_id": "t", "card_id": 4587657402165341815}'


def test_the_desk_gets_the_request_the_answer_and_the_jobs_token(desk):
    assert desk.hand_over(PAYMENT, {"decision": "flag", "score": 0.97})

    [sent] = desk.received
    assert sent.full_url == "http://desk.example/desk/api/payments"
    assert sent.get_header("Authorization") == "Bearer job-token"
    # Every digit of the card's number, which JavaScript would round.
    assert json.loads(sent.data) == {
        "request": {"transaction_id": "t", "card_id": "4587657402165341815"},
        "answer": {"decision": "flag", "score": 0.97},
    }


def test_a_desk_that_is_restarting_is_tried_again(desk):
    desk.answers = [urllib.error.URLError(ConnectionRefusedError()), 502, 201]

    assert desk.hand_over(PAYMENT, {})
    assert len(desk.received) == 3


def test_a_refusal_is_final_and_a_silent_desk_is_given_up_on(desk):
    desk.answers = [401]
    assert not desk.hand_over(PAYMENT, {})
    assert len(desk.received) == 1

    desk.answers = [TimeoutError("timed out")] * 5
    assert not desk.hand_over(PAYMENT, {})
    assert len(desk.received) == 1 + 1 + replay._RETRIES


def test_only_the_stopped_payments_go_to_the_desk(monkeypatch, fake_store):
    fake_store["lines"] = [f'{{"card_id": {i}}}' for i in range(5)]
    answers = iter([(200, b'{"decision": "flag"}'), (200, b'{"decision": "pass"}'), (500, b"")])
    monkeypatch.setattr(replay, "post_request", lambda *_: next(answers))
    handed = []

    class FakeDesk:
        def hand_over(self, body, answer):
            handed.append((body, answer))
            return False

    result = replay.run_replay("fraud", "https://api.example", "key", 3, FakeDesk())

    assert handed == [('{"card_id": 3}', {"decision": "flag"})]
    assert (result["stopped"], result["handed_over"], result["sent"]) == (1, 0, 2)
    # The run goes on and the position moves, whatever the desk says.
    assert fake_store["cursor"] == 1


def test_the_job_fails_at_the_end_when_the_desk_missed_a_payment(monkeypatch):
    monkeypatch.setenv("BANKML_API_URL", "https://api.example")
    monkeypatch.setenv("BANKML_API_KEY", "key")
    monkeypatch.setattr(replay.sys, "argv", ["replay", "--domain", "fraud"])
    result = {"requested": 1000, "failed": 0, "stopped": 10, "handed_over": 9}
    monkeypatch.setattr(replay, "run_replay", lambda *_: result)

    with pytest.raises(SystemExit, match="did not take every"):
        replay.main()

    result["handed_over"] = 10
    replay.main()
