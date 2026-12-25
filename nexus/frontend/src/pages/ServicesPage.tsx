import { useState } from "react";
import type { Service } from "../api";
import { insideOf } from "../inside";
import { PLACES, servicesAt, stateOf } from "../places";
import { hrefTo } from "../route";
import { ServiceModel } from "../stage/Stage";

function Cell({ service }: { service: Service }) {
  const [hovered, setHovered] = useState(false);
  const inside = insideOf(service.id);
  return (
    <li
      className="service-cell"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <ServiceModel id={service.id} hovered={hovered} />
      <h3>{service.name}</h3>
      <p>{service.description}</p>
      {service.status === "down" && <em>Not answering</em>}
      <p className="cell-links">
        {service.page && (
          <a href={service.page} target="_blank" rel="noopener">
            Open {service.name}
          </a>
        )}
        {inside && (
          <a
            href={hrefTo("homelab", service.place, inside)}
            aria-label={`Look inside ${service.name}`}
          >
            Look inside
          </a>
        )}
        <a
          href={service.readme}
          target="_blank"
          rel="noopener"
          aria-label={`README, ${service.name}`}
        >
          README
        </a>
      </p>
    </li>
  );
}

// Every service of the lab, by where it runs.
export function ServicesPage({ services }: { services: Service[] }) {
  return (
    <main className="page services-page">
      <h1 className="visually-hidden">Services</h1>
      {PLACES.map(({ id, title, text }) => {
        const here = servicesAt(services, id);
        if (here.length === 0) return null;
        return (
          <section key={id} aria-labelledby={`place-${id}`}>
            <div className="section-head">
              <h2 id={`place-${id}`}>{title}</h2>
              <p>{text}</p>
              <p className="state">{stateOf(here)}</p>
            </div>
            <ul className="service-grid">
              {here.map((service) => (
                <Cell key={service.id} service={service} />
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}
