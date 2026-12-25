import { type ReactNode, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Service } from "../api";
import type { LightMode } from "../light";
import { countOf, servicesAt } from "../places";
import { isNarrow } from "./framing";
import { type Box, clearOf } from "./labels";
import { type Device, GlobeEngine } from "./GlobeEngine";
import { AZURE, HOMELAB } from "./places";

export interface GlobeHandle {
  zoomBy: (amount: number) => void;
  diveTo: (place: "homelab" | "azure") => Promise<void>;
}

interface Label {
  anchor: string;
  title: string;
  line?: ReactNode;
  // From the anchor to the label, in pixels, on a wide page and on a narrow one.
  offset?: [number, number];
  narrowOffset?: [number, number];
  side: "left" | "right" | "below";
  onClick?: (element: HTMLElement) => void;
}

const DEVICE_OFFSETS: Record<string, Pick<Label, "offset" | "narrowOffset">> = {
  macbook: { offset: [120, -64], narrowOffset: [26, -52] },
  iphone: { offset: [150, 26], narrowOffset: [40, -14] },
};

const atHome = ({ place }: Service) => place !== "azure" && place !== "outside";

const withCount = (where: string, count: number): ReactNode =>
  count === 0 ? (
    where
  ) : (
    <>
      {where}
      <br />
      {countOf(count)}
    </>
  );

// The globe and the text on it. The engine draws; this places one HTML element over each anchor
// in every frame, so the labels are real text that can be selected, focused and read aloud.
export default function Globe({
  handle,
  light,
  devices,
  services,
  active,
  onPlace,
  onOutside,
  onNear,
  onLost,
}: {
  handle: React.Ref<GlobeHandle>;
  light: LightMode;
  devices: (Device & { name: string })[];
  services: Service[];
  active: boolean;
  onPlace: (place: "homelab" | "azure") => void;
  onOutside: (service: Service, element: HTMLElement) => void;
  onNear: (near: boolean) => void;
  onLost: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<GlobeEngine | null>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const leaders = useRef(new Map<string, SVGPathElement>());
  const labels = useRef<Label[]>([]);
  const near = useRef(false);
  const sizes = useRef(new Map<string, [width: number, height: number]>());
  const [ready, setReady] = useState(false);

  const place = useCallback(() => {
    const current = engine.current;
    if (!current || !host.current) return;
    const narrow = isNarrow(host.current.clientWidth, host.current.clientHeight);
    const devicesPlaced: Box[] = [];
    for (const { anchor, offset, narrowOffset, side, onClick } of labels.current) {
      const element = elements.current.get(anchor);
      if (!element) continue;
      const spot = current.spot(anchor);
      const leader = leaders.current.get(anchor);
      const hidden = !spot || spot.opacity < 0.05;
      element.style.visibility = hidden ? "hidden" : "";
      if (leader) leader.style.visibility = hidden ? "hidden" : "";
      if (hidden) continue;
      let [dx, dy] = (narrow ? narrowOffset : offset) ?? [0, 0];
      if (side === "right") {
        // Measured once per text, since asking the browser in every frame would slow it down.
        const key = `${anchor}:${narrow}:${element.textContent}`;
        const size = sizes.current.get(key) ?? [element.offsetWidth, element.offsetHeight];
        sizes.current.set(key, size);
        const [width, height] = size;
        // Moved back when it would run off the page, and under its place when there is no room
        // left beside it.
        dx = Math.min(dx, host.current.clientWidth - spot.x - width - 12);
        if (dx < 12) dy = 40;
        // Two devices in one city have one spot, and their names need two.
        if (!onClick) {
          const box = { x: spot.x + dx, y: spot.y + dy, width, height };
          box.y = clearOf(devicesPlaced, box);
          dy = box.y - spot.y;
          devicesPlaced.push(box);
        }
      }
      const x = side === "left" ? "-100%" : side === "right" ? "0" : "-50%";
      const y = side === "below" ? "0" : "-50%";
      element.style.transform = `translate(${spot.x + dx}px, ${spot.y + dy}px) translate(${x}, ${y})`;
      element.style.opacity = String(spot.opacity);
      if (leader) {
        leader.setAttribute("d", `M${spot.x} ${spot.y}L${spot.x + dx} ${spot.y + dy}`);
        leader.style.opacity = String(spot.opacity * 0.85);
      }
    }
    if (current.isNear !== near.current) {
      near.current = current.isNear;
      onNear(near.current);
    }
  }, [onNear]);

  useEffect(() => {
    if (!host.current) return;
    let created: GlobeEngine;
    try {
      created = new GlobeEngine(host.current, {
        calm: matchMedia("(prefers-reduced-motion: reduce)").matches,
        onFrame: place,
        onLost,
      });
    } catch {
      onLost();
      return;
    }
    engine.current = created;
    created.start().then(() => setReady(true), onLost);
    return () => {
      engine.current = null;
      created.dispose();
    };
  }, [place, onLost]);

  useEffect(() => engine.current?.setLight(light), [light]);
  useEffect(() => engine.current?.setDevices(devices), [devices]);
  useEffect(() => {
    engine.current?.setActive(active);
    if (active) engine.current?.surface();
  }, [active]);

  useImperativeHandle(handle, () => ({
    zoomBy: (amount) => engine.current?.zoomBy(amount),
    diveTo: (target) =>
      engine.current?.diveTo(target === "homelab" ? HOMELAB : AZURE) ?? Promise.resolve(),
  }));

  const shown: Label[] = [
    {
      anchor: "homelab",
      title: "Homelab",
      line: withCount("Faro, Portugal", services.filter(atHome).length),
      offset: [-120, 56],
      narrowOffset: [-28, 58],
      side: "left",
      onClick: () => onPlace("homelab"),
    },
    {
      anchor: "azure",
      title: "Azure",
      line: withCount("Spain Central", servicesAt(services, "azure").length),
      offset: [130, 84],
      narrowOffset: [34, 72],
      side: "right",
      onClick: () => onPlace("azure"),
    },
    ...devices
      .filter((device) => device.online && device.place)
      .map((device): Label => ({
        anchor: device.id,
        title: device.name,
        line: `${device.place?.name}, on the VPN`,
        ...(DEVICE_OFFSETS[device.id] ?? DEVICE_OFFSETS.iphone),
        side: "right",
      })),
    ...servicesAt(services, "outside").map((service): Label => ({
      anchor: service.id,
      title: service.name,
      side: "below",
      onClick: (element) => onOutside(service, element),
    })),
  ];
  useEffect(() => {
    labels.current = shown;
  });

  return (
    <div className={`globe ${ready ? "ready" : ""}`} hidden={!active}>
      <div className="globe-canvas" ref={host} />
      <svg className="globe-leaders" aria-hidden="true">
        {shown
          .filter((label) => label.offset)
          .map(({ anchor }) => (
            <path
              key={anchor}
              ref={(element) => {
                if (element) leaders.current.set(anchor, element);
                return () => {
                  leaders.current.delete(anchor);
                };
              }}
            />
          ))}
      </svg>
      {shown.map(({ anchor, title, line, side, onClick }) => {
        const text = (
          <>
            <b>{title}</b>
            {line && <span>{line}</span>}
          </>
        );
        const ref = (element: HTMLElement | null) => {
          if (element) elements.current.set(anchor, element);
          return () => {
            elements.current.delete(anchor);
          };
        };
        const className = `globe-label ${side} ${onClick ? "" : "device"}`;
        if (!onClick) {
          return (
            <div key={anchor} ref={ref} className={className} style={{ visibility: "hidden" }}>
              {text}
            </div>
          );
        }
        const hover = (id: string | null) => () => engine.current?.setHoveredLogo(id);
        return (
          <button
            key={anchor}
            ref={ref}
            className={className}
            style={{ visibility: "hidden" }}
            onClick={(event) => onClick(event.currentTarget)}
            onPointerEnter={hover(anchor)}
            onPointerLeave={hover(null)}
            onFocus={hover(anchor)}
            onBlur={hover(null)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}
