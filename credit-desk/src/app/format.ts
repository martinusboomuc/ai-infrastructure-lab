const zone = { timeZone: "Europe/Amsterdam" } as const;
const days = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  ...zone,
});
const hours = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", ...zone });

export const formatDate = (when: Date | string) => days.format(new Date(when));

/** "today at 06:19", or "24 Dec 2026 at 06:19". */
export function formatMoment(when: Date, now = new Date()): string {
  const day = days.format(when) === days.format(now) ? "today" : days.format(when);
  return `${day} at ${hours.format(when)}`;
}

/** The payments' own times have no zone, and are shown as they are. */
export function formatPaidAt(time: string): string {
  const day = new Date(`${time.slice(0, 10)}T12:00:00Z`);
  return `${days.format(day)} at ${time.slice(11, 16)}`;
}

const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const formatWhole = (value: number) => whole.format(value);
export const formatAmount = (value: number) => cents.format(value);

/** A chance as a person would say it. Never 0% or 100%, which a model does not mean. */
export function chance(value: number): { about: string | null; number: string } {
  if (value < 0.01) return { about: "under", number: "1%" };
  if (value > 0.99) return { about: "over", number: "99%" };
  return { about: null, number: `${Math.round(value * 100)}%` };
}

export function formatChance(value: number): string {
  const { about, number } = chance(value);
  return about ? `${about} ${number}` : number;
}
