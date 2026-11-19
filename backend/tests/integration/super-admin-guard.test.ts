/**
 * The platform-owner role guard (config/super-admin-guard.ts), through the
 * app's real client: proves the extension is wired in and covers every write
 * shape, including the *AndReturn operations and interactive transactions.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/config/database';
import { SuperAdminProtectionError } from '../../src/config/super-admin-guard';
import { withOwnerBreakGlass } from '../setup';

const tag = `sag-${randomUUID().slice(0, 8)}`;
const ownerEmail = `${tag}-owner@example.test`;
const email = (n: string) => `${tag}-${n}@example.test`;
let previousOwnerEmail: string | undefined;

const user = (n: string, extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    email: email(n),
    name: `Guard ${n}`,
    ...extra,
});

async function rejects(p: Promise<unknown>): Promise<void> {
    await expect(p).rejects.toBeInstanceOf(SuperAdminProtectionError);
}

describe('super-admin guard (Prisma extension)', () => {
    let ownerId: string;

    beforeAll(async () => {
        previousOwnerEmail = process.env.SUPER_ADMIN_EMAIL;
        process.env.SUPER_ADMIN_EMAIL = ownerEmail;
        // The database trigger refuses any new super_admin row unless the
        // break-glass is open; the guard still checks the email.
        const owner = await withOwnerBreakGlass((tx) => tx.user.create({
            data: { id: randomUUID(), email: ownerEmail, name: 'Owner', globalRole: 'super_admin' },
        }));
        ownerId = owner.id;
    });

    afterAll(async () => {
        // The guard refuses to delete the owner, so clear the email first; the
        // trigger refuses too, so open the break-glass.
        process.env.SUPER_ADMIN_EMAIL = previousOwnerEmail;
        await withOwnerBreakGlass((tx) => tx.$executeRawUnsafe(`DELETE FROM users WHERE email LIKE '${tag}-%'`));
    });

    it('lets the configured owner email hold the role', async () => {
        const row = await prisma.user.findUnique({ where: { id: ownerId } });
        expect(row?.globalRole).toBe('super_admin');
    });

    it('refuses to create anyone else as super_admin: create, createMany, createManyAndReturn', async () => {
        await rejects(prisma.user.create({ data: user('c1', { globalRole: 'super_admin' }) }));
        await rejects(prisma.user.createMany({ data: [user('c2'), user('c3', { globalRole: 'super_admin' })] }));
        await rejects(prisma.user.createManyAndReturn({ data: [user('c4', { globalRole: 'super_admin' })] }));
        expect(await prisma.user.count({ where: { email: { in: ['c1', 'c2', 'c3', 'c4'].map(email) } } })).toBe(0);
    });

    it('refuses to promote an existing user: update, updateMany, updateManyAndReturn, upsert', async () => {
        const plain = await prisma.user.create({ data: user('p1') });
        await rejects(prisma.user.update({ where: { id: plain.id }, data: { globalRole: 'super_admin' } }));
        await rejects(prisma.user.update({ where: { id: plain.id }, data: { globalRole: { set: 'super_admin' } } }));
        await rejects(prisma.user.updateMany({ where: { id: plain.id }, data: { globalRole: 'super_admin' } }));
        await rejects(prisma.user.updateManyAndReturn({ where: { id: plain.id }, data: { globalRole: 'super_admin' } }));
        await rejects(prisma.user.upsert({
            where: { id: plain.id }, update: { globalRole: 'super_admin' }, create: user('p1x'),
        }));
        await rejects(prisma.user.upsert({
            where: { id: randomUUID() }, update: {}, create: user('p2', { globalRole: 'super_admin' }),
        }));
        const after = await prisma.user.findUnique({ where: { id: plain.id } });
        expect(after?.globalRole).toBe(plain.globalRole);
        expect(after?.globalRole).not.toBe('super_admin');
    });

    it('refuses to demote or delete the owner', async () => {
        await rejects(prisma.user.update({ where: { id: ownerId }, data: { globalRole: 'admin' } }));
        await rejects(prisma.user.updateMany({ where: { email: { startsWith: tag } }, data: { globalRole: 'user' } }));
        await rejects(prisma.user.delete({ where: { id: ownerId } }));
        await rejects(prisma.user.deleteMany({ where: { email: { startsWith: tag } } }));
        const owner = await prisma.user.findUnique({ where: { id: ownerId } });
        expect(owner?.globalRole).toBe('super_admin');
    });

    it('still guards inside an interactive transaction', async () => {
        const plain = await prisma.user.create({ data: user('t1') });
        await rejects(prisma.$transaction(async (tx) => {
            await tx.user.update({ where: { id: plain.id }, data: { globalRole: 'super_admin' } });
        }));
        await rejects(prisma.$transaction(async (tx) => {
            await tx.user.delete({ where: { id: ownerId } });
        }));
    });

    it('leaves ordinary writes alone', async () => {
        const plain = await prisma.user.create({ data: user('o1') });
        const renamed = await prisma.user.update({ where: { id: plain.id }, data: { name: 'Renamed', globalRole: 'admin' } });
        expect(renamed.globalRole).toBe('admin');
        await prisma.user.delete({ where: { id: plain.id } });
        expect(await prisma.user.findUnique({ where: { id: plain.id } })).toBeNull();
    });
});
