import { Prisma } from '@prisma/client';
import { blindIndex, encryptPii } from '../lib/pii-crypto.js';

/**
 * SECURITY — Aadhaar numbers are never stored or returned in clear.
 *
 * Enforced as a Prisma client extension, like superAdminGuard, because Student rows are
 * written from many places (admin forms, parent onboarding links, the CSV import
 * worker, scripts) and read from many more — including as nested `include`s of
 * ID cards, TCs and marksheets. A per-call-site fix only protects the sites
 * someone remembered.
 *
 * Writes: any `aadharNumber` on a Student create/update/upsert is replaced by
 *   AES-256-GCM ciphertext + a keyed blind index + the last four digits, and the
 *   legacy plaintext column is set to NULL. The masked form handed out by reads
 *   ("XXXX XXXX 1234") is treated as "unchanged", so a form that round-trips
 *   what it was given does not clobber the stored number.
 * Reads: every result, whatever model was queried, has `aadharNumber` replaced
 *   by the masked form and the ciphertext/hash fields removed. The only way to
 *   the full number is the audited reveal endpoint, GET /students/:id/aadhaar.
 */
export const AADHAAR_CONTEXT = 'student.aadhaar';

const MASKED_PATTERN = /^X{4} ?X{4} ?\d{4}$/i;
const WRITE_ACTIONS = new Set([
    'create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert',
]);
const MAX_DEPTH = 10;

export function normalizeAadhaar(raw: string): string {
    return raw.replace(/[\s-]/g, '');
}

export function isMaskedAadhaar(value: string): boolean {
    return MASKED_PATTERN.test(value.trim());
}

export function maskAadhaarLast4(last4: string): string {
    return `XXXX XXXX ${last4}`;
}

/** Blind index for a raw Aadhaar number, for equality lookups on `aadhaarHash`. */
export function aadhaarBlindIndex(raw: string): string {
    return blindIndex(normalizeAadhaar(raw), AADHAAR_CONTEXT);
}

function unwrap(value: unknown): unknown {
    if (value && typeof value === 'object' && 'set' in (value as Record<string, unknown>)) {
        return (value as Record<string, unknown>).set;
    }
    return value;
}

/** Returns a copy of one Student write payload with the Aadhaar field protected. */
export function protectAadhaarWrite<T>(data: T): T {
    if (!data || typeof data !== 'object' || !('aadharNumber' in (data as object))) return data;
    const copy = { ...(data as Record<string, unknown>) };
    const raw = unwrap(copy.aadharNumber);

    if (raw === undefined) return data;

    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
        Object.assign(copy, { aadharNumber: null, aadhaarCiphertext: null, aadhaarHash: null, aadhaarLast4: null });
        return copy as T;
    }

    if (typeof raw !== 'string') return data; // let Prisma reject the type error

    if (isMaskedAadhaar(raw)) {
        delete copy.aadharNumber; // the client echoed back what it was shown
        return copy as T;
    }

    const digits = normalizeAadhaar(raw);
    Object.assign(copy, {
        aadharNumber: null,
        aadhaarCiphertext: encryptPii(digits, AADHAAR_CONTEXT),
        aadhaarHash: blindIndex(digits, AADHAAR_CONTEXT),
        aadhaarLast4: digits.slice(-4),
    });
    return copy as T;
}

function protectArgs(action: string, args: Record<string, unknown>): Record<string, unknown> {
    if (action === 'upsert') {
        return { ...args, create: protectAadhaarWrite(args.create), update: protectAadhaarWrite(args.update) };
    }
    if (Array.isArray(args.data)) {
        return { ...args, data: args.data.map((row) => protectAadhaarWrite(row)) };
    }
    return { ...args, data: protectAadhaarWrite(args.data) };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function redactRow(row: Record<string, unknown>): void {
    let last4: string | null = null;
    if (typeof row.aadhaarLast4 === 'string' && row.aadhaarLast4) {
        last4 = row.aadhaarLast4;
    } else if (typeof row.aadharNumber === 'string' && row.aadharNumber.trim()) {
        // Row not yet backfilled: never hand out the legacy plaintext either.
        last4 = normalizeAadhaar(row.aadharNumber).slice(-4);
    }
    if ('aadharNumber' in row || 'aadhaarCiphertext' in row || 'aadhaarLast4' in row) {
        row.aadharNumber = last4 ? maskAadhaarLast4(last4) : null;
    }
    delete row.aadhaarCiphertext;
    delete row.aadhaarHash;
}

/** Mask Aadhaar in a query result in place, at any nesting depth. */
export function redactAadhaar<T>(value: T, depth = 0): T {
    if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
        for (const item of value) redactAadhaar(item, depth + 1);
        return value;
    }
    if (!isPlainObject(value)) return value; // Date, Decimal, Buffer
    if ('aadharNumber' in value || 'aadhaarCiphertext' in value || 'aadhaarHash' in value) {
        redactRow(value);
    }
    for (const key of Object.keys(value)) {
        const child = value[key];
        if (child !== null && typeof child === 'object') redactAadhaar(child, depth + 1);
    }
    return value;
}

/**
 * Wherever a select asks for `aadharNumber`, also select `aadhaarLast4`: the
 * plaintext column is NULL after encryption, so without the last four digits
 * a narrow select (the CSV export's) would mask to nothing instead of
 * "XXXX XXXX 1234". Walks select/include trees only, never `where`.
 */
export function selectLast4WithAadhaar<T>(node: T, depth = 0): T {
    if (depth > MAX_DEPTH || !node || typeof node !== 'object' || Array.isArray(node)) return node;
    const obj = node as Record<string, unknown>;
    let out: Record<string, unknown> | null = null;
    for (const [key, value] of Object.entries(obj)) {
        if (key === 'where') continue;
        if (key === 'aadharNumber' && value === true && obj.aadhaarLast4 === undefined) {
            out = { ...(out ?? obj), aadhaarLast4: true };
        } else if (value && typeof value === 'object') {
            const next = selectLast4WithAadhaar(value, depth + 1);
            if (next !== value) out = { ...(out ?? obj), [key]: next };
        }
    }
    return (out ?? node) as T;
}

/**
 * The whole protection for one operation: rewrites the args, runs `run`, masks
 * the result. `model` is undefined for raw queries, whose results are masked too.
 */
export async function protectAadhaarOperation(
    model: string | undefined,
    operation: string,
    rawArgs: unknown,
    run: (args: unknown) => Promise<unknown>,
): Promise<unknown> {
    let args = rawArgs;
    if (model === 'Student' && WRITE_ACTIONS.has(operation) && args && typeof args === 'object') {
        args = protectArgs(operation, args as Record<string, unknown>);
    }
    const shaped = args as { select?: unknown; include?: unknown } | undefined;
    if (shaped && typeof shaped === 'object' && !Array.isArray(shaped) && (shaped.select || shaped.include)) {
        const select = selectLast4WithAadhaar(shaped.select);
        const include = selectLast4WithAadhaar(shaped.include);
        if (select !== shaped.select || include !== shaped.include) {
            args = { ...shaped, select, include };
        }
    }
    return redactAadhaar(await run(args));
}

/**
 * Prisma client extension. The top-level $allOperations covers every model
 * (results of any model can carry a nested Student) and raw queries.
 */
export function aadhaarProtection() {
    return Prisma.defineExtension({
        name: 'aadhaarProtection',
        query: {
            async $allOperations({ model, operation, args, query }) {
                return protectAadhaarOperation(model, operation, args, (a) => query(a as typeof args));
            },
        },
    });
}
