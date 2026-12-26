import type { Metadata } from "next";
import Link from "next/link";

import { AREA_CASES, signedIn } from "@/lib/auth";

import { Message } from "./message";
import { Shell } from "./shell";

export const metadata: Metadata = { title: "Not your area" };

/** For a person whose role opens the other area. */
export default async function Forbidden() {
  const person = await signedIn();
  const [own] = person.areas;
  if (!own) return null;
  const other = own === "credit" ? "fraud" : "credit";
  return (
    <Shell person={person}>
      <Message title={`This area is for ${other} analysts`}>
        <p>
          You are signed in as {person.name}, a {person.title.toLowerCase()}. Your role opens{" "}
          {AREA_CASES[own]}, not {AREA_CASES[other]}.
        </p>
        <p>Only the owner of the lab gives roles.</p>
        <Link href={`/${own}`} className="go">
          Go to {AREA_CASES[own]}
        </Link>
      </Message>
    </Shell>
  );
}
