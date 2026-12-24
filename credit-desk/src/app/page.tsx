import Link from "next/link";

import { type Application, isStage, STAGES } from "@/lib/application";
import { signedIn } from "@/lib/auth";
import { countByStage, listApplications } from "@/lib/odoo";

import { formatDate } from "./format";
import { UpstreamNotice } from "./notice";

const OUTCOMES = { granted: "Granted", declined: "Declined" };

export default async function ApplicationsPage({ searchParams }: PageProps<"/">) {
  await signedIn();
  const requested = (await searchParams).stage;
  const stage = isStage(requested) ? requested : "New";

  let applications: Application[];
  try {
    applications = await listApplications();
  } catch (error) {
    return (
      <>
        <h1>Applications</h1>
        <UpstreamNotice error={error} />
      </>
    );
  }
  const counts = countByStage(applications);
  const shown = applications.filter((application) => application.stage === stage);

  return (
    <>
      <h1>Applications</h1>
      <nav aria-label="Stage" className="stages">
        {STAGES.map((name) => (
          <Link
            key={name}
            href={{ pathname: "/", query: { stage: name } }}
            aria-current={name === stage ? "page" : undefined}
          >
            {name} <span className="count">{counts[name]}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="empty">No applications in {stage}.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Applicant</th>
                <th scope="col">Application</th>
                <th scope="col">Received</th>
                <th scope="col">Decision</th>
                <th scope="col">Reviewed by</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((application) => (
                <tr key={application.id}>
                  <th scope="row">
                    <Link href={`/applications/${application.id}`}>{application.name}</Link>
                  </th>
                  <td className="number">{application.applicantId}</td>
                  <td>{formatDate(application.receivedAt)}</td>
                  <td>{application.outcome ? OUTCOMES[application.outcome] : "Open"}</td>
                  <td>{application.reviewer ?? "Not reviewed"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
