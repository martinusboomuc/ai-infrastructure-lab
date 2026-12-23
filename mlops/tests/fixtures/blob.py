"""A Blob container in a dict, for tests that publish or read models."""

from __future__ import annotations

import json
from types import SimpleNamespace

from azure.core.exceptions import ResourceNotFoundError


class FakeContainer:
    """Holds what is uploaded, and can fail on a chosen blob."""

    def __init__(self, fail_on: str | None = None):
        self.blobs: dict[str, bytes] = {}
        self.order: list[str] = []
        self.fail_on = fail_on

    def upload_blob(self, name, data, overwrite=False):
        if self.fail_on and self.fail_on in name:
            raise ConnectionError(name)
        assert overwrite
        self.blobs[name] = data
        self.order.append(name)

    def download_blob(self, name):
        if name not in self.blobs:
            raise ResourceNotFoundError(name)
        return SimpleNamespace(readall=lambda: self.blobs[name])

    def json(self, name):
        return json.loads(self.blobs[name])
