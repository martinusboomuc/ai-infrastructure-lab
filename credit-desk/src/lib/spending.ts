import type { PaymentRequest } from "@/lib/delivery";

const HOUR_MS = 3_600_000;
export const HOURS = 30 * 24;
const BIN_HOURS = 6;

/** A payment of the card, seen from the stopped one. */
export interface Purchase {
  hoursBefore: number;
  amount: number;
  category: string;
  kmFromHome: number;
}

/** The data has local times without a zone. Only the difference between two of them matters. */
const time = (value: string) => Date.parse(`${value}Z`);

const RADIANS = Math.PI / 180;

/** The distance over the ground, in kilometres (haversine). */
function distance(lat1: number, long1: number, lat2: number, long2: number): number {
  const a =
    Math.sin(((lat2 - lat1) * RADIANS) / 2) ** 2 +
    Math.cos(lat1 * RADIANS) *
      Math.cos(lat2 * RADIANS) *
      Math.sin(((long2 - long1) * RADIANS) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** What the card paid in the 30 days before, oldest first. */
export function earlierPurchases({ transaction, history }: PaymentRequest): Purchase[] {
  const now = time(transaction.trans_date_trans_time);
  return history
    .map((paid) => ({
      hoursBefore: (now - time(paid.trans_date_trans_time)) / HOUR_MS,
      amount: paid.amt,
      category: paid.category,
      kmFromHome: distance(transaction.lat, transaction.long, paid.merch_lat, paid.merch_long),
    }))
    .filter(({ hoursBefore }) => hoursBefore >= 0 && hoursBefore <= HOURS)
    .toSorted((a, b) => b.hoursBefore - a.hoursBefore);
}

export function kmFromHome({ transaction: t }: PaymentRequest): number {
  return distance(t.lat, t.long, t.merch_lat, t.merch_long);
}

/** The largest payment in each six hours of the 30 days before, for the small drawing in the queue. */
export function spending(request: PaymentRequest): number[] {
  const bins = Array.from({ length: HOURS / BIN_HOURS }, () => 0);
  for (const { hoursBefore, amount } of earlierPurchases(request)) {
    const bin = Math.max(0, bins.length - 1 - Math.floor(hoursBefore / BIN_HOURS));
    bins[bin] = Math.max(bins[bin]!, Math.round(amount));
  }
  return bins;
}
