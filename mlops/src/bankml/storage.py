"""Blob container clients for the `bankmldvcstore` account, from whichever credential is set.

Two ways in, one function:

- `AZURE_STORAGE_ACCOUNT_URL` (for example `https://bankmldvcstore.blob.core.windows.net`):
  Entra ID through `DefaultAzureCredential`. The deployed Container App uses this with its
  system-assigned identity, so it holds no storage secret (lab ADR-0011). On the Mac the same
  path picks up `az login`.
- `AZURE_STORAGE_CONNECTION_STRING`: the account key. Still what the homelab consumers on
  `docker-01` and k3s use, until they have an Entra ID identity of their own.

The URL wins when both are set. Neither set means Blob is not configured, and callers treat that
as "local only", not as an error.
"""

from __future__ import annotations

import os
from functools import lru_cache
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from azure.storage.blob import ContainerClient

ACCOUNT_URL_ENV_VAR = "AZURE_STORAGE_ACCOUNT_URL"
CONNECTION_STRING_ENV_VAR = "AZURE_STORAGE_CONNECTION_STRING"


@lru_cache(maxsize=1)
def _credential():
    """One credential per process. It caches its token, so reusing it saves a token request to
    the managed identity endpoint on every prediction.
    """
    from azure.identity import DefaultAzureCredential

    return DefaultAzureCredential()


def container_client(name: str) -> ContainerClient | None:
    """A client for container `name`, or None when no storage credential is configured."""
    from azure.storage.blob import ContainerClient

    account_url = os.environ.get(ACCOUNT_URL_ENV_VAR)
    if account_url:
        return ContainerClient(account_url, container_name=name, credential=_credential())
    connection_string = os.environ.get(CONNECTION_STRING_ENV_VAR)
    if connection_string:
        return ContainerClient.from_connection_string(connection_string, container_name=name)
    return None
