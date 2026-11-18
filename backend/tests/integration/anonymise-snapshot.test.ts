/**
 * H5: the staging anonymiser leaves no personal data in any column its policy
 * scrubs. Runs against a scratch database (created, migrated, dropped here),
 * never the suite's own.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { verifyPassword } from 'better-auth/crypto';
import { prisma } from '../../src/config/database';
import { anonymiseDatabase } from '../../src/scripts/anonymise-snapshot';
import { TRUNCATE, textColumns, strategyFor } from '../../src/scripts/anonymise/policy';
import { RowFactory } from '../support/row-factory';
import { createPgAdapter } from '../../src/config/pg-adapter';
import { fullDatamodel } from '../../src/lib/schema-meta';

const MARKER = `PII${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const DB = `vv_anon_test_${Math.random().toString(36).slice(2, 8)}`;
const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

function scratchUrl(): string {
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${DB}`;
    return url.toString();
}

const limits = new Map<string, number>();
{
    let current = '';
    for (const line of readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8').split(/\r?\n/)) {
        const model = line.match(/^model (\w+) \{/);
        if (model) { current = model[1]; continue; }
        const field = line.match(/^\s+(\w+)\s+\S+.*@db\.(?:VarChar|Char)\((\d+)\)/);
        if (current && field) limits.set(`${current}.${field[1]}`, Number(field[2]));
    }
}

describe('staging anonymiser (H5)', () => {
    let client: PrismaClient;
    const tables = new Map(fullDatamodel().models.map((m) => [m.name, m.dbName ?? m.name]));

    beforeAll(async () => {
        await prisma.$executeRawUnsafe(`CREATE DATABASE ${q(DB)}`);
        execSync('npx prisma migrate deploy', { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: scratchUrl() }, stdio: 'pipe' });
        client = new PrismaClient({ adapter: createPgAdapter(scratchUrl(), 4) });

        const institution = await new RowFactory('-', MARKER, {}, client).ensure('Institution');
        const factory = new RowFactory(institution!.id, MARKER, { Institution: institution! }, client);
        for (const m of fullDatamodel().models) await factory.ensure(m.name);
        const user = factory.get('User');
        if (user) await client.account.create({ data: { id: randomUUID(), userId: user.id, providerId: 'google', accountId: `${MARKER}-google` } });

        // Put the marker in every text and JSON column the factory left empty,
        // so the check below covers optional columns too.
        for (const c of textColumns()) {
            const table = q(tables.get(c.model)!);
            const col = q(c.column);
            const limit = limits.get(`${c.model}.${c.field}`) ?? 200;
            const value = c.type === 'Json'
                ? `jsonb_build_object('note', '${MARKER}')`
                : c.isList ? `ARRAY['${MARKER}']` : `left('${MARKER}-' || md5(random()::text), ${limit})`;
            await client.$executeRawUnsafe(`UPDATE ${table} SET ${col} = ${value} WHERE ${col} IS NULL`).catch(() => undefined);
        }
    }, 300_000);

    afterAll(async () => {
        await client?.$disconnect();
        await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${q(DB)} WITH (FORCE)`);
    }, 60_000);

    const markerCount = async (table: string, column: string) => {
        const [{ n }] = await client.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${q(table)} WHERE ${q(column)}::text ILIKE '%${MARKER}%'`);
        return Number(n);
    };

    it('refuses without the right confirmation, or on a database that is not a copy', async () => {
        await expect(anonymiseDatabase({ url: scratchUrl(), confirm: 'other', apply: false, log: () => undefined })).rejects.toThrow(/--confirm/);
        const prodLike = new URL(scratchUrl());
        prodLike.pathname = '/vidyaverse';
        await expect(anonymiseDatabase({ url: prodLike.toString(), confirm: 'vidyaverse', apply: false })).rejects.toThrow(/does not look like a copy/);
        await expect(anonymiseDatabase({ url: scratchUrl(), confirm: DB, apply: true, stagingPassword: 'short' })).rejects.toThrow(/STAGING_PASSWORD/);
    });

    it('a dry run changes nothing', async () => {
        const before = await markerCount(tables.get('Student')!, 'name');
        expect(before).toBeGreaterThan(0);
        await anonymiseDatabase({ url: scratchUrl(), confirm: DB, apply: false, log: () => undefined });
        expect(await markerCount(tables.get('Student')!, 'name')).toBe(before);
    });

    it('leaves no personal data in any scrubbed column', async () => {
        const keptBefore = await markerCount(tables.get('Class')!, 'name');
        const dobBefore = await client.student.findFirst({ select: { id: true, dob: true } });
        const scrubbed = textColumns().filter((c) => strategyFor(c.model, c.field) !== 'keep' && !TRUNCATE.includes(c.model)
            && (limits.get(`${c.model}.${c.field}`) ?? 200) >= MARKER.length); // shorter columns cannot hold the marker
        const seeded: string[] = [];
        for (const c of scrubbed) if (await markerCount(tables.get(c.model)!, c.column)) seeded.push(`${c.model}.${c.field}`);
        // Most scrubbed columns really held personal-looking data before the run.
        expect(seeded.length).toBeGreaterThan(scrubbed.length * 0.8);

        await anonymiseDatabase({ url: scratchUrl(), confirm: DB, apply: true, stagingPassword: 'staging-password-1', log: () => undefined });

        const leaks: string[] = [];
        for (const c of scrubbed) {
            if (await markerCount(tables.get(c.model)!, c.column)) leaks.push(`${c.model}.${c.field} (${strategyFor(c.model, c.field)})`);
        }
        expect(leaks).toEqual([]);

        for (const model of TRUNCATE) {
            const [{ n }] = await client.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${q(tables.get(model)!)}`);
            expect(Number(n), model).toBe(0);
        }

        // Kept columns are untouched (and prove the seeding reached them).
        expect(await markerCount(tables.get('Class')!, 'name')).toBe(keptBefore);
        expect(keptBefore).toBeGreaterThan(0);

        const users = await client.user.findMany({ select: { email: true } });
        expect(users.every((u) => u.email.endsWith('@staging.invalid'))).toBe(true);

        const accounts = await client.account.findMany({ select: { providerId: true, password: true } });
        expect(accounts.every((a) => a.providerId === 'credential')).toBe(true);
        for (const a of accounts.filter((x) => x.password)) {
            expect(await verifyPassword({ hash: a.password!, password: 'staging-password-1' })).toBe(true);
        }

        if (dobBefore?.dob) {
            const after = await client.student.findUnique({ where: { id: dobBefore.id }, select: { dob: true } });
            expect(after?.dob?.getUTCFullYear()).toBe(dobBefore.dob.getUTCFullYear());
        }
    }, 120_000);
});
