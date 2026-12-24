import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatDate } from "@/app/format";
import { UpstreamNotice } from "@/app/notice";
import { type Application, parseId, STAGES } from "@/lib/application";
import { signedIn } from "@/lib/auth";
import { getCase } from "@/lib/cases";
import { describeCase } from "@/lib/facts";
import { getApplication } from "@/lib/odoo";

import { Decision } from "./decision";

export const metadata: Metadata = { title: "Application" };

export default async function ApplicationPage({ params }: PageProps<"/applications/[id]">) {
  const person = await signedIn();
  const id = parseId((await params).id);
  if (id === null) notFound();

  let application: Application | null;
  try {
    application = await getApplication(id);
  } catch (error) {
    return <UpstreamNotice error={error} />;
  }
  if (!application) notFound();

  return (
    <>
      <Link href={{ pathname: "/", query: { stage: application.stage } }} className="back">
        All applications
      </Link>
      <h1>{application.name}</h1>
      <p className="subtitle">
        Application <span className="number">{application.applicantId}</span>, received{" "}
        {formatDate(application.receivedAt)}
      </p>
      <ol className="progress" aria-label="Progress">
        {STAGES.map((stage) => (
          <li key={stage} aria-current={stage === application.stage ? "step" : undefined}>
            {stage}
          </li>
        ))}
      </ol>
      <Decision application={application} person={person} />
      <CaseFacts applicantId={application.applicantId} />
    </>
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
  return (
    <div className="facts">
      {describeCase(creditCase).map((group) => (
        <section key={group.title}>
          <h2>{group.title}</h2>
          <dl>
            {group.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="footnote">
        Amounts have no currency in the source data. The model also receives the applicant&apos;s
        gender, which is not shown here.
      </p>
    </div>
  );
}
