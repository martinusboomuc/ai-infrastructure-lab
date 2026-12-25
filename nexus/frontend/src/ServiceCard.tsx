import { useEffect, useLayoutEffect, useRef } from "react";
import type { Service } from "./api";
import { clamp } from "./globe/motion";
import { insideOf } from "./inside";
import { hrefTo } from "./route";
import "./service-card.css";

// What a service is, and where to go from here: its own page or a look inside it, when it has one,
// and its README. Opens beside what was clicked and gives the focus back when it closes.
export function ServiceCard({
  service,
  anchor,
  onClose,
}: {
  service: Service;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const inside = insideOf(service.id);

  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    const from = anchor.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = element;
    const below = from.bottom + 12;
    const top = below + offsetHeight + 16 > innerHeight ? from.top - offsetHeight - 12 : below;
    element.style.left = `${clamp(from.left + from.width / 2 - offsetWidth / 2, 16, innerWidth - offsetWidth - 16)}px`;
    element.style.top = `${Math.max(16, top)}px`;
    element.querySelector("a")?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!card.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        // The Tab key goes around inside the card, as Escape is the way out of it.
        const links = card.current?.querySelectorAll("a") ?? [];
        const [end, start] = event.shiftKey ? [0, links.length - 1] : [links.length - 1, 0];
        if (document.activeElement !== links[end]) return;
        event.preventDefault();
        links[start].focus();
      }
      if (event.key !== "Escape") return;
      onClose();
      anchor.focus({ preventScroll: true });
    };
    addEventListener("pointerdown", onPointer);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onPointer);
      removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);

  return (
    <div ref={card} className="service-choice" role="dialog" aria-label={service.name}>
      <h2>{service.name}</h2>
      <p>{service.description}</p>
      <div className="doors">
        {service.page && (
          <a href={service.page} target="_blank" rel="noopener" onClick={onClose}>
            Open {service.name}
          </a>
        )}
        {inside && (
          <a href={hrefTo("homelab", service.place, inside)} onClick={onClose}>
            Look inside
          </a>
        )}
        <a href={service.readme} target="_blank" rel="noopener" onClick={onClose}>
          README
        </a>
      </div>
      {service.decision && (
        <p className="chosen">
          Chosen over: {service.decision.alternative}. {service.decision.reason}{" "}
          <a href={service.decision.adr.url} target="_blank" rel="noopener" onClick={onClose}>
            {service.decision.adr.label}
          </a>
        </p>
      )}
    </div>
  );
}
