import { useState } from "react";
import type { Service } from "../api";
import { hasDoor } from "../inside";
import { ServiceModel } from "../stage/Stage";

export type Choose = (service: Service, anchor: HTMLElement) => void;

// A service as one thing to click. With a page, or a look inside, it offers that or the README;
// without one it goes straight to the README.
export function ServiceTile({ service, onChoose }: { service: Service; onChoose: Choose }) {
  const [hovered, setHovered] = useState(false);
  const over = {
    onPointerEnter: () => setHovered(true),
    onPointerLeave: () => setHovered(false),
    onFocus: () => setHovered(true),
    onBlur: () => setHovered(false),
  };
  const content = (
    <>
      <ServiceModel id={service.id} hovered={hovered} />
      <b>{service.name}</b>
      <span>{service.description}</span>
      {service.status === "down" && <em>Not answering</em>}
    </>
  );
  return hasDoor(service) ? (
    <button
      className="service-tile"
      aria-haspopup="dialog"
      {...over}
      onClick={(event) => onChoose(service, event.currentTarget)}
    >
      {content}
    </button>
  ) : (
    <a className="service-tile" href={service.readme} target="_blank" rel="noopener" {...over}>
      {content}
    </a>
  );
}
