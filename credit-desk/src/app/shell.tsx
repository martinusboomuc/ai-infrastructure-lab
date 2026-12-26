import Link from "next/link";
import { type ReactNode, Suspense } from "react";

import type { Area, Person } from "@/lib/auth";
import { numbersByStage } from "@/lib/odoo";
import { paymentNumbers } from "@/lib/payments";
import { SHOWN } from "@/lib/upstream";

const AREAS: Record<Area, { name: string; waiting: () => Promise<number> }> = {
  credit: {
    name: "Credit",
    waiting: async () => {
      const { New, Scored } = await numbersByStage();
      return New.count + Scored.count;
    },
  },
  fraud: { name: "Fraud", waiting: async () => (await paymentNumbers()).counts.waiting },
};

/** What is around every page: the areas this person's role opens, and who they are. */
export function Shell({
  person,
  area,
  children,
}: {
  person: Person;
  area?: Area;
  children: ReactNode;
}) {
  return (
    <>
      <header>
        <Link href="/" className="brand">
          Desk
        </Link>
        <nav aria-label="Work areas">
          {person.areas.map((name) => (
            <Link key={name} href={`/${name}`} aria-current={name === area ? "page" : undefined}>
              {AREAS[name].name}
              <Suspense>
                <Waiting area={name} />
              </Suspense>
            </Link>
          ))}
        </nav>
        <div className="who">
          {/* Another application on the same address, so not a page of this one. */}
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages */}
          <a href="/">Nexus</a>
          <b>{person.name}</b>
          <span>{person.title}</span>
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}

/** Arrives after the page, and stays away when its source does not answer: the page of that area
 * says why. */
async function Waiting({ area }: { area: Area }) {
  let count: number;
  try {
    count = await AREAS[area].waiting();
  } catch (error) {
    if (SHOWN.some((kind) => error instanceof kind)) return null;
    throw error;
  }
  return (
    <>
      {" "}
      <span className="count">
        {count}
        <span className="unseen"> waiting</span>
      </span>
    </>
  );
}
