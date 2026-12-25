import { useEffect, useState } from "react";
import { HOMELAB } from "./globe/places";
import { isNight } from "./globe/sun";

export type LightMode = "auto" | "day" | "night";
export const LIGHT_MODES: LightMode[] = ["auto", "day", "night"];

const STORED = "nexus-light";

function stored(): LightMode {
  try {
    const value = localStorage.getItem(STORED);
    return LIGHT_MODES.find((mode) => mode === value) ?? "auto";
  } catch {
    return "auto";
  }
}

// Where the sun is, on every page that has something for it to light. "auto" follows the sun over the homelab.
export function useLight() {
  const [mode, setMode] = useState<LightMode>(stored);
  const [night, setNight] = useState(() => isNight(HOMELAB, new Date()));

  useEffect(() => {
    const timer = setInterval(() => setNight(isNight(HOMELAB, new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);

  const change = (next: LightMode) => {
    setMode(next);
    try {
      localStorage.setItem(STORED, next);
    } catch {
      // Without storage the choice lasts until the page closes.
    }
  };
  return { mode, setMode: change, dark: mode === "auto" ? night : mode === "night" };
}
