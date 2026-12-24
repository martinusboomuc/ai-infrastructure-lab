import { createContext, type RefObject, useContext } from "react";
import type { ModelSlot, RackSlot, StageEngine } from "./StageEngine";

export interface Stage {
  // False when the browser cannot draw 3D: the pages then leave no room for the objects.
  drawable: boolean;
  engine: RefObject<StageEngine | null>;
  add: (slot: ModelSlot) => () => void;
  setRack: (slot: RackSlot | null) => void;
}

export const StageContext = createContext<Stage | null>(null);

export function useStage(): Stage {
  const stage = useContext(StageContext);
  if (!stage) throw new Error("useStage needs a StageProvider above it");
  return stage;
}
