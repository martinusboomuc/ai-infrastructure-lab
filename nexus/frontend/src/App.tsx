import { useCallback, useState } from "react";
import { AlertsView } from "./AlertsView";
import { focusPage, useArrival } from "./arrival";
import { fetchServices, fetchTopology, type Service } from "./api";
import { BankmlView } from "./BankmlView";
import { GlobePage } from "./globe/GlobePage";
import { LIGHT_MODES, useLight } from "./light";
import { AzurePage } from "./pages/AzurePage";
import { hasDoor } from "./inside";
import { HomelabPage } from "./pages/HomelabPage";
import { InsidePage } from "./pages/InsidePage";
import { ServicesPage } from "./pages/ServicesPage";
import { hrefTo, type Page, useRoute } from "./route";
import { ServiceCard } from "./ServiceCard";
import { StageProvider } from "./stage/Stage";
import { usePolling } from "./usePolling";
import "./App.css";
import "./shell.css";
import "./pages/pages.css";

// On the globe, short enough for a device to show up within five seconds of joining the VPN. The
// backend asks Tailscale at its own pace, however many pages are open.
const PRESENCE_POLL_MS = 2_500;
const HEALTH_POLL_MS = 15_000;
const CATALOG_POLL_MS = 30_000;

const NONE: Service[] = [];

// The homelab and Azure are reached from the globe, so they are under its tab.
const TABS: { page: Page; name: string; holds: Page[] }[] = [
  { page: "globe", name: "Globe", holds: ["globe", "homelab", "azure"] },
  { page: "models", name: "Models", holds: ["models"] },
  { page: "alerts", name: "Alerts", holds: ["alerts"] },
  { page: "services", name: "Services", holds: ["services"] },
];

// Models and Alerts still have their first design, with nothing for the sun to light.
const FIRST_DESIGN: Page[] = ["models", "alerts"];

function App() {
  const route = useRoute();
  const { page, machine, inside } = route;
  useArrival(route);
  const { mode, setMode, dark } = useLight();
  const onGlobe = page === "globe";
  const firstDesign = FIRST_DESIGN.includes(page);

  const topology = usePolling(
    fetchTopology,
    onGlobe ? PRESENCE_POLL_MS : HEALTH_POLL_MS,
    onGlobe || page === "homelab",
  );
  const catalog = usePolling(fetchServices, CATALOG_POLL_MS, !firstDesign);
  const services = catalog.data ?? NONE;

  // A card belongs to the page it was opened on.
  const [chosen, setChosen] = useState<{
    service: Service;
    anchor: HTMLElement;
    where: string;
  } | null>(null);
  const where = `${page}/${machine}/${inside}`;
  const choose = useCallback(
    (service: Service, anchor: HTMLElement) => {
      if (hasDoor(service)) setChosen({ service, anchor, where });
      else open(service.readme, "_blank", "noopener");
    },
    [where],
  );
  const close = useCallback(() => setChosen(null), []);

  const waiting = !onGlobe && !firstDesign && !catalog.data;

  return (
    <StageProvider sunlit={!dark} sky={!onGlobe}>
      <button className="skip" onClick={focusPage}>
        Skip to the page
      </button>
      <header className={`shell-header ${onGlobe ? "over-globe" : "over-stars"}`}>
        <strong>Nexus</strong>
        <nav aria-label="Pages">
          {TABS.map((tab) => (
            <a
              key={tab.page}
              href={hrefTo(tab.page)}
              aria-current={tab.holds.includes(page) ? "page" : undefined}
            >
              {tab.name}
            </a>
          ))}
        </nav>
        {!firstDesign && (
          <div className="shell-light" role="group" aria-label="Light">
            {LIGHT_MODES.map((option) => (
              <button key={option} aria-pressed={option === mode} onClick={() => setMode(option)}>
                {option[0].toUpperCase() + option.slice(1)}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Kept while other pages show, so coming back does not load the textures again. */}
      <GlobePage
        light={mode}
        active={onGlobe}
        nodes={topology.data}
        error={topology.error}
        services={services}
        onChoose={choose}
      />
      {waiting && (
        <main className="page">
          <p className="page-notice" role="status">
            {catalog.error
              ? `Nexus did not answer: ${catalog.error}. The page asks again every 30 seconds.`
              : "Asking Nexus for the services."}
          </p>
        </main>
      )}
      {!waiting && page === "homelab" && inside && (
        <InsidePage key={inside} id={inside} service={services.find(({ id }) => id === inside)} />
      )}
      {!waiting && page === "homelab" && !inside && (
        <HomelabPage
          nodes={topology.data ?? []}
          services={services}
          machine={machine}
          onChoose={choose}
        />
      )}
      {!waiting && page === "azure" && <AzurePage services={services} onChoose={choose} />}
      {!waiting && page === "services" && <ServicesPage services={services} />}
      {page === "models" && (
        <main className="app">
          <BankmlView />
        </main>
      )}
      {page === "alerts" && (
        <main className="app">
          <AlertsView />
        </main>
      )}
      {chosen && chosen.where === where && (
        <ServiceCard service={chosen.service} anchor={chosen.anchor} onClose={close} />
      )}
    </StageProvider>
  );
}

export default App;
