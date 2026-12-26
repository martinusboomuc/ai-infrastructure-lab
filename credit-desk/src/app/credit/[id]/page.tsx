import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { GrowingSeal, Seal } from "@/app/drawings";
import { enter } from "@/app/enter";
import { formatChance, formatDate } from "@/app/format";
import { UpstreamNotice } from "@/app/notice";
import { Chance, Facts, Moved, secondsSince } from "@/app/parts";
import { Shell } from "@/app/shell";
import { type Application, parseId } from "@/lib/application";
import { wake } from "@/lib/bankml";
import { getCase } from "@/lib/cases";
import { type CreditWork, creditWork } from "@/lib/drafts";
import type { Estimate } from "@/lib/estimate";
import { describeCase } from "@/lib/facts";
import { getApplication } from "@/lib/odoo";
import { type Attempt, work } from "@/lib/work";
import { creditKey } from "@/lib/workflow";

import { Decision } from "./decision";

export const metadata: Metadata = { title: "Loan application" };

export default async function CreditCasePage({ params }: PageProps<"/credit/[id]">) {
  const person = await enter("credit");
  const id = parseId((await params).id);
  if (id === null) notFound();

  let application: Application | null;
  let kept: CreditWork;
  try {
    [application, kept] = await Promise.all([getApplication(id), creditWork(id)]);
  } catch (error) {
    return (
      <Shell person={person} area="credit">
        <UpstreamNotice error={error} />
      </Shell>
    );
  }
  if (!application) notFound();

  const { stage, applicantId, name, receivedAt } = application;
  const open = stage === "New" || stage === "Scored";
  const attempt = open ? work.attempts.get(creditKey(id)) : undefined;
  // Reading the case takes about as long as the model needs to start.
  if (open && !attempt) wake();

  return (
    <Shell person={person} area="credit">
      <div className="case">
        <div>
          <div className="work">
            <div>
              <Link href={{ pathname: "/credit", query: { stage } }} className="back">
                All applications
              </Link>
              <h1>{name}</h1>
              <p className="sub">
                Application <span className="number">{applicantId}</span>, received{" "}
                {formatDate(receivedAt)}
              </p>
              <CreditSeal
                seed={Number(applicantId) % 97 || 1}
                estimate={kept.estimate}
                attempt={attempt}
                open={open}
              />
            </div>
            <div>
              {kept.estimate ? <Moved area="credit" estimate={kept.estimate} /> : null}
              <h2 className={kept.estimate ? "gap" : undefined}>The case</h2>
              <CaseFacts applicantId={applicantId} />
            </div>
          </div>
          <p className="note">
            Amounts have no currency in the source data. The model also receives the
            applicant&apos;s gender, which is not shown here.
          </p>
        </div>
        <Decision application={application} kept={kept} attempt={attempt} />
      </div>
    </Shell>
  );
}

function CreditSeal({
  seed,
  estimate,
  attempt,
  open,
}: {
  seed: number;
  estimate: Estimate | null;
  attempt: Attempt | undefined;
  open: boolean;
}) {
  const look = { size: 480, seed, scale: true };
  if (!estimate) {
    const waiting = attempt?.error === null;
    return (
      <div className="seal">
        {waiting ? (
          <GrowingSeal look={look} elapsed={secondsSince(attempt)} />
        ) : (
          <Seal look={{ ...look, part: 0.07 }} />
        )}
        <div>
          <p className="state">
            {waiting ? "The model is waking up" : open ? "No estimate yet" : "The estimate was not kept"}
          </p>
        </div>
      </div>
    );
  }
  const { score, threshold, decision } = estimate;
  const flagged = decision === "flag";
  const limit = formatChance(threshold);
  return (
    <>
      <div className="seal">
        <Seal
          look={{ ...look, risk: score, limit: threshold, palette: flagged ? "alarm" : "calm" }}
        />
        <Limit at={threshold} />
        <Chance score={score}>chance that the loan is not repaid</Chance>
      </div>
      <p className="verdict">
        {flagged
          ? `The model asks for a closer look, as it does from ${limit}.`
          : `The model sees no concern. It asks for a closer look from ${limit}.`}
      </p>
    </>
  );
}

/** The number beside the mark on the scale. */
function Limit({ at }: { at: number }) {
  const angle = at * Math.PI * 2 - Math.PI / 2;
  const x = 50 + 52 * Math.cos(angle);
  const y = 50 + 52 * Math.sin(angle);
  return (
    <svg className="limit" viewBox="0 0 100 100" aria-hidden="true">
      <text x={x.toFixed(1)} y={y.toFixed(1)} textAnchor={x >= 50 ? "start" : "end"}>
        {formatChance(at)}
      </text>
    </svg>
  );
}

async function CaseFacts({ applicantId }: { applicantId: string }) {
  let creditCase;
  try {
    creditCase = await getCase(applicantId);
  } catch (error) {
    return <UpstreamNotice error={error} />;
  }
  if (!creditCase) {
    return (
      <p role="alert" className="notice">
        The case file has no applicant {applicantId}. The examples may have been rebuilt since the
        CRM was seeded.
      </p>
    );
  }
  return <Facts facts={describeCase(creditCase)} />;
}
