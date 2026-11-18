/**
 * Creates one row of any Prisma model inside a given institution, filling every
 * required field from the schema (Prisma DMMF) and creating required parent
 * rows recursively. Text fields carry a marker string so a response that leaks
 * the row can be recognised without knowing its shape.
 *
 * Used by tests/integration/cross-tenant.test.ts to seed "the other school".
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { prisma } from '../../src/config/database';
import { fullDatamodel } from '../../src/lib/schema-meta';

type Field = Prisma.DMMF.Field;
const models = new Map(fullDatamodel().models.map((m) => [m.name, m]));
const enums = new Map(fullDatamodel().enums.map((e) => [e.name, e.values.map((v) => v.name)]));


// The runtime DMMF carries no native column types, so VarChar(n) limits are
// read from the schema source.
const varcharLimits = new Map<string, number>();
{
    let current = '';
    for (const line of readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8').split(/\r?\n/)) {
        const model = line.match(/^model (\w+) \{/);
        if (model) { current = model[1]; continue; }
        const field = line.match(/^\s+(\w+)\s+\S+.*@db\.(?:VarChar|Char)\((\d+)\)/);
        if (current && field) varcharLimits.set(`${current}.${field[1]}`, Number(field[2]));
    }
}

const modelOfField = new WeakMap<Field, string>();
function maxLen(f: Field): number {
    return varcharLimits.get(`${modelOfField.get(f)}.${f.name}`) ?? 200;
}

export class RowFactory {
    private rows = new Map<string, Record<string, any>>();
    private seq = 0;
    readonly failures = new Map<string, string>();

    /** `db`: another database than the app's (the anonymiser test seeds a scratch one). */
    constructor(readonly institutionId: string, readonly marker: string, seed: Record<string, Record<string, any>> = {}, private readonly db: PrismaClient = prisma) {
        for (const [model, row] of Object.entries(seed)) this.rows.set(model, row);
    }

    private delegate(model: string) {
        return (this.db as any)[model.charAt(0).toLowerCase() + model.slice(1)];
    }

    get(model: string): Record<string, any> | undefined {
        return this.rows.get(model);
    }

    /** Every model that has a row in this institution. */
    models(): string[] {
        return [...this.rows.keys()];
    }

    private text(f: Field): string {
        const base = `${this.marker}${(++this.seq).toString(36)}`;
        if (f.type === 'String' && /email/i.test(f.name)) return `${base.toLowerCase()}@xt.test`.slice(-maxLen(f));
        return base.slice(0, Math.max(maxLen(f), 1));
    }

    private scalar(f: Field): unknown {
        if (f.kind === 'enum') return enums.get(f.type)![0];
        switch (f.type) {
            case 'String': return f.name === 'institutionId' ? this.institutionId : this.text(f);
            case 'Int': case 'BigInt': return 1;
            case 'Float': case 'Decimal': return 1;
            case 'Boolean': return false;
            case 'DateTime': return new Date();
            case 'Json': return {};
            case 'Bytes': return Buffer.from('x');
            default: return null;
        }
    }

    /** The row for `model` in this institution, created on first use. */
    async ensure(model: string, depth = 0): Promise<Record<string, any> | null> {
        const existing = this.rows.get(model);
        if (existing) return existing;
        if (this.failures.has(model)) return null;
        const meta = models.get(model);
        if (!meta || depth > 8) return null;
        for (const f of meta.fields) modelOfField.set(f, model);

        const data: Record<string, unknown> = {};
        const fkFields = new Set<string>();
        try {
            for (const f of meta.fields) {
                if (f.kind !== 'object' || !f.relationFromFields?.length) continue;
                f.relationFromFields.forEach((n) => fkFields.add(n));
                // Always owned by the institution, even where the column is
                // optional (null there means "platform-wide", a different case).
                if (f.type === 'Institution') {
                    data[f.relationFromFields[0]] = this.institutionId;
                    continue;
                }
                const required = f.relationFromFields.some((n) => meta.fields.find((x) => x.name === n)?.isRequired);
                const wantOptional = f.type === 'Student' || f.type === 'Section' || f.type === 'Class';
                if (!required && !wantOptional) continue;
                const parent = await this.ensure(f.type, depth + 1);
                if (!parent) {
                    if (required) throw new Error(`parent ${f.type} unavailable`);
                    continue;
                }
                f.relationFromFields.forEach((n, i) => { data[n] = parent[f.relationToFields![i]]; });
            }
            for (const f of meta.fields) {
                if (f.kind === 'object' || fkFields.has(f.name) || f.isUpdatedAt || f.isList) continue;
                if (f.name === 'institutionId') { data[f.name] = this.institutionId; continue; }
                const generated = f.isId && f.hasDefaultValue;
                if (generated) continue;
                if (f.isId) { data[f.name] = f.type === 'String' ? randomUUID() : 1; continue; }
                if (f.isRequired && !f.hasDefaultValue) data[f.name] = this.scalar(f);
                else if (!f.isRequired && f.type === 'String' && f.kind === 'scalar' && maxLen(f) >= 40 && /name|title|description|notes|remark|message|body|subject|content|label/i.test(f.name)) {
                    data[f.name] = this.text(f); // more chances to spot a leak
                }
            }
            const row = await this.delegate(model).create({ data });
            this.rows.set(model, row);
            return row;
        } catch (err) {
            this.failures.set(model, err instanceof Error ? err.message.split('\n').slice(-1)[0].slice(0, 160) : String(err));
            return null;
        }
    }

    /** Re-read a row by primary key (undefined if gone). */
    async reload(model: string): Promise<Record<string, any> | undefined> {
        const row = this.rows.get(model);
        const meta = models.get(model);
        if (!row || !meta) return undefined;
        const pk = meta.fields.find((f) => f.isId)?.name ?? 'id';
        return (await this.delegate(model).findUnique({ where: { [pk]: row[pk] } })) ?? undefined;
    }
}
