import "server-only";

import { forbidden } from "next/navigation";

import { type Area, type Person, signedIn } from "@/lib/auth";

/** The signed-in person, when their role opens this area. Anyone else gets forbidden.tsx. */
export async function enter(area: Area): Promise<Person> {
  const person = await signedIn();
  if (!person.areas.includes(area)) forbidden();
  return person;
}
