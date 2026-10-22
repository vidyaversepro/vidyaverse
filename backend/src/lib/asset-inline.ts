/** Shared: fetch a storage object and return a base64 data URI (robust in
 * Puppeteer regardless of bucket public access / presigned TTLs). '' on failure. */
import { downloadFromMinio, extractKey, privateObjectOwner } from '../config/minio.js';
import { env } from '../config/env.js';
import { storageKeyFromReference } from '../utils/storage-access.js';
import { logger } from '../utils/logger.js';

export async function toDataUri(objectKeyOrUrl?: string | null): Promise<string> {
    if (!objectKeyOrUrl) return '';
    try {
        const key = extractKey(objectKeyOrUrl) ?? objectKeyOrUrl;
        const buf = await downloadFromMinio(key);
        const ext = (key.split('.').pop() || '').toLowerCase().split('?')[0];
        const mime =
            ext === 'png' ? 'image/png'
            : ext === 'webp' ? 'image/webp'
            : ext === 'svg' ? 'image/svg+xml'
            : ext === 'gif' ? 'image/gif'
            : 'image/jpeg';
        return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
        return '';
    }
}

const MAX_DEPTH = 12;

/**
 * Make template data renderable without the renderer touching storage itself.
 *
 * - A reference to a private object (student photo, signature, ...) becomes a
 *   data URI: private objects have no public URL, and the render sandbox blocks
 *   the S3 endpoint that signed URLs point at.
 * - A private object owned by a different institution becomes '' — template data
 *   can carry client-supplied values (POST /templates/:id/render, customData),
 *   and a document must never embed another tenant's files.
 * - A signed URL to a public object is rewritten to its public URL, which the
 *   sandbox allows.
 *
 * Mutates `data` in place (callers pass applyMasking's deep copy) and returns it.
 */
export async function inlineStorageReferences<T>(data: T, institutionId: string | null | undefined): Promise<T> {
    const cache = new Map<string, Promise<string>>();
    const publicBase = env.R2_PUBLIC_URL.replace(/\/+$/, '');

    const resolve = (value: string): Promise<string> | null => {
        const key = storageKeyFromReference(value);
        if (key === null) return null;
        const owner = privateObjectOwner(key);
        if (owner === null) {
            return value.startsWith(`${publicBase}/`) ? null : Promise.resolve(`${publicBase}/${key}`);
        }
        if (!institutionId || owner !== institutionId) {
            logger.warn({ key, institutionId }, 'Dropped another institution\'s private object from template data');
            return Promise.resolve('');
        }
        let pending = cache.get(key);
        if (!pending) {
            pending = toDataUri(key);
            cache.set(key, pending);
        }
        return pending;
    };

    const walk = async (value: unknown, depth: number): Promise<void> => {
        if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return;
        if (Buffer.isBuffer(value) || value instanceof Date) return;
        const container = value as Record<string | number, unknown>;
        const fields: Array<string | number> = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value);
        for (const field of fields) {
            const child = container[field];
            if (typeof child === 'string') {
                const replacement = resolve(child);
                if (replacement) container[field] = await replacement;
            } else if (child !== null && typeof child === 'object') {
                await walk(child, depth + 1);
            }
        }
    };

    await walk(data, 0);
    return data;
}
