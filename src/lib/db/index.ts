import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const globals = globalThis as typeof globalThis & { twiggyPool?: Pool };
function createPool() {
  if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL first.");
  return new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 5000,
  });
}
globals.twiggyPool ??= createPool();
export const pool = globals.twiggyPool;
export const db = drizzle(pool);
