import {
  siArgo,
  siCloudflare,
  siDiscord,
  siDocker,
  siGithub,
  siGrafana,
  siK3s,
  siMlflow,
  siN8n,
  siOdoo,
  siPostgresql,
  siPrometheus,
  siProxmox,
  siTailscale,
} from "simple-icons";
import type { EmblemKind } from "./emblems";

// For the marks that are black or white, whichever reads on the page.
export const INK = "#e4e9fa";

export interface Brand {
  color: string;
  // A mark from the simple-icons package, on a 24-unit grid. The marks remain their owners'
  // trademarks and only name the service.
  path?: string;
  // A small modelled object, for services with no published mark.
  emblem?: EmblemKind;
}

const mark = (icon: { path: string; hex: string }, color = `#${icon.hex}`): Brand => ({
  path: icon.path,
  color,
});
const object = (emblem: EmblemKind, color: string): Brand => ({ emblem, color });

// By the service's id in the catalog (nexus/backend/app/services.py).
export const BRANDS: Record<string, Brand> = {
  "credit-desk": object("sheet", "#6a4bb0"),
  odoo: mark(siOdoo, "#9d6794"),
  n8n: mark(siN8n, "#e8577f"),
  nexus: object("globe", "#2f7f8f"),
  k3s: mark(siK3s),
  argocd: mark(siArgo),
  "external-secrets": object("key", "#c9962a"),
  mlflow: mark(siMlflow),
  docker: mark(siDocker),
  postgres: mark(siPostgresql),
  cadvisor: object("container", "#1aa6a6"),
  grafana: mark(siGrafana),
  prometheus: mark(siPrometheus),
  // A Prometheus project with no mark of its own.
  pushgateway: mark(siPrometheus, "#c9962a"),
  proxmox: mark(siProxmox),
  "bankml-api": object("bank", "#d8c79c"),
  foundry: object("cluster", "#8b5fd6"),
  "ai-search": object("lens", "#1f8fd0"),
  "azure-blob": object("storage", "#0a84ff"),
  "key-vault": object("safe", "#c9962a"),
  email: object("mail", "#d13d78"),
  discord: mark(siDiscord),
  github: mark(siGithub, INK),
  cloudflare: mark(siCloudflare),
  tailscale: mark(siTailscale, INK),
};
// What pages that are not about a service have beside their title.
export const SUBJECTS: Record<string, Brand> = {
  "loan-application": object("sheet", "#6a4bb0"),
  "card-payment": object("card", "#1f8f9f"),
  "stopped-payments": object("sheet", "#1f8f9f"),
  alerts: object("bell", "#c9962a"),
};
export const UNKNOWN_BRAND = object("container", "#8b93b5");
