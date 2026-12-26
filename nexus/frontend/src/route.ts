import { useEffect, useState } from "react";
import { type Domain, domainOf, WORDS } from "./bank/words";
import { INSIDE_NAMES, type Inside, insideOf } from "./inside";

// The page is in the address after the #, so the browser's back button and a shared link work.
export const PAGES = ["globe", "homelab", "azure", "decisions", "models", "alerts", "services", "ask"] as const;
export type Page = (typeof PAGES)[number];

export interface Route {
  page: Page;
  // Under homelab, the machine that is open.
  machine: string | null;
  // Under a machine, the service shown from the inside.
  inside: Inside | null;
  // Under decisions and models, whether it is about loans or card payments.
  domain: Domain;
}

export function parseRoute(hash: string): Route {
  const [name, second, third] = hash.replace(/^#\/?/, "").split("/");
  const page = PAGES.find((known) => known === name) ?? "globe";
  const machine = (page === "homelab" && second) || null;
  return {
    page,
    machine,
    inside: machine ? insideOf(third) : null,
    domain: ((page === "models" || page === "decisions") && domainOf(second)) || "credit",
  };
}

export function hrefTo(page: Page, second?: string, inside?: Inside): string {
  if (page === "globe") return "#/";
  return `#/${[page, second, inside].filter(Boolean).join("/")}`;
}

const NAMES: Record<Exclude<Page, "decisions" | "models">, string | null> = {
  globe: null,
  homelab: "Homelab",
  azure: "Azure",
  alerts: "Alerts",
  services: "Services",
  ask: "Ask the lab",
};

// What the browser's tab and history call the page.
export function titleOf({ page, machine, inside, domain }: Route): string {
  if (page === "decisions") return `${WORDS[domain].cases} | Nexus`;
  if (page === "models") return `${WORDS[domain].title} | Nexus`;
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
