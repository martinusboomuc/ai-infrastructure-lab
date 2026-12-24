import { useEffect, useLayoutEffect, useRef } from "react";
import { clamp } from "./motion";
import type { OutsideService } from "./outside";

// The choice a service offers: its own page, or how the lab uses it. Opens beside what was
// clicked and gives the focus back when it closes.
export function ServiceCard({
  service,
  anchor,
  onClose,
}: {
  service: OutsideService;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);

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
    <div ref={card} className="globe-card" role="dialog" aria-label={service.name}>
      <h2>{service.name}</h2>
      <p>{service.does}</p>
      <div className="doors">
        <a href={service.page} target="_blank" rel="noopener" onClick={onClose}>
          Open {service.name}
        </a>
        <a href={service.readme} target="_blank" rel="noopener" onClick={onClose}>
          README
        </a>
      </div>
    </div>
  );
}
