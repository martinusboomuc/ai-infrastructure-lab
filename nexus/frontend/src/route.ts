import { useEffect, useState } from "react";

// The page is in the address after the #, so the browser's back button and a shared link work.
// `room` is the 3D room this design replaces, one machine and tool at a time.
export const ROUTES = ["globe", "models", "alerts", "services", "room"] as const;
export type Route = (typeof ROUTES)[number];

export function parseRoute(hash: string): Route {
  const name = hash.replace(/^#\/?/, "");
  return ROUTES.find((route) => route === name) ?? "globe";
}

export function navigate(route: Route) {
  location.hash = route === "globe" ? "/" : `/${route}`;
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
