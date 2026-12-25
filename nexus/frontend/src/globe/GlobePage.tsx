import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import type { Service, TopologyNode } from "../api";
import { Losses, whenVisible } from "../context-loss";
import type { LightMode } from "../light";
import type { Choose } from "../pages/ServiceTile";
import { servicesAt } from "../places";
import { navigate } from "../route";
import type { GlobeHandle } from "./Globe";
import { colorOf } from "./places";
import "./globe.css";

// three.js is most of the bundle. The page shows its words first and the globe when it arrives.
const Globe = lazy(() => import("./Globe"));

function canDraw3d(): boolean {
  try {
    return document.createElement("canvas").getContext("webgl2") !== null;
  } catch {
    return false;
  }
}

function Row({
  id,
  name,
  state,
  on,
  onClick,
}: {
  id: string;
  name: string;
  state: string;
  on: boolean;
  onClick?: () => void;
}) {
  return (
    <li>
      <i
        aria-hidden="true"
        style={{ borderColor: colorOf(id), background: on ? colorOf(id) : "transparent" }}
      />
      {onClick ? <button onClick={onClick}>{name}</button> : <span>{name}</span>}
      <span className="state">{state}</span>
    </li>
  );
}

export function GlobePage({
  light,
  active,
  nodes,
  error,
  services,
  onChoose,
}: {
  light: LightMode;
  active: boolean;
  // Null until Nexus has answered once.
  nodes: TopologyNode[] | null;
  error: string | null;
  services: Service[];
  onChoose: Choose;
}) {
  const [drawable, setDrawable] = useState(canDraw3d);
  const [losses] = useState(() => new Losses());
  const [attempt, setAttempt] = useState(0);
  const [near, setNear] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const globe = useRef<GlobeHandle>(null);

  const machines = (nodes ?? []).filter((node) => node.type === "vm");
  const running = machines.filter((node) => node.online).length;
  const devices = useMemo(
    () =>
      (nodes ?? [])
        .filter((node) => node.type === "laptop" || node.type === "phone")
        .sort((a, b) => a.type.localeCompare(b.type))
        .map((node) => ({
          id: node.id,
          name: node.label,
          online: node.online,
          place: node.place && {
            name: node.place.name,
            coordinates: [node.place.latitude, node.place.longitude] as const,
          },
        })),
    [nodes],
  );

  const open = useCallback(async (place: "homelab" | "azure") => {
    setLeaving(true);
    await globe.current?.diveTo(place);
    navigate(place);
    setLeaving(false);
  }, []);
  const lost = useCallback(async () => {
    if (!losses.tryAgain()) return setDrawable(false);
    await whenVisible();
    setAttempt((count) => count + 1);
  }, [losses]);

  const homelabState = nodes
    ? `${running} of ${machines.length} machines on`
    : error
      ? "No answer"
      : "Asking";

  return (
    <main
      className={`globe-page ${near ? "near" : ""} ${leaving ? "leaving" : ""} ${drawable ? "" : "plain"}`}
      hidden={!active}
    >
      {drawable && (
        <Suspense fallback={null}>
          <Globe
            key={attempt}
            handle={globe}
            light={light}
            devices={devices}
            active={active}
            onPlace={open}
            services={services}
            onOutside={onChoose}
            onNear={setNear}
            onLost={lost}
          />
        </Suspense>
      )}

      <section className="globe-panel">
        <h1>Where the lab runs</h1>
        <p>A homelab in Portugal, a cloud in Spain, and the devices connected to them.</p>
        <ul aria-label="Places and devices">
          <Row
            id="homelab"
            name="Homelab"
            state={homelabState}
            on={running > 0}
            onClick={() => open("homelab")}
          />
          <Row
            id="azure"
            name="Azure"
            state="Spain Central"
            on
            onClick={() => open("azure")}
          />
          {devices.map((device) => (
            <Row
              key={device.id}
              id={device.id}
              name={device.name}
              state={
                !device.online
                  ? "Not connected"
                  : device.place
                    ? `On the VPN, ${device.place.name}`
                    : "On the VPN"
              }
              on={device.online}
            />
          ))}
        </ul>
        {error && nodes && (
          <p className="globe-stale" role="status">
            Nexus is not answering: {error}. This is the last answer.
          </p>
        )}
        {error && !nodes && (
          <p className="globe-stale" role="status">
            Nexus did not answer: {error}.
          </p>
        )}
        {!drawable && (
          <>
            <h2>Run by others</h2>
            <ul className="globe-outside">
              {servicesAt(services, "outside").map((service) => (
                <li key={service.id}>
                  <a href={service.page ?? service.readme} target="_blank" rel="noopener">
                    {service.name}
                  </a>
                  <span className="state">{service.description}</span>
                </li>
              ))}
            </ul>
            <p className="globe-stale">This browser cannot draw the globe, so its links are here.</p>
          </>
        )}
      </section>

      {drawable && (
        <div className="globe-zoom" role="group" aria-label="Zoom">
          <button onClick={() => globe.current?.zoomBy(0.5)} aria-label="Zoom in">
            +
          </button>
          <button onClick={() => globe.current?.zoomBy(-0.5)} aria-label="Zoom out">
            &minus;
          </button>
        </div>
      )}
    </main>
  );
}
