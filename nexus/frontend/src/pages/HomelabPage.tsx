import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Service, TopologyNode } from "../api";
import type { Machine } from "../models/rack";
import { amount, inGb, MACHINE_SIZES, SERVER_CORES } from "../hardware";
import { countOf, MACHINES, SERVER, servicesAt, stateOf } from "../places";
import { hrefTo, navigate } from "../route";
import { useStage } from "../stage/context";
import { Datasets } from "./Datasets";
import { Hardware } from "./Hardware";
import { type Choose, ServiceTile } from "./ServiceTile";

const machineOf = (id: string, node: TopologyNode | undefined): Machine => ({
  id,
  online: node?.online ?? false,
  cpu: node?.health?.cpu_pct ?? null,
  memory: node?.health?.memory_pct ?? null,
});

// The machine that keeps the training data.
const DATA_MACHINE = "docker-01";

const percent = (value: number | null | undefined) =>
  value == null ? "Not measured" : `${Math.round(value)}%`;

// The fewest rows that leave none with a single service: four and three, two and two, three.
const rows = (count: number) => (count === 7 ? "four-three" : count === 4 ? "pairs" : "");

// The physical server, opened into its three machines, and each machine into its services.
export function HomelabPage({
  nodes,
  services,
  machine,
  onChoose,
}: {
  nodes: TopologyNode[];
  services: Service[];
  machine: string | null;
  onChoose: Choose;
}) {
  const { drawable, engine, setRack } = useStage();
  const box = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLAnchorElement>());
  const [pointing, setPointing] = useState(false);
  const selected = MACHINES.find(({ id }) => id === machine) ?? null;

  const node = useCallback((id: string) => nodes.find((n) => n.id === id), [nodes]);
  const machines = useMemo(() => MACHINES.map(({ id }) => machineOf(id, node(id))), [node]);

  useEffect(() => {
    if (!box.current || !drawable || nodes.length === 0) return;
    setRack({
      element: box.current,
      host: machineOf(SERVER.id, node(SERVER.id)),
      machines,
      selected: selected?.id ?? null,
      onFrame: () => {
        for (const [id, label] of labels.current) {
          const beside = engine.current?.besideMachine(id);
          if (!beside || !box.current) continue;
          const x = box.current.offsetLeft + beside[0];
          const y = box.current.offsetTop + beside[1];
          label.style.transform = `translate(${x}px, ${y}px) translateY(-50%)`;
        }
      },
    });
  }, [drawable, engine, setRack, machines, node, nodes.length, selected]);
  useEffect(() => () => setRack(null), [setRack]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".service-choice")) return;
      navigate(machine ? "homelab" : "globe");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [machine]);

  const health = selected && node(selected.id)?.health;
  const sizes = selected && MACHINE_SIZES[selected.id];
  const here = selected ? servicesAt(services, selected.id) : [];
  const [proxmox] = servicesAt(services, SERVER.id);

  return (
    <main className={`page split-page homelab-page ${selected ? "machine-open" : ""} ${drawable ? "" : "plain"} ${selected?.id === DATA_MACHINE ? "with-data" : ""}`}>
      <section className="page-text">
        <nav className="crumbs" aria-label="Where this is">
          <a href={hrefTo("globe")}>Globe</a>
          {selected ? <a href={hrefTo("homelab")}>Homelab</a> : <span>Homelab</span>}
          {selected && <span aria-current="page">{selected.id}</span>}
        </nav>
        {selected && sizes ? (
          <>
            <h1>{selected.title}</h1>
            <p>{selected.text}</p>
            <dl className="figures">
              <dt>Services</dt>
              <dd>{stateOf(here)}</dd>
              <dt>CPU</dt>
              <dd>
                {percent(health?.cpu_pct)} of {sizes.cores === 1 ? "1 core" : `${sizes.cores} cores`}
              </dd>
              <dt>RAM</dt>
              <dd>{amount(inGb(health?.memory_used_bytes), sizes.ram)}</dd>
              <dt>SSD</dt>
              <dd>{amount(inGb(health?.disk_used_bytes), sizes.ssd)}</dd>
            </dl>
          </>
        ) : (
          <>
            <h1>Homelab</h1>
            <p>
              Faro, Portugal. One physical server with {SERVER_CORES} cores, split into three machines.
              Choose one to see what runs on it.
            </p>
            {proxmox && (
              <>
                <p className="aside">The server itself runs {proxmox.name}.</p>
                <div className="doors">
                  {proxmox.page && (
                    <a href={proxmox.page} target="_blank" rel="noopener">
                      Open {proxmox.name}
                    </a>
                  )}
                  <a href={proxmox.readme} target="_blank" rel="noopener">
                    README
                  </a>
                </div>
              </>
            )}
          </>
        )}
      </section>

      {drawable && (
        // The same choice as the links beside it, for a pointer on the drawing.
        <div
          className="rack"
          ref={box}
          aria-hidden="true"
          style={{ cursor: pointing ? "pointer" : undefined }}
          onPointerMove={(event) =>
            setPointing(engine.current?.machineAt(event.clientX, event.clientY) != null)
          }
          onPointerLeave={() => {
            engine.current?.leaveRack();
            setPointing(false);
          }}
          onClick={(event) => {
            const id = engine.current?.machineAt(event.clientX, event.clientY);
            if (id) navigate("homelab", id === machine ? undefined : id);
          }}
        />
      )}

      {selected ? (
        <section className={`tiles ${rows(here.length)}`} aria-label={`Services on ${selected.id}`}>
          {here.map((service) => (
            <ServiceTile key={service.id} service={service} onChoose={onChoose} />
          ))}
        </section>
      ) : (
        <section className="machines" aria-label="Machines">
          {MACHINES.map(({ id, text }) => (
            <a
              key={id}
              href={hrefTo("homelab", id)}
              ref={(element) => {
                if (element) labels.current.set(id, element);
                return () => {
                  labels.current.delete(id);
                };
              }}
            >
              <b>{id}</b>
              <span>
                {text.split(".")[0]},{" "}
                {node(id)?.online === false
                  ? "not answering"
                  : countOf(servicesAt(services, id).length)}
              </span>
            </a>
          ))}
        </section>
      )}
      {selected?.id === DATA_MACHINE && <Datasets />}
      {!selected && <Hardware health={(id) => node(id)?.health} />}
    </main>
  );
}
