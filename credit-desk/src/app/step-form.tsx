"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";

import type { ActionState } from "./run";

/** One button that runs one step on a case. */
export function StepForm({
  id,
  action,
  label,
  pending: pendingText,
}: {
  id: string | number;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  label: string;
  pending: string;
}) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  return (
    <form action={formAction}>
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="go" disabled={pending}>
        {pending ? pendingText : label}
      </button>
      {state.error && !pending ? (
        <p role="alert" className="bad">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

const LOOK_EVERY_MS = 3_000;

/** Shows how long a step has been running, and looks again until the page has something else to
 * show. `elapsed` is in seconds, from the server. */
export function Elapsed({ elapsed }: { elapsed: number }) {
  const router = useRouter();
  const before = useRef(elapsed);
  const [seconds, setSeconds] = useState(elapsed);
  useEffect(() => {
    const opened = Date.now();
    const tick = () => setSeconds(before.current + Math.floor((Date.now() - opened) / 1000));
    const clock = setInterval(tick, 1000);
    const looks = setInterval(() => router.refresh(), LOOK_EVERY_MS);
    return () => {
      clearInterval(clock);
      clearInterval(looks);
    };
  }, [router]);
  return <p className="number">{inWords(seconds)} so far</p>;
}

function inWords(total: number): string {
  const count = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;
  const minutes = Math.floor(total / 60);
  const seconds = count(total % 60, "second");
  return minutes ? `${count(minutes, "minute")} ${seconds}` : seconds;
}
