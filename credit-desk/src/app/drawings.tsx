"use client";

import { useCallback, useEffect, useRef } from "react";

import { drawBand, drawRope, drawSeal, type SealLook } from "./engraving";

/** Draws again when the element gets another width, as on a turned phone. */
function useWidth(draw: (canvas: HTMLCanvasElement, width: number) => void) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const watcher = new ResizeObserver(([entry]) => {
      const width = Math.round(entry!.contentRect.width);
      if (width > 0) draw(element, width);
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [draw]);
  return canvas;
}

export function Seal({ look }: { look: SealLook }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(look);
  useEffect(() => {
    if (canvas.current) drawSeal(canvas.current, JSON.parse(key) as SealLook);
  }, [key]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

/** A seal that is drawn line by line while the model starts, and never quite finished. `elapsed` is
 * how many seconds it had been starting when the page was opened. */
export function GrowingSeal({ look, elapsed }: { look: SealLook; elapsed: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const before = useRef(elapsed);
  const key = JSON.stringify(look);
  useEffect(() => {
    const known = JSON.parse(key) as SealLook;
    const opened = Date.now();
    const draw = () => {
      const seconds = before.current + (Date.now() - opened) / 1000;
      const part = 0.07 + 0.88 * (1 - Math.exp(-seconds / 70));
      if (canvas.current) drawSeal(canvas.current, { ...known, part });
    };
    draw();
    const timer = setInterval(draw, 1000);
    return () => clearInterval(timer);
  }, [key]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

export function Rope({ strength, raises }: { strength: number; raises: boolean }) {
  const draw = useCallback(
    (canvas: HTMLCanvasElement, width: number) => drawRope(canvas, width, strength, raises),
    [strength, raises],
  );
  const canvas = useWidth(draw);
  return <canvas ref={canvas} className="rope" aria-hidden="true" />;
}

export function Band() {
  const canvas = useWidth(drawBand);
  return <canvas ref={canvas} className="band" aria-hidden="true" />;
}
