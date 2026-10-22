import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';

// tests/setup.ts replaces config/minio with a stub; these tests need the real
// key classification and bucket routing.
vi.unmock('../../config/minio.js');

import { env } from '../../config/env.js';
import { bucketForKey, privateObjectOwner } from '../../config/minio.js';
import { signPrivateReferences, signedReadUrl, storageKeyFromReference, type StorageAccess } from '../storage-access.js';
import { inlineStorageReferences } from '../../lib/asset-inline.js';

const PUB = 'https://storage.test.invalid';
const A = 'inst-aaaa';
const B = 'inst-bbbb';
const ref = (key: string) => `${PUB}/${key}`;
const access = (...ids: string[]): StorageAccess => ({ all: false, institutionIds: new Set(ids) });

const originalPrivate = env.R2_PRIVATE_BUCKET_NAME;
beforeEach(() => { env.R2_PRIVATE_BUCKET_NAME = 'vv-private'; });
afterEach(() => {
    env.R2_PRIVATE_BUCKET_NAME = originalPrivate;
    vi.restoreAllMocks();
});

describe('privateObjectOwner / bucketForKey', () => {
    it.each([
        [`photos/${A}/stu-1/photo_3.webp`, A],
        [`photos/${A}/stu-1/thumb_3.webp`, A],
        [`id-cards/${A}/ADM1_1.pdf`, A],
        [`id-cards/${A}/thumbnails/ADM1_1.png`, A],
        [`prints/${A}/id-cards-1.pdf`, A],
        [`certificates/${A}/CERT-1.pdf`, A],
        [`visiting-cards/${A}/VC-1.pdf`, A],
        [`group-photos/${A}/1_original.jpg`, A],
        [`inbound/${A}/wamid.123`, A],
        [`csv-imports/${A}/x-students.csv`, A],
        [`photo-zips/${A}/x-photos.zip`, A],
        [`${A}/pdfs/1-hall-ticket.pdf`, A],
        [`${A}/signatures/1-sign.png`, A],
    ])('%s is private, owned by its institution', (key, owner) => {
        expect(privateObjectOwner(key)).toBe(owner);
        expect(bucketForKey(key)).toBe('vv-private');
    });

    it.each([
        `${A}/photos/1-logo.png`, // institution logos use the "photos" folder name but are public
        `${A}/templates/tpl/bg.png`,
        `${A}/documents/slug/index.html`,
        `${A}/visionarium-articles/1-a.png`,
        'platform/templates/x.png',
        'photos/short',
        `photos/../${A}/x.webp`,
        `photos//${A}/x.webp`,
    ])('%s is public (or malformed) and stays in the public bucket', (key) => {
        expect(privateObjectOwner(key)).toBeNull();
        expect(bucketForKey(key)).toBe(env.R2_BUCKET_NAME);
    });

    it('routes everything to the public bucket when no private bucket is configured', () => {
        env.R2_PRIVATE_BUCKET_NAME = undefined;
        expect(bucketForKey(`photos/${A}/s/p.webp`)).toBe(env.R2_BUCKET_NAME);
    });
});

describe('storageKeyFromReference', () => {
    it('reads stored public-form references, with or without a query', () => {
        expect(storageKeyFromReference(ref(`photos/${A}/s/p.webp`))).toBe(`photos/${A}/s/p.webp`);
        expect(storageKeyFromReference(`${ref(`photos/${A}/s/p.webp`)}?v=3`)).toBe(`photos/${A}/s/p.webp`);
    });

    it('reads signed URLs into either bucket on the S3 endpoint', async () => {
        const signed = await signedReadUrl(`photos/${A}/s/p.webp`);
        expect(storageKeyFromReference(signed)).toBe(`photos/${A}/s/p.webp`);
        expect(storageKeyFromReference('https://r2.test.invalid/vidyaverse/inst/templates/x.png?X-Amz-Signature=1'))
            .toBe('inst/templates/x.png');
    });

    it.each([
        'https://evil.example/photos/inst-aaaa/s/p.webp',
        'https://storage.test.invalid.evil.example/photos/x/y/z',
        'data:image/png;base64,AAAA',
        '/placeholder-photo.png',
        'photos/inst-aaaa/s/p.webp',
        '',
    ])('ignores %s', (value) => {
        expect(storageKeyFromReference(value)).toBeNull();
    });
});

describe('signedReadUrl', () => {
    it('signs against the private bucket with a 2h expiry, stable within the hour', async () => {
        const a = await signedReadUrl(`photos/${A}/s/p.webp`);
        const b = await signedReadUrl(`photos/${A}/s/p.webp`);
        expect(a).toBe(b);
        expect(a).toContain('/vv-private/photos/');
        expect(a).toContain('X-Amz-Expires=7200');
        expect(a).toContain('X-Amz-Signature=');
    });
});

describe('signPrivateReferences', () => {
    it('signs own-institution references, keeps public ones, and nulls other tenants\'', async () => {
        const payload = {
            success: true,
            data: [{
                id: 's1',
                institutionId: A,
                photoUrl: ref(`photos/${A}/s1/photo_1.webp`),
                institution: { logoUrl: ref(`${A}/photos/1-logo.png`), signatureUrl: ref(`${A}/signatures/1-s.png`) },
                idCards: [{ pdfUrl: ref(`id-cards/${A}/ADM1.pdf`) }],
                // a student's free-form JSON pointing at another school's file
                customData: { evil: { institutionId: B, photoUrl: ref(`photos/${B}/s9/photo_1.webp`) } },
            }],
        };
        const resolveAccess = vi.fn(async () => access(A));
        await signPrivateReferences(payload, resolveAccess);
        const row = payload.data[0];
        expect(row.photoUrl).toContain('/vv-private/photos/');
        expect(row.idCards[0].pdfUrl).toContain('X-Amz-Signature=');
        expect(row.institution.signatureUrl).toContain('/vv-private/');
        expect(row.institution.logoUrl).toBe(ref(`${A}/photos/1-logo.png`));
        expect(row.customData.evil.photoUrl).toBeNull();
        expect(resolveAccess).toHaveBeenCalledTimes(1);
    });

    it('does not look up access when there is nothing private in the payload', async () => {
        const resolveAccess = vi.fn(async () => access());
        await signPrivateReferences({ logo: ref(`${A}/photos/l.png`), n: 1 }, resolveAccess);
        expect(resolveAccess).not.toHaveBeenCalled();
    });

    it('signs any institution for a super admin', async () => {
        const payload = { a: ref(`photos/${A}/s/p.webp`), b: ref(`photos/${B}/s/p.webp`) };
        await signPrivateReferences(payload, async () => ({ all: true, institutionIds: new Set() }));
        expect(payload.a).toContain('X-Amz-Signature=');
        expect(payload.b).toContain('X-Amz-Signature=');
    });

    it('re-signs a signed URL that was stored or passed through, with the same tenant check', async () => {
        const stale = await signedReadUrl(`photos/${B}/s/p.webp`);
        const payload = { mine: await signedReadUrl(`photos/${A}/s/p.webp`), theirs: stale };
        await signPrivateReferences(payload, async () => access(A));
        expect(payload.mine).toContain('X-Amz-Signature=');
        expect(payload.theirs).toBeNull();
    });

    it('is a no-op while the private bucket is not configured', async () => {
        env.R2_PRIVATE_BUCKET_NAME = undefined;
        const payload = { p: ref(`photos/${B}/s/p.webp`) };
        await signPrivateReferences(payload, async () => access(A));
        expect(payload.p).toBe(ref(`photos/${B}/s/p.webp`));
    });
});

describe('inlineStorageReferences (render-time)', () => {
    beforeEach(() => {
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(async (command: any) => {
            if (command.constructor.name !== 'GetObjectCommand') throw new Error('unexpected command');
            return { Body: Readable.from([Buffer.from(`bytes-of:${command.input.Key}`)]) } as never;
        });
    });

    it('inlines own private files, drops other tenants\', and keeps public URLs', async () => {
        const data = {
            student: { photoUrl: ref(`photos/${A}/s1/photo_1.webp`) },
            signature: ref(`${A}/signatures/s.png`),
            logo: ref(`${A}/photos/logo.png`),
            injected: { photoUrl: ref(`photos/${B}/s9/photo_1.webp`) },
            presignedPublic: 'https://r2.test.invalid/vidyaverse/inst-aaaa/templates/bg.png?X-Amz-Signature=x',
        };
        await inlineStorageReferences(data, A);
        expect(data.student.photoUrl).toBe(`data:image/webp;base64,${Buffer.from(`bytes-of:photos/${A}/s1/photo_1.webp`).toString('base64')}`);
        expect(data.signature.startsWith('data:image/png;base64,')).toBe(true);
        expect(data.logo).toBe(ref(`${A}/photos/logo.png`));
        expect(data.injected.photoUrl).toBe('');
        expect(data.presignedPublic).toBe(ref('inst-aaaa/templates/bg.png'));
    });

    it('downloads each object once per render', async () => {
        const photo = ref(`photos/${A}/s1/photo_1.webp`);
        await inlineStorageReferences({ a: photo, b: photo, c: [photo] }, A);
        expect(S3Client.prototype.send).toHaveBeenCalledTimes(1);
    });

    it('inlines nothing private when the render has no institution', async () => {
        const data = { p: ref(`photos/${A}/s1/photo_1.webp`) };
        await inlineStorageReferences(data, null);
        expect(data.p).toBe('');
    });
});
