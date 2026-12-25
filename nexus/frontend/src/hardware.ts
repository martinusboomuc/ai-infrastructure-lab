import type { HostHealth } from "./api";

const GB = 2 ** 30;

// What each machine was given, as in infrastructure/homelab/main.tf. hardware.test.ts compares the
// two. How much of it is in use comes from Prometheus.
export const MACHINE_SIZES: Record<string, { cores: number; ram: number; ssd: number }> = {
  "k8s-01": { cores: 2, ram: 5, ssd: 60 },
  "docker-01": { cores: 2, ram: 4, ssd: 40 },
  "monitoring-01": { cores: 1, ram: 2, ssd: 20 },
};
export const SERVER_CORES = 4;
// The SSD sold as 480 GB, and the part Proxmox keeps for its own system (96) and swap (8).
export const SSD_GB = 447;
export const SSD_PROXMOX_GB = 104;

// The two ends of the engraving on each machine's front. The first also marks it in the bars.
export const MACHINE_INKS: Record<string, [string, string]> = {
  "k8s-01": ["#8f63d8", "#d13d78"],
  "docker-01": ["#d9607f", "#c9962a"],
  "monitoring-01": ["#c9962a", "#1f8f8f"],
};

export const inGb = (bytes: number | null | undefined) => (bytes == null ? null : bytes / GB);

// "3.3 of 5 GB", with the decimal only where it says something.
export function amount(used: number | null, total: number): string {
  if (used === null) return `${Math.round(total)} GB`;
  return `${used < 10 ? used.toFixed(1) : Math.round(used)} of ${Math.round(total)} GB`;
}

export interface Share {
  name: string;
  color: string;
  size: number;
  used: number | null;
}

type HealthOf = (id: string) => HostHealth | null | undefined;

const PROXMOX = { name: "Proxmox", color: "#8f9bc8" };

const machineShares = (kind: "ram" | "ssd", used: (id: string) => number | null): Share[] =>
  Object.entries(MACHINE_SIZES).map(([name, sizes]) => ({
    name,
    color: MACHINE_INKS[name][0],
    size: sizes[kind],
    used: used(name),
  }));

export const ramShares = (health: HealthOf): Share[] =>
  machineShares("ram", (id) => inGb(health(id)?.memory_used_bytes));

export const ssdShares = (health: HealthOf): Share[] => [
  ...machineShares("ssd", (id) => inGb(health(id)?.disk_used_bytes)),
  { ...PROXMOX, size: SSD_PROXMOX_GB, used: inGb(health("pve01")?.disk_used_bytes) },
];
