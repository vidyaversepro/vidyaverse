/**
 * From stored storage references to URLs a client may use — without letting one
 * tenant reach another tenant's private objects.
 *
 * The database stores `${R2_PUBLIC_URL}/<key>` for every object (config/minio.ts,
 * "Public vs private objects"). For a private-class key that string is only a
 * reference; this module replaces it in every API response with a short-lived
 * signed URL, after checking that the key's owning institution is one the
 * requester may see.
 *
 * What counts as "may see" comes only from server-side facts: the RBAC-verified
 * request institution, the user's memberships, super_admin, or a scope a handler
 * set explicitly from a DB row (request.storageScope). Never from an
 * `institutionId` found inside the payload — a student's free-form `customData`
 * JSON could carry one.
 *
 * Signed URLs are minted on an hourly signing window with a two-hour expiry, so
 * the same object gets the same URL for an hour (browsers can cache photos) and
 * every URL handed out is valid for at least an hour.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { bucketForKey, getS3Client, isPrivateBucketEnabled, privateObjectOwner } from '../config/minio.js';
import { logger } from './logger.js';

declare module 'fastify' {
    interface FastifyRequest {
        /** Institution whose private files this response may expose, set by a handler from a DB row. */
        storageScope?: string;
    }
}

export interface StorageAccess {
    all: boolean;
    institutionIds: ReadonlySet<string>;
}

const SIGNING_WINDOW_MS = 60 * 60 * 1000;
const SIGNED_URL_TTL_SECONDS = 2 * 60 * 60;
const MAX_REFERENCE_LENGTH = 2048;
const MAX_DEPTH = 12;
const signedCache = new Map<string, { window: number; url: string }>();

function trimSlash(value: string): string {
    return value.replace(/\/+$/, '');
}

/** The object key `value` refers to, if it points into our storage; otherwise null. */
export function storageKeyFromReference(value: string): string | null {
    if (value.length > MAX_REFERENCE_LENGTH || !value.startsWith('http')) return null;

    const publicPrefix = `${trimSlash(env.R2_PUBLIC_URL)}/`;
    if (value.startsWith(publicPrefix)) {
        const key = value.slice(publicPrefix.length).split(/[?#]/)[0];
        return key || null;
    }

    // A signed URL against the S3 API endpoint: <endpoint>/<bucket>/<key>?X-Amz-...
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    if (url.host !== new URL(env.R2_ENDPOINT).host) return null;
    let path: string;
    try {
        path = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    } catch {
        return null;
    }
    for (const bucket of [env.R2_BUCKET_NAME, env.R2_PRIVATE_BUCKET_NAME]) {
        if (bucket && path.startsWith(`${bucket}/`)) return path.slice(bucket.length + 1) || null;
    }
    return null;
}

/** Signed GET URL for an object, stable within the current signing window. */
export async function signedReadUrl(objectKey: string): Promise<string> {
    const window = Math.floor(Date.now() / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS;
    const cached = signedCache.get(objectKey);
    if (cached && cached.window === window) return cached.url;

    const url = await getSignedUrl(
        getS3Client(),
        new GetObjectCommand({ Bucket: bucketForKey(objectKey), Key: objectKey }),
        { expiresIn: SIGNED_URL_TTL_SECONDS, signingDate: new Date(window) },
    );
    if (signedCache.size >= 20_000) signedCache.clear();
    signedCache.set(objectKey, { window, url });
    return url;
}

export function mayAccessObject(objectKey: string, access: StorageAccess): boolean {
    const owner = privateObjectOwner(objectKey);
    if (owner === null) return true; // public-class object
    return access.all || access.institutionIds.has(owner);
}

/**
 * URL a client can load for one stored reference, or null when the requester may
 * not see it. Public-class references are returned unchanged.
 */
export async function clientUrlFor(reference: string, access: StorageAccess): Promise<string | null> {
    const key = storageKeyFromReference(reference);
    if (key === null || privateObjectOwner(key) === null || !isPrivateBucketEnabled()) return reference;
    if (!mayAccessObject(key, access)) {
        logger.warn({ key }, 'Refused to sign a private object outside the requester\'s institutions');
        return null;
    }
    return signedReadUrl(key);
}

interface Slot {
    container: Record<string, unknown> | unknown[];
    field: string | number;
    key: string;
}

function collect(value: unknown, slots: Slot[], depth: number): void {
    if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return;
    if (Buffer.isBuffer(value) || value instanceof Date) return;
    const entries: Array<[string | number, unknown]> = Array.isArray(value)
        ? value.map((v, i) => [i, v])
        : Object.entries(value as Record<string, unknown>);
    for (const [field, child] of entries) {
        if (typeof child === 'string') {
            const key = storageKeyFromReference(child);
            if (key !== null && privateObjectOwner(key) !== null) {
                slots.push({ container: value as Slot['container'], field, key });
            }
        } else if (child !== null && typeof child === 'object') {
            collect(child, slots, depth + 1);
        }
    }
}

/**
 * Replace every private-object reference in `payload` (in place) with a signed
 * URL, or with null where the requester may not see it. `resolveAccess` is only
 * called when the payload actually contains a private reference.
 */
export async function signPrivateReferences<T>(payload: T, resolveAccess: () => Promise<StorageAccess>): Promise<T> {
    if (!isPrivateBucketEnabled()) return payload;
    const slots: Slot[] = [];
    collect(payload, slots, 0);
    if (slots.length === 0) return payload;

    const access = await resolveAccess();
    const urls = new Map<string, string | null>();
    for (const { key } of slots) {
        if (urls.has(key)) continue;
        if (mayAccessObject(key, access)) {
            urls.set(key, await signedReadUrl(key));
        } else {
            logger.warn({ key }, 'Refused to sign a private object outside the requester\'s institutions');
            urls.set(key, null);
        }
    }
    for (const { container, field, key } of slots) {
        (container as Record<string | number, unknown>)[field] = urls.get(key) ?? null;
    }
    return payload;
}

/** What the current request may see, from server-side facts only. */
export async function storageAccessFor(request: FastifyRequest): Promise<StorageAccess> {
    if (request.user?.globalRole === 'super_admin') return { all: true, institutionIds: new Set() };
    const ids = new Set<string>();
    if (request.storageScope) ids.add(request.storageScope);
    if (request.institutionId) {
        ids.add(request.institutionId); // RBAC already verified membership
    } else if (request.user?.userId) {
        const memberships = await prisma.userInstitutionRole.findMany({
            where: { userId: request.user.userId },
            select: { institutionId: true },
        });
        for (const m of memberships) ids.add(m.institutionId);
    }
    return { all: false, institutionIds: ids };
}

/** Sign private references in every JSON response this app sends. */
export function registerPrivateReferenceSigning(fastify: FastifyInstance): void {
    fastify.addHook('preSerialization', async (request, _reply, payload) =>
        signPrivateReferences(payload, () => storageAccessFor(request)),
    );
}
