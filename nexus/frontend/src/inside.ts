import type { Service } from "./api";

// The services with no page of their own that Nexus shows from the inside.
export const INSIDE = ["docker", "k3s", "postgres"] as const;
export type Inside = (typeof INSIDE)[number];

export const INSIDE_NAMES: Record<Inside, string> = {
  docker: "Docker",
  k3s: "k3s",
  postgres: "PostgreSQL",
};

export const insideOf = (id: string | null | undefined): Inside | null =>
  INSIDE.find((known) => known === id) ?? null;

// Whether a click on the service has something to offer besides the README.
export const hasDoor = (service: Service) => service.page !== null || insideOf(service.id) !== null;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// How long ago, in the largest unit that still says something.
export function since(started: number, now: number): string {
  const seconds = Math.max(0, now - started);
  const [size, unit] = seconds < HOUR ? [MINUTE, "minute"] : seconds < 2 * DAY ? [HOUR, "hour"] : [DAY, "day"];
  const count = Math.floor(seconds / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

const faro = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", ...options });
const TIME = faro({ hour: "2-digit", minute: "2-digit" });
const DATE = faro({ day: "numeric", month: "short" });

// "today 05:00", by the clock in Faro, where the server is and the schedules are written.
export function when(at: number, now: number): string {
  const day = (seconds: number) => DATE.format(seconds * 1000);
  const name =
    { [day(now - DAY)]: "yesterday", [day(now + DAY)]: "tomorrow", [day(now)]: "today" }[day(at)] ??
    day(at);
  return `${name} ${TIME.format(at * 1000)}`;
}
