import "server-only";

import { refresh } from "next/cache";

import { type Area, type Person, SignInError, signedInFor } from "@/lib/auth";
import { SHOWN } from "@/lib/upstream";

export interface ActionState {
  error: string | null;
}

export function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** Runs one step for a person whose role opens the area. Everything in a form comes from the
 * browser: the checks are in lib/, and who decides comes from the sign-in, never from the form. */
export async function run(
  area: Area,
  step: (person: Person) => void | Promise<void>,
): Promise<ActionState> {
  try {
    await step(await signedInFor(area));
  } catch (error) {
    if ([SignInError, ...SHOWN].some((kind) => error instanceof kind)) {
      return { error: (error as Error).message };
    }
    throw error;
  }
  refresh();
  return { error: null };
}
