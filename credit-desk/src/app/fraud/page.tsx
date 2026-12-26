import type { Metadata } from "next";
import Link from "next/link";

import { enter } from "@/app/enter";
import { formatAmount, formatChance, formatDate, formatMoment } from "@/app/format";
import { UpstreamNotice } from "@/app/notice";
import { Shell } from "@/app/shell";
import {
  isPaymentOutcome,
  listPayments,
  paymentNumbers,
  type PaymentNumbers,
  type PaymentRow,
  type PaymentState,
} from "@/lib/payments";
import { kindOf } from "@/lib/words";

export const metadata: Metadata = { title: "Stopped payments" };

const STATES: { state: PaymentState; name: string }[] = [
  { state: "waiting", name: "Waiting" },
  { state: "released", name: "Released" },
  { state: "blocked", name: "Blocked" },
];

export default async function FraudQueue({ searchParams }: PageProps<"/fraud">) {
  const person = await enter("fraud");
  const requested = (await searchParams).show;
  return (
    <Shell person={person} area="fraud">
      <Queue state={isPaymentOutcome(requested) ? requested : "waiting"} />
    </Shell>
  );
}

async function Queue({ state }: { state: PaymentState }) {
  let payments: PaymentRow[];
  let numbers: PaymentNumbers;
  try {
    [payments, numbers] = await Promise.all([listPayments(state), paymentNumbers()]);
  } catch (error) {
    return (
      <>
        <div className="head">
          <h1>Stopped payments</h1>
        </div>
        <UpstreamNotice error={error} />
      </>
    );
  }
  const { counts, lastArrival } = numbers;
  const waiting = state === "waiting";

  return (
    <>
      <div className="head">
        <div>
          <h1>Stopped payments</h1>
          <p>
            The model stops about 1 card payment in 100. You release it or block it.
            {waiting ? " The largest are first." : " The latest decisions are first."}
          </p>
        </div>
        <nav aria-label="Stage" className="stages">
          {STATES.map(({ state: name, name: label }) => (
            <Link
              key={name}
              href={name === "waiting" ? "/fraud" : { pathname: "/fraud", query: { show: name } }}
              aria-current={name === state ? "page" : undefined}
            >
              {label} <span className="count">{counts[name]}</span>
            </Link>
          ))}
        </nav>
      </div>
      {payments.length === 0 ? (
        <p className="empty">
          {waiting ? "No payment is waiting." : `No payment was ${state} yet.`}
        </p>
      ) : (
        <>
          <div className="cols fraud-row" aria-hidden="true">
            <span className="right">Amount</span>
            <span>Payment</span>
            <span>The card in the 30 days before</span>
            <span className="right">Chance of fraud</span>
            <span className="right">{waiting ? "Stopped" : "Decided by"}</span>
          </div>
          <ol className="rows">
            {payments.map((payment) => (
              <li key={payment.id}>
                <Link className="fraud-row" href={`/fraud/${payment.id}`} prefetch={false}>
                  <b className="number">{formatAmount(payment.amount)}</b>
                  <span>
                    <span className="ink">{kindOf(payment.category)}</span>
                    <br />
                    Card ending <span className="number">{payment.cardEnding}</span>
                  </span>
                  <Spending payment={payment} />
                  <span className="right number ink">{formatChance(payment.score)}</span>
                  <span className="right">
                    {waiting ? formatDate(payment.receivedAt) : payment.reviewer}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="note">
        {payments.length < counts[state] ? `These are ${payments.length} of ${counts[state]}. ` : ""}
        {lastArrival
          ? `Payments last arrived ${formatMoment(lastArrival)}.`
          : "Payments arrive once a day, early in the morning. None has arrived yet."}{" "}
        They come from a simulator and are dated 2020. No bank is connected.
      </p>
    </>
  );
}

const WIDTH = 420;
const HEIGHT = 58;

/** The card's own payments, and the stopped one at the end, on one scale. */
function Spending({ payment: { amount, spending } }: { payment: PaymentRow }) {
  const most = Math.max(amount, ...spending);
  const step = (WIDTH - 12) / spending.length;
  const top = (value: number) => Math.round(HEIGHT - Math.max(2, (value / most) * (HEIGHT - 2)));
  const lines = spending
    .map((value, i) => (value ? `M${(i * step + 1).toFixed(1)} ${HEIGHT}V${top(value)}` : ""))
    .join("");
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="earlier" d={lines} />
      <path className="stopped" d={`M${WIDTH - 3} ${HEIGHT}V${top(amount)}`} />
    </svg>
  );
}
