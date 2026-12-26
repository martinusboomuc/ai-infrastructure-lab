import { PGlite } from "@electric-sql/pglite";

import { SCHEMA } from "@/lib/schema";
import { UpstreamError } from "@/lib/upstream";

/** A real PostgreSQL inside the test, in place of lib/db.ts. */
const database = new PGlite();
const ready = database.exec(SCHEMA);
let broken = false;

export async function query(text: string, values: unknown[] = []) {
  await ready;
  if (broken) throw new UpstreamError("The desk's own database did not answer.");
  return (await database.query(text, values)).rows;
}

export async function empty() {
  await ready;
  broken = false;
  await database.exec("TRUNCATE credit_cases, payments");
}

export function breakDatabase() {
  broken = true;
}
