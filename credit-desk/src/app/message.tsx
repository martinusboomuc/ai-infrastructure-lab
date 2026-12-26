import type { ReactNode } from "react";

import { Seal } from "./drawings";

/** A page that says one thing. */
export function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="message">
      <div className="seal">
        <Seal look={{ size: 420, seed: 4, part: 0.12 }} />
      </div>
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
