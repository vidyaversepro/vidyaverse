import os from 'node:os';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Prisma 7 talks to Postgres through node-postgres (a driver adapter) instead of
 * its Rust engine, so the pool is now pg's. pg's defaults differ from what the
 * engine did, so they are set explicitly here:
 *
 * - Pool size. Prisma 5/6 used `num_cpus * 2 + 1` (25 on the 12-core
 *   production host); pg defaults to 10. Kept at Prisma's figure unless
 *   DB_POOL_MAX says otherwise. DB_CONNECTION_LIMIT (set to 100 in production)
 *   is deliberately NOT used: it was never read before, and the production
 *   Postgres is shared by every app with max_connections = 100 in total.
 * - Timeouts. pg waits forever by default (Prisma: 5 s to connect, 10 s for a
 *   free pooled connection); 10 s covers both here.
 */
export function defaultPoolMax(): number {
    const fromEnv = Number(process.env.DB_POOL_MAX);
    if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
    return os.cpus().length * 2 + 1;
}

export function createPgAdapter(connectionString: string, max = defaultPoolMax()): PrismaPg {
    return new PrismaPg({
        connectionString,
        max,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 300_000,
    });
}
