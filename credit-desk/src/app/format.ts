const dates = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/Amsterdam",
});

export function formatDate(iso: string): string {
  return dates.format(new Date(iso));
}
