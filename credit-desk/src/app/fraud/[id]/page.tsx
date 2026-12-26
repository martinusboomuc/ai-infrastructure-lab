import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Seal } from "@/app/drawings";
import { enter } from "@/app/enter";
import { formatAmount, formatChance, formatMoment, formatPaidAt, formatWhole } from "@/app/format";
import { UpstreamNotice } from "@/app/notice";
import { Chance, Facts, Moved } from "@/app/parts";
import { Shell } from "@/app/shell";
import { wake } from "@/lib/bankml";
import type { Fact } from "@/lib/facts";
import { fraudKey } from "@/lib/fraud";
import { getPayment, type Payment } from "@/lib/payments";
import { earlierPurchases, kmFromHome, type Purchase } from "@/lib/spending";
import { kindOf } from "@/lib/words";
import { work } from "@/lib/work";

import { CardChart } from "./chart";
import { Decision } from "./decision";

export const metadata: Metadata = { title: "Stopped payment" };

export default async function PaymentPage({ params }: PageProps<"/fraud/[id]">) {
  const person = await enter("fraud");
  let payment: Payment | null;
  try {
    payment = await getPayment((await params).id);
  } catch (error) {
    return (
      <Shell person={person} area="fraud">
        <UpstreamNotice error={error} />
      </Shell>
    );
  }
  if (!payment) notFound();

  const { id, request, estimate, outcome, cardEnding, receivedAt } = payment;
  const { transaction } = request;
  const attempt = outcome ? undefined : work.attempts.get(fraudKey(id));
  // Reading the case takes about as long as the model's service needs to start.
  if (!outcome && !attempt) wake();
  const purchases = earlierPurchases(request);
  const km = kmFromHome(request);

  return (
    <Shell person={person} area="fraud">
      <div className="case fraud-case">
        <div>
          <Link
            href={outcome ? { pathname: "/fraud", query: { show: outcome } } : "/fraud"}
            className="back"
          >
            All stopped payments
          </Link>
          <h1>
            <span className="number">{formatAmount(transaction.amt)}</span>,{" "}
            {kindOf(transaction.category).toLowerCase().replace(",", "")}
          </h1>
          <p className="sub">
            Card ending <span className="number">{cardEnding}</span>,{" "}
            {formatPaidAt(transaction.trans_date_trans_time)}. Stopped {formatMoment(receivedAt)}.
            <br />
            The model stops the riskiest 1 in 100 payments, which starts at a chance of fraud of{" "}
            {formatChance(estimate.threshold)}.
          </p>
          <CardChart
            purchases={purchases}
            stopped={{
              hoursBefore: 0,
              amount: transaction.amt,
              category: transaction.category,
              kmFromHome: km,
            }}
          />
          <div className="work">
            <div className="seal">
              <Seal
                look={{
                  size: 280,
                  seed: 1 + (Number(cardEnding) % 97),
                  risk: estimate.score,
                  limit: estimate.threshold,
                  scale: true,
                  lines: 30,
                  weight: 0.55,
                  palette: "alarm",
                }}
              />
              <Chance score={estimate.score}>chance of fraud</Chance>
            </div>
            <div>
              <Moved area="fraud" estimate={estimate} />
            </div>
            <div>
              <h2>The card</h2>
              <Facts facts={cardFacts(transaction.category, purchases, km)} />
            </div>
          </div>
        </div>
        <Decision payment={payment} attempt={attempt} />
      </div>
    </Shell>
  );
}

function cardFacts(category: string, purchases: Purchase[], km: number): Fact[] {
  const last = purchases.at(-1);
  const total = purchases.reduce((sum, { amount }) => sum + amount, 0);
  return [
    { label: "Payments in 30 days", value: formatWhole(purchases.length) },
    { label: "Average amount", value: last ? formatAmount(total / purchases.length) : "None" },
    {
      label: "Of this kind",
      value: formatWhole(purchases.filter((paid) => paid.category === category).length),
    },
    {
      label: "In the last day",
      value: formatWhole(purchases.filter((paid) => paid.hoursBefore < 24).length),
    },
    { label: "Last one", value: last ? ago(last.hoursBefore) : "None" },
    { label: "From home", value: `${formatWhole(km)} km` },
  ];
}

function ago(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min earlier`;
  if (hours < 48) return `${Math.round(hours)} h earlier`;
  return `${Math.round(hours / 24)} days earlier`;
}
