import { useEffect, useState } from "react";
import { INSIDE_NAMES, type Inside, insideOf } from "./inside";

// The page is in the address after the #, so the browser's back button and a shared link work.
export const PAGES = ["globe", "homelab", "azure", "models", "alerts", "services"] as const;
export type Page = (typeof PAGES)[number];

export interface Route {
  page: Page;
  // Under homelab, the machine that is open.
  machine: string | null;
  // Under a machine, the service shown from the inside.
  inside: Inside | null;
}

export function parseRoute(hash: string): Route {
  const [name, machine, inside] = hash.replace(/^#\/?/, "").split("/");
  const page = PAGES.find((known) => known === name) ?? "globe";
  const open = (page === "homelab" && machine) || null;
  return { page, machine: open, inside: open ? insideOf(inside) : null };
}

export function hrefTo(page: Page, machine?: string, inside?: Inside): string {
  if (page === "globe") return "#/";
  return `#/${[page, machine, inside].filter(Boolean).join("/")}`;
}

const NAMES: Record<Page, string | null> = {
  globe: null,
  homelab: "Homelab",
  azure: "Azure",
  models: "Models",
  alerts: "Alerts",
  services: "Services",
};

// What the browser's tab and history call the page.
export function titleOf({ page, machine, inside }: Route): string {
  const name = inside ? `${INSIDE_NAMES[inside]} on ${machine}` : (machine ?? NAMES[page]);
  return name ? `${name} | Nexus` : "Nexus";
}

export function navigate(page: Page, machine?: string) {
  location.hash = hrefTo(page, machine);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const update = () => setRoute(parseRoute(location.hash));
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  return route;
}
