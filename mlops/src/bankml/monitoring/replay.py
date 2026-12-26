"""Replay traffic: post prepared requests to the deployed API so its monitoring has data to judge.

The drift job needs at least `DEFAULT_MIN_CURRENT` logged predictions before PSI means anything,
and the API sees almost no real traffic. This sends a daily batch of held-out applicants, built
by a domain's own replay module (`bankml.features.credit.replay`), through the public prediction
endpoint (ADR-0016). Every replayed request carries `X-Traffic-Source: replay`, which the API
writes into the prediction log, so replayed and real traffic stay separable. It authenticates with
its own key, `BANKML_API_KEY`, which the API knows as the `replay` client (ADR-0017).

The request file and a cursor live in the private `replay` blob container. The cursor records
how far the replay has got, so a missed or repeated run neither skips nor resends applicants; at
the end of the file it wraps around to the start.

Each request is sent once unless the API certainly did not receive it (ADR-0027). The API scales
to zero, and the ingress holds a request through a cold start even after the client has given up,
so a request retried after a timeout is scored twice. The run waits on `/health` until the API is
up before sending anything, and a timed-out request counts as failed rather than being resent.

With `DESK_URL` set, each case the model stops is handed to the desk, where a person decides it
(lab ADR-0026). The desk gets the request and the model's answer, so nothing is scored again. The
job proves who it is with its Kubernetes service account token, read from `DESK_TOKEN_FILE`. The
request file has no outcomes, so none can be sent.
"""

from __future__ import annotations

import argparse
import gzip
import http.client
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Iterator, Sized
from pathlib import Path
from typing import Protocol

from bankml.storage import container_client

AZURE_CONTAINER = "replay"
TRAFFIC_SOURCE_HEADER = "X-Traffic-Source"
DEFAULT_BATCH_SIZE = 200
# A replay run fails when more than this share of its requests fail: a few transient errors are
# tolerated, a broken API or payload is not.
MAX_FAILURE_RATE = 0.1
_RETRIES = 2
_TIMEOUT_SECONDS = 60
# The ingress answers 502 or 503 when no replica took the request; anything else from the server,
# or no answer at all, may come after the prediction was scored and logged.
_RETRY_STATUSES = {502, 503}
# A cold start that loads both models has taken up to about 150 s; the ingress holds a request
# for 240 s.
_READY_TIMEOUT_SECONDS = 240
_DESK_TIMEOUT_SECONDS = 15


def _requests_blob(domain: str) -> str:
    return f"{domain}/requests.jsonl.gz"


def _cursor_blob(domain: str) -> str:
    return f"{domain}/cursor.json"


def _container():
    container = container_client(AZURE_CONTAINER)
    if container is None:
        raise RuntimeError("set AZURE_STORAGE_ACCOUNT_URL or AZURE_STORAGE_CONNECTION_STRING")
    if not container.exists():
        container.create_container()
    return container


def upload_requests(path: Path, domain: str) -> str:
    """Upload a built request file and reset the cursor, since positions in the old file no
    longer mean anything in the new one.
    """
    container = _container()
    with open(path, "rb") as f:
        container.upload_blob(_requests_blob(domain), f, overwrite=True)
    container.upload_blob(_cursor_blob(domain), json.dumps({"position": 0}), overwrite=True)
    return f"{AZURE_CONTAINER}/{_requests_blob(domain)}"


class RequestLines(Sized, Protocol):
    def __iter__(self) -> Iterator[str]: ...


class RequestFile:
    """The downloaded request file, kept compressed and decompressed one line at a time.

    Decompressed, the Fraud file is about 420 MB (ADR-0023), more than the replay pod's memory;
    compressed it is about 75 MB. Each pass over it streams through gzip.
    """

    def __init__(self, compressed: bytes):
        self._compressed = compressed
        self._length: int | None = None

    def __iter__(self) -> Iterator[str]:
        with gzip.open(io.BytesIO(self._compressed), "rt", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    yield line.rstrip("\n")

    def __len__(self) -> int:
        if self._length is None:
            self._length = sum(1 for _ in self)
        return self._length


def load_requests(domain: str) -> RequestFile:
    return RequestFile(_container().download_blob(_requests_blob(domain)).readall())


def read_cursor(domain: str) -> int:
    from azure.core.exceptions import ResourceNotFoundError

    try:
        raw = _container().download_blob(_cursor_blob(domain)).readall()
    except ResourceNotFoundError:
        return 0
    return int(json.loads(raw)["position"])


def write_cursor(domain: str, position: int) -> None:
    _container().upload_blob(
        _cursor_blob(domain), json.dumps({"position": position}), overwrite=True
    )


def next_batch(lines: RequestLines, position: int, batch_size: int) -> tuple[list[str], int]:
    """The next `batch_size` requests from `position`, wrapping at the end of the file, and the
    position the following run starts from. Reads `lines` in one pass, keeping only the batch.
    """
    total = len(lines)
    if not total:
        return [], 0
    order = [(position + i) % total for i in range(min(batch_size, total))]
    wanted = set(order)
    found = {i: line for i, line in enumerate(lines) if i in wanted}
    return [found[i] for i in order], (position + len(order)) % total


def wait_until_ready(api_url: str) -> bool:
    """Wait for `/health` to answer 200, through a cold start if the API has scaled to zero.
    `/health` logs nothing, so waiting on it cannot duplicate a prediction."""
    for attempt in range(_RETRIES + 1):
        try:
            with urllib.request.urlopen(
                f"{api_url.rstrip('/')}/health", timeout=_READY_TIMEOUT_SECONDS
            ) as response:
                if response.status == 200:
                    return True
        except OSError:  # HTTPError and URLError included
            pass
        time.sleep(2**attempt)
    return False


def post_request(api_url: str, endpoint: str, body: str, api_key: str) -> tuple[int, bytes]:
    """POST one request. Returns the final HTTP status and the answer, or 0 when there was none.

    It is retried only when the API certainly did not score it: the connection failed before the
    request was sent, or the ingress answered 502 or 503. A timeout or a dropped connection after
    sending is not retried, because the prediction may already be in the log.
    """
    request = urllib.request.Request(
        f"{api_url.rstrip('/')}{endpoint}",
        data=body.encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            TRAFFIC_SOURCE_HEADER: "replay",
        },
        method="POST",
    )
    status = 0
    for attempt in range(_RETRIES + 1):
        try:
            with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as exc:
            status = exc.code
            if status not in _RETRY_STATUSES:
                return status, b""
        except urllib.error.URLError:
            # urlopen raises URLError only while connecting and sending, before any answer.
            status = 0
        except (OSError, http.client.HTTPException):
            # A timeout or a dropped connection while waiting for the answer.
            return 0, b""
        time.sleep(2**attempt)
    return status, b""


class Desk:
    """Where the cases the model stops wait for a person."""

    def __init__(self, url: str, token_file: str):
        self._url = f"{url.rstrip('/')}/api/payments"
        self._token_file = Path(token_file)

    def hand_over(self, body: str, answer: dict) -> bool:
        """Give the desk one case. False when it did not take it.

        Trying again is safe, because the desk adds a payment once.
        """
        request = json.loads(body)
        # Longer than a JavaScript number can hold exactly.
        request["card_id"] = str(request["card_id"])
        data = json.dumps({"request": request, "answer": answer}).encode("utf-8")
        for attempt in range(_RETRIES + 1):
            if attempt:
                time.sleep(2**attempt)
            post = urllib.request.Request(
                self._url,
                data=data,
                headers={
                    "Content-Type": "application/json",
                    # Read each time: Kubernetes replaces the token while the job runs.
                    "Authorization": f"Bearer {self._token_file.read_text().strip()}",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(post, timeout=_DESK_TIMEOUT_SECONDS):
                    return True
            except urllib.error.HTTPError as exc:
                if exc.code < 500:
                    print(f"the desk refused a payment: HTTP {exc.code}", file=sys.stderr)
                    return False
            except (OSError, http.client.HTTPException):
                pass
        return False


def run_replay(
    domain: str,
    api_url: str,
    api_key: str,
    batch_size: int = DEFAULT_BATCH_SIZE,
    desk: Desk | None = None,
) -> dict:
    if not wait_until_ready(api_url):
        raise RuntimeError(f"{api_url} did not answer /health; nothing was sent")
    lines = load_requests(domain)
    position = read_cursor(domain)
    batch, next_position = next_batch(lines, position, batch_size)

    statuses: dict[int, int] = {}
    stopped = handed_over = 0
    for body in batch:
        status, content = post_request(api_url, f"/predict/{domain}", body, api_key)
        statuses[status] = statuses.get(status, 0) + 1
        if desk is None or status != 200:
            continue
        answer = json.loads(content)
        if answer["decision"] == "flag":
            stopped += 1
            handed_over += desk.hand_over(body, answer)

    sent = statuses.get(200, 0)
    failed = len(batch) - sent
    # The cursor moves on even past failures: resending the same applicants would log them
    # twice, which skews drift more than a few missing ones do.
    write_cursor(domain, next_position)
    return {
        "domain": domain,
        "requested": len(batch),
        "sent": sent,
        "failed": failed,
        "statuses": {str(k): v for k, v in sorted(statuses.items())},
        "position": position,
        "next_position": next_position,
        "file_size": len(lines),
        **({} if desk is None else {"stopped": stopped, "handed_over": handed_over}),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--domain", default="credit")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    args = parser.parse_args()

    desk_url = os.environ.get("DESK_URL")
    result = run_replay(
        args.domain,
        os.environ["BANKML_API_URL"],
        os.environ["BANKML_API_KEY"],
        args.batch_size,
        Desk(desk_url, os.environ["DESK_TOKEN_FILE"]) if desk_url else None,
    )
    print(json.dumps(result, indent=2))
    if result["requested"] and result["failed"] / result["requested"] > MAX_FAILURE_RATE:
        sys.exit(1)
    if result.get("handed_over", 0) < result.get("stopped", 0):
        sys.exit("the desk did not take every stopped payment")


if __name__ == "__main__":
    main()
