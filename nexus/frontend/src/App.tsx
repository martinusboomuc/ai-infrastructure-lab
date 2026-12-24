import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AlertsList, AlertsView } from "./AlertsView";
import { BankmlView } from "./BankmlView";
import { fetchAlerts, fetchServices, fetchTopology } from "./api";
import { Hud } from "./Hud";
import { NodeDetailPanel } from "./NodeDetailPanel";
import { alertingKeys, type Selection } from "./selection";
import { ServiceDetailPanel } from "./ServiceDetailPanel";
import { ServicesView } from "./ServicesView";
import { usePolling } from "./usePolling";
import { GlobePage } from "./globe/GlobePage";
import { LIGHT_MODES, useLight } from "./light";
import { navigate, type Route, useRoute } from "./route";
import "./App.css";
import "./shell.css";

// The 3D room the globe replaces. It stays, behind the homelab, until the machines and services
// have their new pages.
const World = lazy(() => import("./world/World"));

const TOPOLOGY_POLL_MS = 10_000;
const CATALOG_POLL_MS = 30_000;

function WorldMode({ onLeave }: { onLeave: () => void }) {
  const topology = usePolling(fetchTopology, TOPOLOGY_POLL_MS);
  const catalog = usePolling(fetchServices, CATALOG_POLL_MS);
  const alerts = usePolling(fetchAlerts, CATALOG_POLL_MS);

  const [selection, setSelection] = useState<Selection | null>(null);
  const [hovered, setHovered] = useState<Selection | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [homeNonce, setHomeNonce] = useState(0);

  const nodes = topology.data;
  const services = catalog.data;

  const alerting = useMemo(
    () => alertingKeys(alerts.data?.alerts ?? [], nodes ?? [], services ?? []),
    [alerts.data, nodes, services],
  );
  const alarm = (alerts.data?.alerts ?? []).some((alert) => !alert.silenced);

  useEffect(() => {
    document.body.style.cursor = hovered ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hovered]);

  const handleSelect = useCallback((next: Selection | null) => setSelection(next), []);
  const handleHover = useCallback((next: Selection | null) => setHovered(next), []);

  if (!nodes || !services) {
    const error = topology.error ?? catalog.error;
    return (
      <div className="world-shell">
        <div className={error ? "graph-error" : "graph-loading"}>
          {error ? `Can't reach the Nexus backend: ${error}` : "Loading the lab…"}
        </div>
      </div>
    );
  }

  // Looked up by id on every render, not captured at click time: a panel left open shows each
  // poll's fresh state, not the snapshot from when it was opened.
  const selectedNode =
    selection?.kind === "node" ? nodes.find((node) => node.id === selection.id) : undefined;
  const selectedService =
    selection?.kind === "service"
      ? services.find((service) => service.id === selection.id)
      : undefined;

  let caption: string | null = null;
  if (hovered?.kind === "node") {
    const node = nodes.find((candidate) => candidate.id === hovered.id);
    if (node) caption = `${node.label} · ${node.online ? "online" : "offline"}`;
  } else if (hovered?.kind === "service") {
    const service = services.find((candidate) => candidate.id === hovered.id);
    if (service) caption = `${service.name} · ${service.layer}`;
  }

  return (
    <div className="world-shell">
      <Suspense fallback={<div className="graph-loading">Building the room…</div>}>
        <World
          nodes={nodes}
          services={services}
          alerting={alerting}
          alarm={alarm}
          selection={selection}
          hovered={hovered}
          homeNonce={homeNonce}
          onSelect={handleSelect}
          onHover={handleHover}
        />
      </Suspense>

      <Hud
        nodes={nodes}
        services={services}
        alerts={alerts.data}
        stale={topology.error ?? catalog.error}
        caption={caption}
        alertsOpen={alertsOpen}
        onToggleAlerts={() => setAlertsOpen((open) => !open)}
        onOverview={() => {
          setSelection(null);
          setHomeNonce((nonce) => nonce + 1);
        }}
        onLeave={onLeave}
      />

      {alertsOpen && (
        <aside className="alerts-drawer">
          <div className="detail-header">
            <div className="detail-label">Alerts</div>
            <button
              className="detail-close"
              onClick={() => setAlertsOpen(false)}
              aria-label="Close alerts"
            >
              &times;
            </button>
          </div>
          {alerts.data ? (
            <AlertsList data={alerts.data} />
          ) : (
            <p className="alerts-empty">
              {alerts.error ? `Alerts did not load: ${alerts.error}` : "Loading alerts…"}
            </p>
          )}
        </aside>
      )}

      {selectedNode && <NodeDetailPanel node={selectedNode} onClose={() => setSelection(null)} />}
      {selectedService && (
        <ServiceDetailPanel service={selectedService} onClose={() => setSelection(null)} />
      )}
    </div>
  );
}

const TABS: { route: Route; name: string }[] = [
  { route: "globe", name: "Globe" },
  { route: "models", name: "Models" },
  { route: "alerts", name: "Alerts" },
  { route: "services", name: "Services" },
];

function App() {
  const route = useRoute();
  const { mode, setMode, dark } = useLight();
  const onGlobe = route === "globe";

  useEffect(() => {
    // The other pages still have their first design, which is dark only.
    document.documentElement.dataset.light = dark || !onGlobe ? "night" : "day";
  }, [dark, onGlobe]);

  return (
    <>
      {route !== "room" && (
        <header className={`shell-header ${onGlobe ? "over-globe" : ""}`}>
          <strong>Nexus</strong>
          <nav aria-label="Pages">
            {TABS.map((tab) => (
              <a
                key={tab.route}
                href={tab.route === "globe" ? "#/" : `#/${tab.route}`}
                aria-current={tab.route === route ? "page" : undefined}
              >
                {tab.name}
              </a>
            ))}
          </nav>
          {onGlobe && (
            <div className="shell-light" role="group" aria-label="Light">
              {LIGHT_MODES.map((option) => (
                <button key={option} aria-pressed={option === mode} onClick={() => setMode(option)}>
                  {option[0].toUpperCase() + option.slice(1)}
                </button>
              ))}
            </div>
          )}
        </header>
      )}
      {/* Kept while other pages show, so coming back does not load the textures again. */}
      <GlobePage light={mode} active={onGlobe} />
      {route === "room" && <WorldMode onLeave={() => navigate("globe")} />}
      {route === "models" && <div className="app"><BankmlView /></div>}
      {route === "alerts" && <div className="app"><AlertsView /></div>}
      {route === "services" && <div className="app"><ServicesView /></div>}
    </>
  );
}

export default App;
