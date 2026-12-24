import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { fetchTopology, type TopologyNode } from "../api";
import type { LightMode } from "../light";
import { navigate } from "../route";
import { usePolling } from "../usePolling";
import type { GlobeHandle } from "./Globe";
import { OUTSIDE_SERVICES, type OutsideService } from "./outside";
import { colorOf } from "./places";
import { ServiceCard } from "./ServiceCard";
import "./globe.css";

// three.js is most of the bundle. The page shows its words first and the globe when it arrives.
const Globe = lazy(() => import("./Globe"));

// Short enough for a device to show up within five seconds of joining the VPN. The backend asks
// Tailscale at its own pace, however many pages are open.
const POLL_MS = 2_500;

const NEVER: TopologyNode[] = [];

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

export function GlobePage({ light, active }: { light: LightMode; active: boolean }) {
  const topology = usePolling(fetchTopology, POLL_MS, active);
  const [drawable, setDrawable] = useState(canDraw3d);
  const [near, setNear] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [card, setCard] = useState<{ service: OutsideService; anchor: HTMLElement } | null>(null);
  const globe = useRef<GlobeHandle>(null);

  const nodes = topology.data ?? NEVER;
  const machines = nodes.filter((node) => node.type === "vm");
  const running = machines.filter((node) => node.online).length;
  const devices = useMemo(
    () =>
      nodes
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
    navigate(place === "homelab" ? "room" : "services");
    setLeaving(false);
  }, []);
  const choose = useCallback(
    (service: OutsideService, anchor: HTMLElement) => setCard({ service, anchor }),
    [],
  );
  const lost = useCallback(() => setDrawable(false), []);
  const close = useCallback(() => setCard(null), []);

  const homelabState = topology.data
    ? `${running} of ${machines.length} machines on`
    : topology.error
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
            handle={globe}
            light={light}
            devices={devices}
            active={active}
            onPlace={open}
            onOutside={choose}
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
        {topology.error && topology.data && (
          <p className="globe-stale" role="status">
            Nexus is not answering: {topology.error}. This is the last answer.
          </p>
        )}
        {topology.error && !topology.data && (
          <p className="globe-stale" role="status">
            Nexus did not answer: {topology.error}.
          </p>
        )}
        {!drawable && (
          <>
            <h2>Run by others</h2>
            <ul className="globe-outside">
              {OUTSIDE_SERVICES.map((service) => (
                <li key={service.id}>
                  <a href={service.page} target="_blank" rel="noopener">
                    {service.name}
                  </a>
                  <span className="state">{service.does}</span>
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
      {card && <ServiceCard {...card} onClose={close} />}
    </main>
  );
}
