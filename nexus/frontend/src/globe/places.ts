import type { Coordinates } from "./sun";

export const HOMELAB: Coordinates = [37.02, -7.93];
export const AZURE: Coordinates = [40.42, -3.7];

// One colour per place and device, the same on the globe and in the panel.
export const COLORS: Record<string, string> = {
  homelab: "#8f6be0",
  azure: "#e0a52e",
  macbook: "#25a6a8",
  iphone: "#e2508a",
};
export const colorOf = (id: string) => COLORS[id] ?? "#8b93b5";
