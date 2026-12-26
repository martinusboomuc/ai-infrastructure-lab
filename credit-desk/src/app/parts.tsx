import type { ReactNode } from "react";

import type { Area } from "@/lib/auth";
import type { Estimate } from "@/lib/estimate";
import type { Fact } from "@/lib/facts";
import type { Attempt } from "@/lib/work";
import { FEATURES } from "@/lib/words";

import { Band, Rope, Seal } from "./drawings";
import { chance, formatMoment } from "./format";
import { Elapsed } from "./step-form";

/** The number in the middle of a seal, and what it is the chance of. */
export function Chance({ score, children }: { score: number; children: ReactNode }) {
  const { about, number } = chance(score);
  return (
    <div>
      {about ? <p>{about}</p> : null}
      <span className="big number">{number}</span>
      <p>{children}</p>
    </div>
  );
}

/** Each rope is as long as that reason weighed, next to the strongest one. */
export function Moved({ area, estimate }: { area: Area; estimate: Estimate }) {
  const strongest = Math.max(...estimate.reasons.map(({ weight }) => Math.abs(weight)));
  return (
    <>
      <h2>What moved the estimate</h2>
      <ul className="ropes">
        {estimate.reasons.map(({ feature, weight }) => (
          <li key={feature}>
            <div>
              {FEATURES[area][feature] ?? feature}
              <span>{weight > 0 ? "raises" : "lowers"}</span>
            </div>
            <Rope strength={strongest ? Math.abs(weight) / strongest : 0} raises={weight > 0} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <dl>
      {facts.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="number">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Beside a case with nothing to decide yet. */
export function Aside({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="first">
      <h2>{title}</h2>
      {children}
    </aside>
  );
}

export const secondsSince = (attempt: Attempt) =>
  Math.floor((Date.now() - attempt.startedAt) / 1000);

export function WaitingAside({ attempt }: { attempt: Attempt }) {
  return (
    <Aside title="Waiting for the model">
      <p>
        It sleeps when nobody uses it, and takes up to three minutes to start. You can leave this
        page: the work goes on.
      </p>
      <Elapsed elapsed={secondsSince(attempt)} />
    </Aside>
  );
}

/** The paper after the decision. */
export function DecidedSheet({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="sheet">
      <Band />
      <h2>{title}</h2>
      {children}
    </aside>
  );
}

export function Stamp({
  word,
  by,
  at,
  children,
}: {
  word: string;
  by: string | null;
  at: Date | null;
  children?: ReactNode;
}) {
  return (
    <div className="stamp">
      <Seal
        look={{ size: 112, seed: 7, risk: 0.3, lines: 22, palette: "print", weight: 0.6, alpha: 0.8 }}
      />
      <p>
        <b>{word}</b>
        by {by ?? "an unknown person"}
        {at ? (
          <>
            <br />
            {formatMoment(at)}
          </>
        ) : null}
        {children}
      </p>
    </div>
  );
}
