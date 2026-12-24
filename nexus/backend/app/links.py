"""Addresses people open in their own browser. Which tool lives where is not something any live
source reports, so it is written here, and `deploy/k8s/kustomization.yaml` overrides it where the
deployment differs.

The tools behind the lab's sign-in are on the gateway's address (docs/decisions/0022). The others
have a sign-in of their own, on their own port. All of them answer on the VPN only.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

GATEWAY_URL = os.environ.get("GATEWAY_URL", "https://k8s-01.tailfb8c1f.ts.net")

CREDIT_DESK_URL = f"{GATEWAY_URL}/desk"
ARGOCD_URL = f"{GATEWAY_URL}/argocd/"
PROMETHEUS_URL = os.environ.get("PROMETHEUS_UI_URL", f"{GATEWAY_URL}/prometheus")
MLFLOW_URL = os.environ.get("MLFLOW_URL", f"{GATEWAY_URL}/mlflow")

GRAFANA_URL = os.environ.get("GRAFANA_URL", "http://monitoring-01:3000")
ODOO_URL = "http://k8s-01:30084"
N8N_URL = "http://k8s-01:30086"
PROXMOX_URL = "https://pve01:8006"


@dataclass
class QuickLink:
    label: str
    url: str
