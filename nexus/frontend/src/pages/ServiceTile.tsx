import { useState } from "react";
import type { Service } from "../api";
import { ServiceModel } from "../stage/Stage";

export type Choose = (service: Service, anchor: HTMLElement) => void;

// A service as one thing to click. Every one opens its card, which says what it is and where to go.
export function ServiceTile({ service, onChoose }: { service: Service; onChoose: Choose }) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      className="service-tile"
      aria-haspopup="dialog"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      onClick={(event) => onChoose(service, event.currentTarget)}
    >
      <ServiceModel id={service.id} hovered={hovered} />
      <b>{service.name}</b>
      <span>{service.description}</span>
      {service.status === "down" && <em>Not answering</em>}
    </button>
  );
}
