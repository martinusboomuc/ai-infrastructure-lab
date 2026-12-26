"use client";

import { type PointerEvent, useEffect, useRef, useState } from "react";

import { Seal } from "@/app/drawings";
import { formatAmount, formatWhole } from "@/app/format";
import type { Purchase } from "@/lib/spending";
import { kindOf } from "@/lib/words";

const HOURS = 720;
const LEFT = 46;
const BOTTOM = 30;
const TOP = 16;
/** How near the pointer has to be to a payment to name it. */
const REACH = 40;

/** The card's payments in the 30 days before, with the stopped one at the end. The woven band is
 * where 8 in 10 of its amounts lie. */
export function CardChart({ purchases, stopped }: { purchases: Purchase[]; stopped: Purchase }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [named, setNamed] = useState<Purchase | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watcher = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  const narrow = width < 600;
  // On a phone the name of the band has a line of its own, under the others.
  const height = narrow ? 274 : 290;
  const bottom = narrow ? BOTTOM + 24 : BOTTOM;
  const right = narrow ? 26 : 64;
  const highest = Math.max(stopped.amount, ...purchases.map(({ amount }) => amount));
  const step = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000].find((s) => highest / s <= 5) ?? 25000;
  const top = Math.ceil(highest / step) * step;
  const x = (hoursBefore: number) => LEFT + (1 - hoursBefore / HOURS) * (width - LEFT - right);
  const y = (amount: number) => height - bottom - (amount / top) * (height - bottom - TOP);
  const end = x(0);
  const base = y(0);
  const sorted = purchases.map(({ amount }) => amount).toSorted((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length * 0.8)];
  const bandAt = narrow ? LEFT : Math.max(LEFT + 110, (LEFT + end) / 2 - 165);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  function point(event: PointerEvent) {
    const frame = box.current!.getBoundingClientRect();
    const at = [event.clientX - frame.left, event.clientY - frame.top] as const;
    let nearest: Purchase | null = null;
    let least = REACH;
    for (const paid of [...purchases, stopped]) {
      const away = Math.hypot(x(paid.hoursBefore) - at[0], y(paid.amount) - at[1]);
      if (away < least) [nearest, least] = [paid, away];
    }
    setNamed(nearest);
  }

  return (
    <div className="chart" ref={box} onPointerMove={point} onPointerLeave={() => setNamed(null)}>
      {width > 0 ? (
        <>
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`The ${purchases.length} payments of this card in the 30 days before. ${
              usual === undefined ? "" : `8 in 10 are under ${formatAmount(usual)}. `
            }The stopped one is ${formatAmount(stopped.amount)}.`}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <path className={tick ? "tick" : "tick base"} d={`M${LEFT} ${y(tick)}H${end}`} />
                <text x={LEFT - 10} y={y(tick) + 5} textAnchor="end">
                  {formatWhole(tick)}
                </text>
              </g>
            ))}
            {usual === undefined ? null : (
              <path className="usual" d={weave(LEFT, end, base, y(usual))} />
            )}
            {purchases.map((paid, i) => (
              <circle key={i} cx={x(paid.hoursBefore)} cy={y(paid.amount)} r="3" />
            ))}
            <path className="this" d={`M${end} ${base}V${y(stopped.amount)}`} />
            <text x={LEFT} y={base + 24}>
              30 days before
            </text>
            <text className="ink" x={end} y={base + 24} textAnchor={narrow ? "end" : "middle"}>
              This payment
            </text>
            {usual === undefined ? null : (
              <g>
                <path className="usual" d={weave(bandAt, bandAt + 24, height - 5, height - 17, 1)} />
                <text x={bandAt + 32} y={height - 6}>
                  8 in 10 payments of this card are under {formatWhole(Math.ceil(usual / 10) * 10)}
                </text>
              </g>
            )}
          </svg>
          <div className="mark" style={{ left: end, top: y(stopped.amount) }}>
            <Seal
              look={{ size: 52, seed: 5, risk: 0.9, lines: 12, palette: "alarm", weight: 0.8, alpha: 0.95 }}
            />
          </div>
          {named ? (
            <div
              className={named === stopped ? "tip high" : "tip"}
              style={{
                left: Math.min(Math.max(x(named.hoursBefore), 90), width - 90),
                top: y(named.amount),
              }}
            >
              <b className="number">{formatAmount(named.amount)}</b>
              {kindOf(named.category)}
              <br />
              {formatWhole(named.kmFromHome)} km from home
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Waves between two heights, as on a banknote. */
function weave(from: number, to: number, low: number, high: number, waves = 6): string {
  const steps = 120;
  let path = "";
  for (let line = 0; line < 13; line++) {
    for (let i = 0; i <= steps; i++) {
      const share = 0.5 + 0.5 * Math.cos((i / steps) * Math.PI * 2 * waves + (line * Math.PI) / 6.5);
      const at = `${(from + ((to - from) * i) / steps).toFixed(1)} ${(low + (high - low) * share).toFixed(1)}`;
      path += (i ? "L" : "M") + at;
    }
  }
  return path;
}
