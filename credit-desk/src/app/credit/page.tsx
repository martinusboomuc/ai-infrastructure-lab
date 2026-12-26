import type { Metadata } from "next";
import Link from "next/link";

import { enter } from "@/app/enter";
import { Seal } from "@/app/drawings";
import { formatDate, formatWhole } from "@/app/format";
import { UpstreamNotice } from "@/app/notice";
import { Shell } from "@/app/shell";
import { type Application, isStage, type Stage, STAGES } from "@/lib/application";
import { getCase } from "@/lib/cases";
import { creditScores } from "@/lib/drafts";
import { countByStage, listApplications } from "@/lib/odoo";
import { UpstreamError } from "@/lib/upstream";

export const metadata: Metadata = { title: "Loan applications" };

const OUTCOMES = { granted: "Granted", declined: "Declined" };

export default async function CreditQueue({ searchParams }: PageProps<"/credit">) {
  const person = await enter("credit");
  const requested = (await searchParams).stage;
  const stage = isStage(requested) ? requested : "New";
  return (
    <Shell person={person} area="credit">
      <Queue stage={stage} />
    </Shell>
  );
}

async function Queue({ stage }: { stage: Stage }) {
  let applications: Application[];
  let scores: Map<number, number>;
  try {
    [applications, scores] = await Promise.all([listApplications(), creditScores()]);
  } catch (error) {
    return (
      <>
        <div className="head">
          <h1>Loan applications</h1>
        </div>
        <UpstreamNotice error={error} />
      </>
    );
  }
  const counts = countByStage(applications);
  const shown = applications.filter((application) => application.stage === stage);
  const decided = stage === "Decided" || stage === "Letter sent";
  const amounts = decided ? null : await amountsOf(shown);

  return (
    <>
      <div className="head">
        <div>
          <h1>Loan applications</h1>
          <p>
            Open one, ask the model for an estimate, and decide. Nobody is refused by the model.
          </p>
        </div>
        <nav aria-label="Stage" className="stages">
          {STAGES.map((name) => (
            <Link
              key={name}
              href={{ pathname: "/credit", query: { stage: name } }}
              aria-current={name === stage ? "page" : undefined}
            >
              {name} <span className="count">{counts[name]}</span>
            </Link>
          ))}
        </nav>
      </div>
      {shown.length === 0 ? (
        <p className="empty">No applications in {stage}.</p>
      ) : (
        <>
          <div className="cols credit-row" aria-hidden="true">
            <i />
            <span>Applicant</span>
            <span>Application</span>
            <span>{decided ? "Decision" : "Asked for"}</span>
            <span>{decided ? "Decided by" : "Received"}</span>
          </div>
          <ol className="rows">
            {shown.map(({ id, applicantId, name, outcome, reviewer, receivedAt }) => {
              const risk = scores.get(id);
              const amount = amounts?.get(applicantId);
              return (
                <li key={id}>
                  <Link className="credit-row" href={`/credit/${id}`} prefetch={false}>
                    <Seal
                      look={{
                        size: 64,
                        seed: Number(applicantId) % 97 || 1,
                        risk,
                        rough: risk === undefined ? 1.3 : 0.9 + risk,
                        lines: risk === undefined ? 4 : 16,
                        weight: 0.7,
                        alpha: 0.85,
                      }}
                    />
                    <b>{name}</b>
                    <span className="number">{applicantId}</span>
                    {decided ? (
                      <>
                        <span>{outcome ? OUTCOMES[outcome] : "Not recorded"}</span>
                        <span>{reviewer ?? "Not recorded"}</span>
                      </>
                    ) : (
                      <>
                        <span className="number">
                          {amount === undefined ? "Not available" : formatWhole(amount)}
                        </span>
                        <span>{formatDate(receivedAt)}</span>
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </>
  );
}

/** What each applicant asked for. The queue is of use without it, so a case file that cannot be
 * read only leaves the amounts out. */
async function amountsOf(applications: Application[]): Promise<Map<string, number>> {
  const amounts = new Map<string, number>();
  try {
    for (const { applicantId } of applications) {
      const amount = (await getCase(applicantId))?.applicant.AMT_CREDIT;
      if (typeof amount === "number") amounts.set(applicantId, amount);
    }
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
  }
  return amounts;
}
