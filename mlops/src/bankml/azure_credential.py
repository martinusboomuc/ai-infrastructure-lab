"""The process's one Entra ID credential, shared by Blob storage and Foundry.

`DefaultAzureCredential` resolves to the Container App's system-assigned identity when deployed
and to `az login` on the Mac. It caches its tokens, so creating it once per process saves a token
request to the identity endpoint on every call (lab ADR-0011).
"""

from __future__ import annotations

from functools import lru_cache


@lru_cache(maxsize=1)
def credential():
    from azure.identity import DefaultAzureCredential

    return DefaultAzureCredential()
