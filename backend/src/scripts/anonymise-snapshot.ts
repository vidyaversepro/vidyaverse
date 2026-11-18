/**
 * Anonymise a COPY of the production database for staging (H5).
 *
 *   tsx src/scripts/anonymise-snapshot.ts --target <postgres url> --confirm <database name>
 *   STAGING_PASSWORD=... tsx src/scripts/anonymise-snapshot.ts --target <url> --confirm <name> --apply
 *       [--keep-emails you@school.in,qa@school.in]
 *
 * Without --apply it only reports what it would change. With --apply it rewrites
 * every personal column (see anonymise/policy.ts) in one transaction: names,
 * phones, emails and addresses become stable fakes; Aadhaar, photos,
 * signatures, health notes, free text and tokens are cleared; sessions, keys
 * and outgoing-message queues are emptied. Every credential login gets
 * STAGING_PASSWORD; --keep-emails keeps those accounts' real addresses so the
 * team can sign in as themselves.
 *
 * Guards: the database name must be typed again (--confirm), must look like a
 * copy (staging / anon / test / copy in the name), must not be the one in
 * PRODUCTION_DATABASE_URL, and the policy must cover every column.
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hashPassword } from 'better-auth/crypto';
import { BIRTH_DATES, TRUNCATE, textColumns, strategyFor, unclassifiedColumns, type Column, type Strategy } from './anonymise/policy.js';
import { createPgAdapter } from '../config/pg-adapter.js';
import { fullDatamodel } from '../lib/schema-meta.js';

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan', 'Rohan', 'Kabir', 'Dhruv', 'Arnav', 'Yash',
    'Ananya', 'Diya', 'Aadhya', 'Saanvi', 'Pari', 'Anika', 'Navya', 'Myra', 'Kiara', 'Ira', 'Meera', 'Riya', 'Tara', 'Isha', 'Kavya', 'Neha', 'Pooja', 'Simran', 'Harpreet', 'Fatima', 'Zoya', 'Joseph', 'Mary', 'Lakshmi', 'Murugan'];
const LAST = ['Sharma', 'Verma', 'Gupta', 'Singh', 'Kumar', 'Patel', 'Shah', 'Reddy', 'Nair', 'Iyer', 'Rao', 'Das', 'Banerjee', 'Mukherjee', 'Joshi',
    'Kulkarni', 'Deshmukh', 'Chauhan', 'Yadav', 'Mishra', 'Pandey', 'Khan', 'Ansari', 'Fernandes', 'Thomas', 'Gill', 'Sandhu', 'Bhat', 'Menon', 'Pillai'];

const NAME_HINT = /staging|anon|test|copy/i;

export interface AnonymiseOptions {
    url: string;
    confirm: string;
    apply: boolean;
    stagingPassword?: string;
    keepEmails?: string[];
    log?: (line: string) => void;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;
const sqlArray = (items: string[]) => `ARRAY[${items.map((s) => `'${s.replace(/'/g, "''")}'`).join(',')}]`;

function databaseName(url: string): string {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/** VarChar(n) limits from the schema source (the runtime DMMF has no native types). */
function varcharLimits(): Map<string, number> {
    const limits = new Map<string, number>();
    let current = '';
    for (const line of readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8').split(/\r?\n/)) {
        const model = line.match(/^model (\w+) \{/);
        if (model) { current = model[1]; continue; }
        const field = line.match(/^\s+(\w+)\s+\S+.*@db\.(?:VarChar|Char)\((\d+)\)/);
        if (current && field) limits.set(`${current}.${field[1]}`, Number(field[2]));
    }
    return limits;
}

/** The SQL expression that replaces one column's value. `rowKey` identifies the row as text. */
function replacement(c: Column, strategy: Exclude<Strategy, 'password'>, rowKey: string, limit?: number): string {
    const col = `t.${q(c.column)}`;
    const hash = (salt: string) => `abs(hashtext(${rowKey} || ':${c.column}:${salt}')::bigint)`;
    const pick = (list: string[], salt: string) => `(${sqlArray(list)})[1 + (${hash(salt)} % ${list.length})::int]`;
    const fit = (expr: string) => (limit ? `left(${expr}, ${limit})` : expr);
    const whenPresent = (expr: string) => `CASE WHEN ${col} IS NULL THEN NULL ELSE ${fit(expr)} END`;

    switch (strategy) {
        case 'person': return whenPresent(`${pick(FIRST, 'f')} || ' ' || ${pick(LAST, 'l')}`);
        case 'firstName': return whenPresent(pick(FIRST, 'f'));
        case 'lastName': return whenPresent(pick(LAST, 'l'));
        case 'email': return whenPresent(`'user-' || substr(md5(${rowKey} || ':${c.column}'), 1, 12) || '@staging.invalid'`);
        // Unique within the table, so unique indexes on phone columns hold.
        case 'phone': return whenPresent(`'9' || lpad(s.rn::text, 9, '0')`);
        case 'address': return whenPresent(`'House ' || (1 + ${hash('a')} % 400) || ', Staging Nagar'`);
        case 'redact': return whenPresent(`'[redacted]'`);
        case 'random': return whenPresent(`md5(random()::text || ${rowKey}) || md5(random()::text)`);
        case 'clear':
            if (!c.isRequired) return 'NULL';
            if (c.isList) return `'{}'`;
            if (c.type === 'Json') return `CASE WHEN jsonb_typeof(${col}::jsonb) = 'array' THEN '[]'::jsonb ELSE '{}'::jsonb END`;
            return `''`;
    }
}

export async function anonymiseDatabase(opts: AnonymiseOptions) {
    const log = opts.log ?? ((line: string) => console.log(line));
    const name = databaseName(opts.url);

    if (opts.confirm !== name) throw new Error(`--confirm must repeat the database name (${name})`);
    if (!NAME_HINT.test(name)) throw new Error(`refusing: "${name}" does not look like a copy (staging, anon, test or copy in the name)`);
    const prod = process.env.PRODUCTION_DATABASE_URL;
    if (prod) {
        const p = new URL(prod);
        const t = new URL(opts.url);
        if (p.hostname === t.hostname && p.port === t.port && databaseName(prod) === name) throw new Error('refusing: target is PRODUCTION_DATABASE_URL');
    }
    const unclassified = unclassifiedColumns();
    if (unclassified.length) throw new Error(`refusing: columns with no anonymisation policy: ${unclassified.join(', ')}`);
    if (opts.apply && (!opts.stagingPassword || opts.stagingPassword.length < 12)) {
        throw new Error('STAGING_PASSWORD (12+ characters) is required with --apply');
    }

    const keep = (opts.keepEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean);
    const limits = varcharLimits();
    const models = new Map(fullDatamodel().models.map((m) => [m.name, m]));
    const byModel = new Map<string, Array<{ column: Column; strategy: Strategy }>>();
    for (const column of textColumns()) {
        const strategy = strategyFor(column.model, column.field);
        if (!strategy || strategy === 'keep' || TRUNCATE.includes(column.model)) continue;
        if (!byModel.has(column.model)) byModel.set(column.model, []);
        byModel.get(column.model)!.push({ column, strategy });
    }

    const client = new PrismaClient({ adapter: createPgAdapter(opts.url, 4) });
    const report: Record<string, number> = {};
    try {
        // Dry run: how many rows each step touches.
        for (const model of TRUNCATE) {
            const table = models.get(model)!.dbName ?? model;
            const [{ n }] = await client.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${q(table)}`);
            report[`${model}: delete`] = Number(n);
        }
        for (const [model, cols] of byModel) {
            const table = models.get(model)!.dbName ?? model;
            const [{ n }] = await client.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${q(table)}`);
            report[`${model}: ${cols.length} column(s)`] = Number(n);
        }
        if (!opts.apply) {
            log(`DRY RUN on ${name} — nothing changed. Rows per step:`);
            for (const [step, n] of Object.entries(report)) log(`  ${step}: ${n}`);
            return { applied: false, report };
        }

        const passwordHash = await hashPassword(opts.stagingPassword!);
        await client.$transaction(async (tx) => {
            for (const model of TRUNCATE) {
                await tx.$executeRawUnsafe(`DELETE FROM ${q(models.get(model)!.dbName ?? model)}`);
            }

            for (const [model, cols] of byModel) {
                const meta = models.get(model)!;
                const table = q(meta.dbName ?? model);
                const idField = meta.fields.find((f) => f.isId);
                const rowKey = idField ? `t.${q(idField.dbName ?? idField.name)}::text` : 't.ctid::text';
                const sets: string[] = [];
                // Bind parameters are numbered in the order they are first used.
                const params: unknown[] = [];
                const param = (value: unknown, cast: string) => { params.push(value); return `$${params.length}::${cast}`; };
                for (const { column, strategy } of cols) {
                    if (strategy === 'password') {
                        sets.push(`${q(column.column)} = CASE WHEN t.${q(column.column)} IS NULL THEN NULL ELSE ${param(passwordHash, 'text')} END`);
                        continue;
                    }
                    let expr = replacement(column, strategy, rowKey, limits.get(`${model}.${column.field}`));
                    // The team's own accounts keep their address, to sign in to staging.
                    if (strategy === 'email' && model === 'User' && keep.length) {
                        expr = `CASE WHEN lower(t.${q(column.column)}) = ANY(${param(keep, 'text[]')}) THEN t.${q(column.column)} ELSE ${expr} END`;
                    }
                    sets.push(`${q(column.column)} = ${expr}`);
                }
                await tx.$executeRawUnsafe(
                    `UPDATE ${table} AS t SET ${sets.join(', ')}
                     FROM (SELECT ctid AS row_ctid, row_number() OVER () AS rn FROM ${table}) AS s
                     WHERE t.ctid = s.row_ctid`,
                    ...params,
                );
            }

            // Social and OIDC logins point at real external accounts.
            const account = models.get('Account')!;
            const provider = account.fields.find((f) => f.name === 'providerId')!;
            await tx.$executeRawUnsafe(`DELETE FROM ${q(account.dbName ?? 'Account')} WHERE ${q(provider.dbName ?? 'providerId')} <> 'credential'`);

            // Their TOTP secrets are gone; admins enrol again on staging.
            const user = models.get('User')!;
            const tfa = user.fields.find((f) => f.name === 'twoFactorEnabled');
            if (tfa) await tx.$executeRawUnsafe(`UPDATE ${q(user.dbName ?? 'User')} SET ${q(tfa.dbName ?? tfa.name)} = false`);

            for (const [model, field] of BIRTH_DATES) {
                const meta = models.get(model)!;
                const f = meta.fields.find((x) => x.name === field)!;
                const col = q(f.dbName ?? f.name);
                const id = meta.fields.find((x) => x.isId)!;
                const key = `${q(id.dbName ?? id.name)}::text`;
                await tx.$executeRawUnsafe(
                    `UPDATE ${q(meta.dbName ?? model)} SET ${col} = make_date(extract(year FROM ${col})::int,
                        1 + (abs(hashtext(${key} || ':m')::bigint) % 12)::int,
                        1 + (abs(hashtext(${key} || ':d')::bigint) % 28)::int)
                     WHERE ${col} IS NOT NULL`,
                );
            }
        }, { timeout: 30 * 60 * 1000, maxWait: 60_000 });

        log(`ANONYMISED ${name}. Rows per step:`);
        for (const [step, n] of Object.entries(report)) log(`  ${step}: ${n}`);
        log('Every credential login now uses STAGING_PASSWORD. Rotate OIDC client secrets for the staging trio apps.');
        return { applied: true, report };
    } finally {
        await client.$disconnect();
    }
}

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

const isMain = process.argv[1] && /anonymise-snapshot\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
    const url = arg('target');
    const confirm = arg('confirm');
    if (!url || !confirm) {
        console.error('usage: anonymise-snapshot --target <postgres url> --confirm <database name> [--apply] [--keep-emails a,b]');
        process.exit(2);
    }
    anonymiseDatabase({
        url,
        confirm,
        apply: process.argv.includes('--apply'),
        stagingPassword: process.env.STAGING_PASSWORD,
        keepEmails: arg('keep-emails')?.split(','),
    }).then(() => process.exit(0), (err) => { console.error(`❌ ${err instanceof Error ? err.message : err}`); process.exit(1); });
}
