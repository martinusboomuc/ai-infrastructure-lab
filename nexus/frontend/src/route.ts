import { useEffect, useState } from "react";

// The page is in the address after the #, so the browser's back button and a shared link work.
export const PAGES = ["globe", "homelab", "azure", "models", "alerts", "services"] as const;
export type Page = (typeof PAGES)[number];

export interface Route {
  page: Page;
  // Under homelab, the machine that is open.
  machine: string | null;
}

export function parseRoute(hash: string): Route {
  const [name, machine] = hash.replace(/^#\/?/, "").split("/");
  const page = PAGES.find((known) => known === name) ?? "globe";
  return { page, machine: (page === "homelab" && machine) || null };
}

export function hrefTo(page: Page, machine?: string): string {
  if (page === "globe") return "#/";
  return machine ? `#/${page}/${machine}` : `#/${page}`;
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
