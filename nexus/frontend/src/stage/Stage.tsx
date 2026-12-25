import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Losses, whenVisible } from "../context-loss";
import { type Stage, StageContext, useStage } from "./context";
import type { ModelSlot, RackSlot, StageEngine } from "./StageEngine";
import "./stage.css";

// Holds the canvas the service pages draw on. three.js loads with the first object a page asks for.
export function StageProvider({
  sunlit,
  sky,
  children,
}: {
  sunlit: boolean;
  // Whether to draw the stars. The globe draws its own.
  sky: boolean;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<StageEngine | null>(null);
  const slots = useRef(new Set<ModelSlot>());
  const rack = useRef<RackSlot | null>(null);
  const loading = useRef(false);
  const alive = useRef(true);
  const [losses] = useState(() => new Losses());
  const look = useRef({ sunlit, sky });
  const [drawable, setDrawable] = useState(true);

  const wake = useCallback(async function start(): Promise<void> {
    if (engine.current) return engine.current.wake();
    if (loading.current) return;
    loading.current = true;
    try {
      const [{ StageEngine }] = await Promise.all([
        import("./StageEngine"),
        // The rack's fronts are drawn once per change, so their letters have to be there first.
        document.fonts.load('38px "Libertinus Sans"').catch(() => undefined),
      ]);
      if (!alive.current || !host.current) return;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const created = new StageEngine(host.current, slots.current, calm, async () => {
        created.dispose();
        engine.current = null;
        if (!losses.tryAgain()) return setDrawable(false);
        await whenVisible();
        void start();
      });
      engine.current = created;
      created.setSunlit(look.current.sunlit);
      created.setSky(look.current.sky);
      created.setRack(rack.current);
      created.wake();
    } catch {
      setDrawable(false);
    } finally {
      loading.current = false;
    }
  }, [losses]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    look.current = { sunlit, sky };
    engine.current?.setSunlit(sunlit);
    engine.current?.setSky(sky);
    if (!sky || engine.current) return;
    const timer = setTimeout(wake);
    return () => clearTimeout(timer);
  }, [sunlit, sky, wake]);

  const stage = useMemo<Stage>(
    () => ({
      drawable,
      engine,
      add: (slot) => {
        slots.current.add(slot);
        void wake();
        return () => {
          slots.current.delete(slot);
        };
      },
      setRack: (slot) => {
        rack.current = slot;
        if (engine.current) engine.current.setRack(slot);
        else if (slot) void wake();
      },
    }),
    [drawable, wake],
  );

  return (
    <StageContext value={stage}>
      <div className="stage" ref={host} aria-hidden="true" />
      {children}
    </StageContext>
  );
}

// The empty box a service's object is drawn over.
export function ServiceModel({ id, hovered }: { id: string; hovered: boolean }) {
  const element = useRef<HTMLSpanElement>(null);
  const slot = useRef<ModelSlot | null>(null);
  const { drawable, add } = useStage();

  useEffect(() => {
    if (!element.current || !drawable) return;
    slot.current = { id, element: element.current, hovered: false };
    return add(slot.current);
  }, [id, drawable, add]);
  useEffect(() => {
    if (slot.current) slot.current.hovered = hovered;
  }, [hovered]);

  return drawable ? <span className="service-model" ref={element} aria-hidden="true" /> : null;
}
