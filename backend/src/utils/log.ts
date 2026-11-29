/**
 * One JSON line per log event, so the log search can filter by level, route or request id.
 *
 * Privacy (this is a school product with students who are minors): never pass request bodies, query
 * strings, names, phone numbers, emails, tokens or cookies as fields. Error messages are scrubbed of
 * emails and long digit runs (database errors can echo values) and cut short; only the first stack
 * frames are kept.
 */

export type Level = 'info' | 'warn' | 'error';

const MAX_FIELD = 300;

/** Ids and fixed words that are safe to keep exactly as given (a scrubbed random id would be useless). */
const RAW_KEYS = new Set(['ref', 'requestId', 'method', 'route', 'level', 'status']);

/** Removes emails and runs of 6+ digits (phones, ids, OTPs), and cuts the text short. */
export function scrubText(text: string, max = MAX_FIELD): string {
    return String(text)
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
        .replace(/\+?\d[\d\s-]{4,}\d/g, '[number]')
        .replace(/\d{6,}/g, '[number]')
        .slice(0, max);
}

/** An id or fixed word, kept as given but limited to harmless characters and a short length. */
function rawValue(v: unknown): unknown {
    if (typeof v === 'number' || typeof v === 'boolean') return v;
    return String(v).replace(/[^\w.:/[\] -]/g, '').slice(0, 100);
}

function tidy(value: unknown): unknown {
    if (typeof value === 'string') return scrubText(value);
    if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) return value;
    return scrubText(String(value));
}

/** The error as safe log fields: its type, a scrubbed message and the top of the stack. */
export function errorFields(error: unknown): { error: string; message: string; stack?: string } {
    if (error instanceof Error) {
        const top = (error.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim()).join(' | ');
        return {
            error: error.name || 'Error',
            message: scrubText(error.message || ''),
            stack: top ? scrubText(top, 400) : undefined,
        };
    }
    return { error: 'NonError', message: scrubText(String(error)) };
}

/** The log line as an object (exported for tests). */
export function buildLine(level: Level, msg: string, fields: Record<string, unknown> = {}) {
    const out: Record<string, unknown> = { t: new Date().toISOString(), level, msg };
    for (const [k, v] of Object.entries(fields)) {
        if (v === undefined) continue;
        out[k] = RAW_KEYS.has(k) ? rawValue(v) : tidy(v);
    }
    return out;
}

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
    try {
        const line = JSON.stringify(buildLine(level, msg, fields));
        if (level === 'error') console.error(line);
        else if (level === 'warn') console.warn(line);
        else console.log(line);
    } catch {
        // Logging must never break a request.
    }
}
