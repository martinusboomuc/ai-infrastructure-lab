import { useEffect } from "react";
import type { Service } from "../api";
import { servicesAt, stateOf } from "../places";
import { hrefTo, navigate } from "../route";
import { type Choose, ServiceTile } from "./ServiceTile";

export function AzurePage({ services, onChoose }: { services: Service[]; onChoose: Choose }) {
  const here = servicesAt(services, "azure");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector(".service-choice")) navigate("globe");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className="page split-page azure-page">
      <section className="page-text">
        <nav className="crumbs" aria-label="Where this is">
          <a href={hrefTo("globe")}>Globe</a>
          <span aria-current="page">Azure</span>
        </nav>
        <h1>Azure</h1>
        <p>
          Spain Central. What needs the cloud lives here, and most of it costs nothing while idle.
          Click a service to open it or read about it.
        </p>
        <p className="aside">{here.length > 0 && stateOf(here)}</p>
      </section>
      <section className="tiles large" aria-label="Services on Azure">
        {here.map((service) => (
          <ServiceTile key={service.id} service={service} onChoose={onChoose} />
        ))}
      </section>
    </main>
  );
}
