import { Prisma } from '@prisma/client';

/**
 * SECURITY — the super-admin (platform owner) role is not transferable.
 *
 * Enforced as a Prisma client extension rather than at each call site, because
 * `globalRole` can be written from many places (signup, admin routes, the OIDC
 * claims path, scripts) and a per-site check only protects the sites someone
 * remembered. Every write to `User` funnels through here.
 *
 * Vidyaverse is the identity provider, so this is the account that matters
 * most: it is the one that can mint and administer federation for all three
 * apps. The database carries the same rules in a trigger, so a direct SQL
 * write or a path that bypasses Prisma is still refused.
 *
 * `GlobalRole` has no @map, so the client value equals the column value.
 */
const OWNER_ROLE = 'super_admin';

/**
 * Break-glass for the database trigger (migration
 * 20261119120000_protect_super_admin_trigger): run this first inside an
 * interactive transaction, on a superuser connection, to create, demote or
 * delete the owner row (seeding a new database, rotating the owner). It lasts
 * until the transaction ends. Without a superuser it changes nothing.
 */
export const OWNER_BREAK_GLASS_SQL = `SELECT set_config('app.allow_superadmin_change', 'on', true)`;

function ownerEmail(): string | null {
    return process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() || null;
}

function isOwnerEmail(email: unknown): boolean {
    const target = ownerEmail();
    if (!target) return false;
    return typeof email === 'string' && email.trim().toLowerCase() === target;
}

function unwrap(value: unknown): unknown {
    if (value && typeof value === 'object' && 'set' in (value as Record<string, unknown>)) {
        return (value as Record<string, unknown>).set;
    }
    return value;
}

function grantsOwner(data: unknown): boolean {
    if (!data || typeof data !== 'object') return false;
    return unwrap((data as Record<string, unknown>).globalRole) === OWNER_ROLE;
}

function removesOwner(data: unknown): boolean {
    if (!data || typeof data !== 'object') return false;
    const raw = (data as Record<string, unknown>).globalRole;
    if (raw === undefined) return false; // role not being touched
    return unwrap(raw) !== OWNER_ROLE;
}

export class SuperAdminProtectionError extends Error {}

const CREATE_OPS = new Set(['create', 'createMany', 'createManyAndReturn']);
const DELETE_OPS = new Set(['delete', 'deleteMany']);
const UPDATE_OPS = new Set(['update', 'updateMany', 'updateManyAndReturn', 'upsert']);

/** Reads `User` rows for the checks below; must not itself be guarded. */
export interface UserLookup {
    findMany(args: { where: Prisma.UserWhereInput; select: { id: true } | { email: true } }): Promise<unknown[]>;
}

const RESERVED = 'The super-admin role is reserved for the platform owner and cannot be assigned.';

/**
 * Throws SuperAdminProtectionError if this `User` operation would hand out,
 * remove or delete the platform-owner role. `lookup` reads the rows a
 * `where` matches (the unguarded base client).
 *
 * Note: those reads run outside any interactive transaction the write is in,
 * so a row created earlier in the same transaction is not seen. The database
 * trigger (trg_protect_super_admin) covers that case.
 */
export async function checkUserWrite(
    operation: string,
    rawArgs: unknown,
    lookup: UserLookup,
): Promise<void> {
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    if (CREATE_OPS.has(operation)) {
        const payload = args.data;
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const row of rows) {
            if (grantsOwner(row) && !isOwnerEmail((row as Record<string, unknown>)?.email)) {
                throw new SuperAdminProtectionError(RESERVED);
            }
        }
        return;
    }

    if (DELETE_OPS.has(operation)) {
        if ((await ownersMatching(lookup, args)) > 0) {
            throw new SuperAdminProtectionError(
                'The super-admin (platform owner) account cannot be deleted.',
            );
        }
        return;
    }

    if (UPDATE_OPS.has(operation)) {
        const data = operation === 'upsert' ? args.update : args.data;

        if (grantsOwner(data)) {
            const target = await findOne(lookup, args);
            if (!target || !isOwnerEmail(target.email)) {
                throw new SuperAdminProtectionError(RESERVED);
            }
        } else if (removesOwner(data)) {
            if ((await ownersMatching(lookup, args)) > 0) {
                throw new SuperAdminProtectionError(
                    'The super-admin role cannot be removed from the platform owner account.',
                );
            }
        }

        if (operation === 'upsert' && grantsOwner(args.create)) {
            if (!isOwnerEmail((args.create as Record<string, unknown>)?.email)) {
                throw new SuperAdminProtectionError(RESERVED);
            }
        }
    }
}

/**
 * Prisma client extension: every write to `User`, whatever the call site, goes
 * through checkUserWrite. `base` must be the client the extension is applied
 * to, before extension, so its lookups are not themselves intercepted.
 */
export function superAdminGuard(base: { user: UserLookup }) {
    return Prisma.defineExtension({
        name: 'superAdminGuard',
        query: {
            user: {
                async $allOperations({ operation, args, query }) {
                    await checkUserWrite(operation, args, base.user);
                    return query(args);
                },
            },
        },
    });
}

async function ownersMatching(lookup: UserLookup, args: Record<string, unknown>): Promise<number> {
    const where = (args.where ?? {}) as Prisma.UserWhereInput;
    const rows = await lookup.findMany({
        where: { AND: [where, { globalRole: OWNER_ROLE }] },
        select: { id: true },
    });
    return Array.isArray(rows) ? rows.length : 0;
}

async function findOne(lookup: UserLookup, args: Record<string, unknown>): Promise<{ email: string } | null> {
    const where = (args.where ?? {}) as Prisma.UserWhereInput;
    const rows = (await lookup.findMany({ where, select: { email: true } })) as Array<{ email: string }>;
    if (!Array.isArray(rows) || rows.length !== 1) return null;
    return rows[0];
}
