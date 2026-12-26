import "server-only";

import pg from "pg";

import { SCHEMA } from "@/lib/schema";
import { setting, UpstreamError } from "@/lib/upstream";

interface Connection {
  pool: pg.Pool;
  ready: Promise<unknown> | null;
}

// On globalThis because Next.js can load this module once for pages and once for actions.
const store = globalThis as typeof globalThis & { deskDatabase?: Connection };

/** PGHOST, PGDATABASE, PGUSER and PGPASSWORD are read by the driver itself. */
function connect(): Connection {
  if (!store.deskDatabase) {
    setting("PGHOST");
    setting("PGPASSWORD");
    const pool = new pg.Pool({
      max: 5,
      connectionTimeoutMillis: 5_000,
      query_timeout: 10_000,
      application_name: "credit-desk",
    });
    // An idle connection that drops, as in a restart of the database, must not stop the server.
    pool.on("error", (error) => console.error("desk database:", error.message));
    store.deskDatabase = { pool, ready: null };
  }
  return store.deskDatabase;
}

/** Runs one statement. The tables are created before the first one. */
export async function query<Row extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<Row[]> {
  const connection = connect();
  try {
    connection.ready ??= connection.pool.query(SCHEMA);
    await connection.ready;
  } catch (error) {
    connection.ready = null;
    throw failed(error);
  }
  try {
    return (await connection.pool.query<Row>(text, values)).rows;
  } catch (error) {
    throw failed(error);
  }
}

/** The log gets the reason. The page does not, because it can hold a value from a case. */
function failed(error: unknown): UpstreamError {
  console.error("desk database:", error instanceof Error ? error.message : error);
  return new UpstreamError("The desk's own database did not answer. Try again in a minute.");
}
