/**
 * The shape of a JSON value — its keys and value types, not the values — and
 * a comparison that tells breaking changes from additive ones.
 *
 * Used by the contract snapshot suite (H4). A shape is plain JSON so it can be
 * stored and diffed in review:
 *   "string" | "number" | "boolean" | "null" | "datetime"
 *   { "[]": <element shape> }                        (array; element shapes merged)
 *   { "<key>": <shape>, ... }                         (object; keys sorted)
 *   { "{}": <value shape> }                           (map keyed by ids or dates)
 *   "unknown"                                         (empty array element)
 */
export type Shape = string | { [key: string]: Shape };

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
// Keys that are data, not field names: ids, dates, numbers. Such an object is
// a map, and its keys change with the data.
const DATA_KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}(-\d{2})?|\d+)$/i;

export function shapeOf(value: unknown): Shape {
    if (value === null || value === undefined) return 'null';
    if (Array.isArray(value)) {
        return { '[]': value.reduce<Shape>((acc, v) => mergeShapes(acc, shapeOf(v)), 'unknown') };
    }
    switch (typeof value) {
        case 'string': return ISO_DATETIME.test(value) ? 'datetime' : 'string';
        case 'number': return 'number';
        case 'boolean': return 'boolean';
        case 'object': {
            const keys = Object.keys(value as object);
            if (keys.length > 0 && keys.every((k) => DATA_KEY.test(k))) {
                return { '{}': keys.reduce<Shape>((acc, k) => mergeShapes(acc, shapeOf((value as Record<string, unknown>)[k])), 'unknown') };
            }
            const out: Record<string, Shape> = {};
            for (const key of Object.keys(value as object).sort()) out[key] = shapeOf((value as Record<string, unknown>)[key]);
            return out;
        }
        default: return typeof value;
    }
}

const isArrayShape = (s: Shape): s is { '[]': Shape } => typeof s === 'object' && Object.keys(s).length === 1 && '[]' in s;
const isMapShape = (s: Shape): s is { '{}': Shape } => typeof s === 'object' && Object.keys(s).length === 1 && '{}' in s;
const isObjectShape = (s: Shape): s is Record<string, Shape> => typeof s === 'object' && !isArrayShape(s) && !isMapShape(s);
/** "null"/"unknown" only say no value was seen, so they fit any shape. */
const isOpen = (s: Shape) => s === 'null' || s === 'unknown';

/** Union of two shapes (for array elements, and for widening a baseline). */
export function mergeShapes(a: Shape, b: Shape): Shape {
    if (isOpen(a)) return b === 'unknown' ? a : b;
    if (isOpen(b)) return a;
    if (isArrayShape(a) && isArrayShape(b)) return { '[]': mergeShapes(a['[]'], b['[]']) };
    if (isMapShape(a) && isMapShape(b)) return { '{}': mergeShapes(a['{}'], b['{}']) };
    // An empty map serialises as {} — an object with no keys — so it fits a map.
    if (isMapShape(a) && isObjectShape(b) && Object.keys(b).length === 0) return a;
    if (isMapShape(b) && isObjectShape(a) && Object.keys(a).length === 0) return b;
    if (isObjectShape(a) && isObjectShape(b)) {
        const out: Record<string, Shape> = {};
        for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
            out[key] = key in a && key in b ? mergeShapes(a[key], b[key]) : (a[key] ?? b[key]);
        }
        return out;
    }
    // A datetime is a string with a stricter format; a field seen as both is a string.
    if ((a === 'datetime' && b === 'string') || (a === 'string' && b === 'datetime')) return 'string';
    return a === b ? a : `${a}|${b}`;
}

/**
 * Differences between a recorded shape and the current one.
 * - breaking: a key the baseline had is gone, or a value changed type
 * - additive: a key the baseline did not have (allowed; re-record to keep it)
 */
export function compareShapes(base: Shape, current: Shape, path = '$'): { breaking: string[]; additive: string[] } {
    const breaking: string[] = [];
    const additive: string[] = [];
    if (isOpen(base) || isOpen(current)) return { breaking, additive };

    if (isArrayShape(base) || isArrayShape(current)) {
        if (!(isArrayShape(base) && isArrayShape(current))) {
            breaking.push(`${path}: was ${describe(base)}, now ${describe(current)}`);
        } else {
            const inner = compareShapes(base['[]'], current['[]'], `${path}[]`);
            breaking.push(...inner.breaking);
            additive.push(...inner.additive);
        }
        return { breaking, additive };
    }

    if (isMapShape(base) || isMapShape(current)) {
        const emptyObject = (x: Shape) => isObjectShape(x) && Object.keys(x).length === 0;
        if (isMapShape(base) && isMapShape(current)) {
            const inner = compareShapes(base['{}'], current['{}'], `${path}{}`);
            breaking.push(...inner.breaking);
            additive.push(...inner.additive);
        } else if (!emptyObject(base) && !emptyObject(current)) {
            breaking.push(`${path}: was ${describe(base)}, now ${describe(current)}`);
        }
        return { breaking, additive };
    }

    if (isObjectShape(base) || isObjectShape(current)) {
        if (!(isObjectShape(base) && isObjectShape(current))) {
            breaking.push(`${path}: was ${describe(base)}, now ${describe(current)}`);
            return { breaking, additive };
        }
        for (const key of Object.keys(base)) {
            if (!(key in current)) { breaking.push(`${path}.${key}: removed`); continue; }
            const inner = compareShapes(base[key], current[key], `${path}.${key}`);
            breaking.push(...inner.breaking);
            additive.push(...inner.additive);
        }
        for (const key of Object.keys(current)) if (!(key in base)) additive.push(`${path}.${key}: added`);
        return { breaking, additive };
    }

    // Scalars. A baseline union ("string|number") accepts any of its members.
    const allowed = new Set(String(base).split('|'));
    const seen = String(current).split('|');
    if (allowed.has('string')) allowed.add('datetime');
    if (!seen.every((t) => allowed.has(t))) breaking.push(`${path}: was ${base}, now ${current}`);
    return { breaking, additive };
}

function describe(s: Shape): string {
    if (typeof s === 'string') return s;
    return isArrayShape(s) ? 'array' : isMapShape(s) ? 'map' : 'object';
}
