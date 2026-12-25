import type { Service } from "./api";

// Where services run, in the order the pages show them. The ids are those of the catalog.
export interface PlaceInfo {
  id: string;
  title: string;
  text: string;
}

export const MACHINES: PlaceInfo[] = [
  { id: "k8s-01", title: "k8s-01", text: "Applications. The part of the homelab people use." },
  { id: "docker-01", title: "docker-01", text: "Models and containers. A virtual machine: the training data is on its own disk, and Docker is one of the programs it runs." },
  { id: "monitoring-01", title: "monitoring-01", text: "Metrics and alerts." },
];
export const SERVER: PlaceInfo = {
  id: "pve01",
  title: "pve01",
  text: "The physical server itself.",
};
export const PLACES: PlaceInfo[] = [
  ...MACHINES,
  SERVER,
  { id: "azure", title: "Azure", text: "Spain Central. What needs the cloud." },
  { id: "outside", title: "Outside", text: "Services run by others." },
];

export const servicesAt = (services: Service[], place: string) =>
  services.filter((service) => service.place === place);

export const countOf = (count: number) => (count === 1 ? "1 service" : `${count} services`);

// What the live checks say about a group. A service without one is not called running.
export function stateOf(services: Service[]): string {
  const count = (status: Service["status"]) =>
    services.filter((service) => service.status === status).length;
  const up = count("up");
  if (up === services.length) return up === 1 ? "Running" : `All ${up} running`;
  return [
    up > 0 && `${up} running`,
    count("down") > 0 && `${count("down")} not answering`,
    count("unknown") > 0 && `${count("unknown")} not measured`,
  ]
    .filter(Boolean)
    .join(", ");
}
