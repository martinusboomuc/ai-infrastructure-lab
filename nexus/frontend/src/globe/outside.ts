// The services other companies run for the lab, with their own page and the README that says how
// the lab uses them.
const DOCS = "https://github.com/martinusboomuc/ai-infrastructure-lab/blob/main/";

export interface OutsideService {
  id: string;
  name: string;
  does: string;
  page: string;
  readme: string;
}

export const OUTSIDE_SERVICES: OutsideService[] = [
  {
    id: "discord",
    name: "Discord",
    does: "Where alerts and notices arrive.",
    page: "https://discord.com/channels/1483548053096103978/1552287236668784690",
    readme: `${DOCS}infrastructure/homelab/monitoring/README.md#homelab-infrastructure-alerts`,
  },
  {
    id: "github",
    name: "GitHub",
    does: "Code, tests, images and deployments.",
    page: "https://github.com/martinusboomuc/ai-infrastructure-lab",
    readme: `${DOCS}README.md`,
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    does: "The tunnel that publishes MLflow with no open port.",
    page: "https://dash.cloudflare.com",
    readme: `${DOCS}infrastructure/homelab/mlflow/README.md#cloudflare-tunnel-setup-notes-why-the-config-looks-the-way-it-does`,
  },
  {
    id: "tailscale",
    name: "Tailscale",
    does: "The VPN between all the machines.",
    page: "https://login.tailscale.com/admin/machines",
    readme: `${DOCS}docs/network/network-topology.md`,
  },
];
