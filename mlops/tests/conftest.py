"""Shared test setup."""

import pytest


@pytest.fixture(autouse=True)
def _no_storage_account_url(monkeypatch):
    # An account URL in the developer's shell would route every Blob mock in these tests through
    # Entra ID instead of the connection string they patch (bankml.storage).
    monkeypatch.delenv("AZURE_STORAGE_ACCOUNT_URL", raising=False)
