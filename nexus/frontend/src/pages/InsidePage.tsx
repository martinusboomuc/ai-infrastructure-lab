import { type ReactNode, useEffect } from "react";
import {
  fetchCluster,
  fetchContainers,
  fetchDatabase,
  type Job,
  type Service,
} from "../api";
import { size } from "../datasets";
import { MACHINE_SIZES } from "../hardware";
import { INSIDE_NAMES, type Inside, since, when } from "../inside";
import { hrefTo, navigate } from "../route";
import { ServiceModel } from "../stage/Stage";
import { usePolling } from "../usePolling";

const POLL_MS = 15_000;
const GB = 2 ** 30;
const COLORS = ["#8f63d8", "#1f9f9f", "#c9962a", "#d0587e", "#8f9bc8"];
const colorOf = (index: number) => COLORS[Math.min(index, COLORS.length - 1)];

function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
  return (
    <table aria-label={label}>
      <thead>
        <tr>
          {head.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function Named({ title, text, color }: { title: string; text: string; color?: string }) {
  return (
    <th scope="row">
      {color && <i aria-hidden="true" style={{ background: color }} />}
      {title}
      {text && <span>{text}</span>}
    </th>
  );
}

// What the rows of the table under it take of the whole, in the same order and colours.
function Bar({ sizes, total }: { sizes: number[]; total: number }) {
  return (
    <div className="shares" aria-hidden="true">
      {sizes.map((bytes, index) => (
        // Shrinks by its size, so the gaps between the parts do not push the last one out.
        <i
          key={index}
          style={{ flex: `0 1 ${(bytes / total) * 100}%`, color: colorOf(index) }}
        >
          <i style={{ width: "100%" }} />
        </i>
      ))}
    </div>
  );
}

const Bad = ({ children }: { children: ReactNode }) => <span className="bad">{children}</span>;

function Docker({ containers, read_at }: Awaited<ReturnType<typeof fetchContainers>>) {
  const { cores, ram } = MACHINE_SIZES["docker-01"];
  const used = containers.reduce((sum, { memory_bytes }) => sum + (memory_bytes ?? 0), 0);
  return (
    <section aria-labelledby="containers">
      <h2 id="containers">Containers</h2>
      <p>
        {used > 0 && `Together they use ${size(used)} of the machine's ${ram} GB of RAM. `}
        Each one is a program with everything it needs, apart from the others.
      </p>
      <Bar sizes={containers.map(({ memory_bytes }) => memory_bytes ?? 0)} total={ram * GB} />
      <Table label="Containers" head={["Container", "RAM", "CPU", "Running for"]}>
        {containers.map((container, index) => (
          <tr key={container.name}>
            <Named title={container.title} text={container.text} color={colorOf(index)} />
            <td>{container.memory_bytes === null ? "–" : size(container.memory_bytes)}</td>
            <td>
              {container.cpu_cores === null
                ? "–"
                : `${((container.cpu_cores / cores) * 100).toFixed(1)}%`}
            </td>
            <td>
              {container.running === false ? (
                <Bad>Stopped</Bad>
              ) : container.started_at === null ? (
                "Not measured"
              ) : (
                since(container.started_at, read_at)
              )}
            </td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

const JOB_STATES: Record<Job["state"], string> = {
  succeeded: "Succeeded",
  failed: "Failed",
  running: "Running now",
  paused: "Paused",
  waiting: "Not run yet",
};

function K3s({ apps, jobs, volumes, read_at }: Awaited<ReturnType<typeof fetchCluster>>) {
  return (
    <>
      <section aria-labelledby="applications">
        <h2 id="applications">Applications</h2>
        <p>
          Argo CD compares each one with the repository and corrects the cluster when they differ. A pod
          is one running copy of a program.
        </p>
        {apps.length === 0 ? (
          <p>Argo CD's state is not measured now.</p>
        ) : (
          <Table label="Applications" head={["Application", "State", "Repository", "Pods"]}>
            {apps.map(({ name, title, text, health, synced, pods }) => (
              <tr key={name}>
                <Named title={title} text={text} />
                <td>{health === "Healthy" ? health : <Bad>{health}</Bad>}</td>
                <td>{synced ? "The same" : <Bad>Differs</Bad>}</td>
                <td>{pods}</td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section aria-labelledby="jobs">
        <h2 id="jobs">Daily jobs</h2>
        <p>Every morning they send the two models known cases and check the answers. Times are Faro's.</p>
        {jobs.length === 0 ? (
          <p>Not measured now.</p>
        ) : (
          <Table label="Daily jobs" head={["Job", "Last run", "Next run"]}>
            {jobs.map(({ name, title, text, state, last_run, next_run }) => (
              <tr key={name}>
                <Named title={title} text={text} />
                <td>
                  {state === "failed" ? <Bad>{JOB_STATES[state]}</Bad> : JOB_STATES[state]}
                  {last_run !== null && <span>{when(last_run, read_at)}</span>}
                </td>
                <td>{next_run === null || state === "paused" ? "–" : when(next_run, read_at)}</td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section aria-labelledby="volumes">
        <h2 id="volumes">Storage</h2>
        <p>
          Space set aside on the machine's SSD for what has to survive a restart. How much is in use is
          not measured.
        </p>
        {volumes.length === 0 ? (
          <p>Not measured now.</p>
        ) : (
          <Table label="Storage" head={["Kept there", "Set aside"]}>
            {volumes.map(({ name, title, size_bytes }) => (
              <tr key={name}>
                <Named title={title} text="" />
                <td>{Math.round(size_bytes / GB)} GB</td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}

function Postgres(database: Awaited<ReturnType<typeof fetchDatabase>>) {
  const { size_bytes, connections, max_connections, memory_share, last_copy_at, parts, read_at } =
    database;
  return (
    <>
      <section aria-labelledby="space">
        <h2 id="space">What takes the space</h2>
        {size_bytes === null ? (
          <p>Nothing measures the database now.</p>
        ) : (
          <>
            <p>
              The database takes {size(size_bytes)} on the SSD. The models themselves are files in Azure
              Blob Storage. Here is what MLflow knows about them.
            </p>
            <Bar sizes={parts.map((part) => part.size_bytes)} total={size_bytes} />
            <Table label="What takes the space" head={["Kept there", "Size"]}>
              {parts.map((part, index) => (
                <tr key={part.name}>
                  <Named title={part.title} text={part.text} color={colorOf(index)} />
                  <td>{(part.size_bytes / 2 ** 20).toFixed(1)} MB</td>
                </tr>
              ))}
            </Table>
          </>
        )}
      </section>
      <section aria-labelledby="work">
        <h2 id="work">How it is working</h2>
        <Table label="How it is working" head={["Measure", "Now"]}>
          <tr>
            <Named title="Open connections" text="Programs keep some open, ready for the next question." />
            <td>
              {connections === null ? "Not measured" : `${connections} of ${max_connections ?? "?"}`}
            </td>
          </tr>
          <tr>
            <Named title="Answered from memory" text="Reads that did not have to wait for the disk." />
            <td>
              {/* Rounded down: 100% would say the disk was never needed. */}
              {memory_share === null
                ? "Not measured"
                : `${(Math.floor(memory_share * 1000) / 10).toFixed(1)}%`}
            </td>
          </tr>
          <tr>
            <Named title="Last copy" text="Every night to Azure Blob Storage, kept for 30 days." />
            <td>{last_copy_at === null ? "Not measured" : when(last_copy_at, read_at)}</td>
          </tr>
        </Table>
      </section>
    </>
  );
}

const TITLES: Record<Inside, { machine: string; text: string }> = {
  docker: {
    machine: "docker-01",
    text: "Runs the containers of docker-01: MLflow, its database and what publishes and measures them.",
  },
  postgres: {
    machine: "docker-01",
    text: "The database behind MLflow: every training run and model version. Odoo has its own.",
  },
  k3s: { machine: "k8s-01", text: "Kubernetes on one machine. The lab's applications run inside it." },
};

// A look inside a service that has no page of its own. It only reads.
export function InsidePage({ id, service }: { id: Inside; service: Service | undefined }) {
  const { machine, text } = TITLES[id];
  const docker = usePolling(fetchContainers, POLL_MS, id === "docker");
  const k3s = usePolling(fetchCluster, POLL_MS, id === "k3s");
  const postgres = usePolling(fetchDatabase, POLL_MS, id === "postgres");
  const { data, error } = { docker, k3s, postgres }[id];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") navigate("homelab", machine);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [machine]);

  return (
    <main className="page inside-page">
      <section className="page-text">
        <nav className="crumbs" aria-label="Where this is">
          <a href={hrefTo("globe")}>Globe</a>
          <a href={hrefTo("homelab")}>Homelab</a>
          <a href={hrefTo("homelab", machine)}>{machine}</a>
        </nav>
        <ServiceModel id={id} hovered={false} />
        <h1>{INSIDE_NAMES[id]}</h1>
        <p>{text}</p>
        {id === "docker" && docker.data && (
          <dl className="figures">
            <dt>Running</dt>
            <dd>
              {docker.data.containers.filter(({ running }) => running).length} of{" "}
              {docker.data.containers.length} containers
            </dd>
          </dl>
        )}
        {id === "k3s" && k3s.data && (
          <dl className="figures">
            <dt>Running</dt>
            <dd>{k3s.data.pods === null ? "Not measured" : `${k3s.data.pods} pods`}</dd>
            <dt>Healthy</dt>
            <dd>
              {k3s.data.apps.filter(({ health }) => health === "Healthy").length} of{" "}
              {k3s.data.apps.length} applications
            </dd>
            <dt>Version</dt>
            <dd>{k3s.data.version?.replace(/^v|\+.*$/g, "") ?? "Not measured"}</dd>
          </dl>
        )}
        {id === "postgres" && postgres.data && (
          <dl className="figures">
            <dt>Version</dt>
            <dd>{postgres.data.version ?? "Not measured"}</dd>
            <dt>Running</dt>
            <dd>
              {postgres.data.started_at === null
                ? "Not measured"
                : `for ${since(postgres.data.started_at, postgres.data.read_at)}`}
            </dd>
          </dl>
        )}
        <p className="aside">This page only reads. Changes are made in the repository.</p>
        {service && (
          <div className="doors">
            <a href={service.readme} target="_blank" rel="noopener">
              README
            </a>
          </div>
        )}
      </section>
      <div className="inside-content">
        {error && (
          <p className="page-notice" role="status">
            {error}. {data ? "These are the last values it gave." : "The page asks again every 15 seconds."}
          </p>
        )}
        {!data && !error && <p role="status">Asking Prometheus.</p>}
        {id === "docker" && docker.data && <Docker {...docker.data} />}
        {id === "postgres" && postgres.data && <Postgres {...postgres.data} />}
        {id === "k3s" && k3s.data && <K3s {...k3s.data} />}
      </div>
    </main>
  );
}
