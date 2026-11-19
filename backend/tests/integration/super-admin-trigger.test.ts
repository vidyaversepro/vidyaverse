/**
 * The database backstop for the platform owner: trg_protect_super_admin
 * (migration 20261119120000). Raw SQL on an unextended client, so the Prisma
 * guard (config/super-admin-guard.ts) never sees these writes: only the trigger
 * stands between them and the users table.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createPgAdapter } from '../../src/config/pg-adapter';

const tag = `sat-${randomUUID().slice(0, 8)}`;
const probeRole = `vv_probe_${randomUUID().slice(0, 8)}`;
const raw = new PrismaClient({ adapter: createPgAdapter(process.env.DATABASE_URL!, 2) });

type Tx = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;

const breakGlass = (tx: Tx) =>
    tx.$executeRawUnsafe(`SELECT set_config('app.allow_superadmin_change', 'on', true)`);

async function insertUser(tx: Tx, name: string, role: string): Promise<string> {
    const id = randomUUID();
    await tx.$executeRawUnsafe(
        `INSERT INTO users (id, email, name, global_role, updated_at)
         VALUES ($1, $2, $3, $4::"GlobalRole", now())`,
        id, `${tag}-${name}@example.test`, name, role,
    );
    return id;
}

const roleOf = async (id: string) =>
    (await raw.$queryRawUnsafe<{ r: string }[]>(`SELECT global_role::text AS r FROM users WHERE id = $1`, id))[0]?.r;

describe('trg_protect_super_admin (database trigger)', () => {
    let ownerId: string;
    let plainId: string;

    beforeAll(async () => {
        const [{ su }] = await raw.$queryRawUnsafe<{ su: string }[]>(`SELECT current_setting('is_superuser') AS su`);
        if (su !== 'on') throw new Error('these tests need the test database user to be a superuser (break-glass)');
        ownerId = await raw.$transaction(async (tx) => { await breakGlass(tx); return insertUser(tx, 'owner', 'super_admin'); });
        plainId = await insertUser(raw, 'plain', 'user');
        await raw.$executeRawUnsafe(`CREATE ROLE ${probeRole} NOLOGIN`);
        await raw.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON users TO ${probeRole}`);
    });

    afterAll(async () => {
        await raw.$transaction(async (tx) => {
            await breakGlass(tx);
            await tx.$executeRawUnsafe(`DELETE FROM users WHERE email LIKE '${tag}-%'`);
        });
        await raw.$executeRawUnsafe(`REVOKE ALL ON users FROM ${probeRole}`);
        await raw.$executeRawUnsafe(`DROP ROLE IF EXISTS ${probeRole}`);
        await raw.$disconnect();
    });

    it('refuses to create a new super_admin', async () => {
        await expect(insertUser(raw, 'new-owner', 'super_admin'))
            .rejects.toThrow(/cannot be granted to a new account/);
    });

    it('refuses to promote an existing account', async () => {
        await expect(raw.$executeRawUnsafe(`UPDATE users SET global_role = 'super_admin' WHERE id = $1`, plainId))
            .rejects.toThrow(/cannot be granted to another account/);
        expect(await roleOf(plainId)).toBe('user');
    });

    it('refuses to demote or delete the owner', async () => {
        await expect(raw.$executeRawUnsafe(`UPDATE users SET global_role = 'admin' WHERE id = $1`, ownerId))
            .rejects.toThrow(/cannot be removed from the owner account/);
        await expect(raw.$executeRawUnsafe(`DELETE FROM users WHERE id = $1`, ownerId))
            .rejects.toThrow(/owner\) account cannot be deleted/);
        expect(await roleOf(ownerId)).toBe('super_admin');
    });

    it('lets the owner row change in other ways', async () => {
        await raw.$executeRawUnsafe(`UPDATE users SET name = 'Owner renamed' WHERE id = $1`, ownerId);
        expect(await roleOf(ownerId)).toBe('super_admin');
    });

    it('leaves ordinary writes alone', async () => {
        const id = await insertUser(raw, 'ordinary', 'user');
        await raw.$executeRawUnsafe(`UPDATE users SET global_role = 'admin' WHERE id = $1`, id);
        expect(await roleOf(id)).toBe('admin');
        await raw.$executeRawUnsafe(`DELETE FROM users WHERE id = $1`, id);
        expect(await roleOf(id)).toBeUndefined();
    });

    it('break-glass needs both a superuser and the setting', async () => {
        // The setting without a superuser: refused.
        await expect(raw.$transaction(async (tx) => {
            await breakGlass(tx);
            await tx.$executeRawUnsafe(`SET LOCAL ROLE ${probeRole}`);
            await tx.$executeRawUnsafe(`UPDATE users SET global_role = 'super_admin' WHERE id = $1`, plainId);
        })).rejects.toThrow(/cannot be granted to another account/);
        // A superuser without the setting: refused (every other test).
        // Both, inside one transaction: allowed, and it does not outlive it.
        await raw.$transaction(async (tx) => {
            await breakGlass(tx);
            await tx.$executeRawUnsafe(`UPDATE users SET global_role = 'super_admin' WHERE id = $1`, plainId);
            await tx.$executeRawUnsafe(`UPDATE users SET global_role = 'user' WHERE id = $1`, plainId);
        });
        expect(await roleOf(plainId)).toBe('user');
        await expect(raw.$executeRawUnsafe(`UPDATE users SET global_role = 'super_admin' WHERE id = $1`, plainId))
            .rejects.toThrow(/cannot be granted to another account/);
    });
});
