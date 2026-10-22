/**
 * P0-2 end to end against a real S3 server and Postgres.
 *
 * Needs an S3-compatible store with two buckets: a PUBLIC one (anonymous read)
 * as R2_BUCKET_NAME and a PRIVATE one as R2_PRIVATE_BUCKET_NAME, with
 * R2_PUBLIC_URL pointing at the public bucket. Skips otherwise. A throwaway
 * MinIO works:
 *
 *   docker run -d -p 127.0.0.1:19000:9000 -e MINIO_ROOT_USER=u -e MINIO_ROOT_PASSWORD=p... minio/minio server /data
 *   mc mb local/vv-public local/vv-private && mc anonymous set download local/vv-public
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import supertest from 'supertest';
import sharp from 'sharp';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import type { FastifyInstance } from 'fastify';

// tests/setup.ts stubs config/minio for unit tests; this suite needs the real one.
vi.unmock('../../src/config/minio');

import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { getS3Client } from '../../src/config/minio';
import { buildApp } from '../../src/index';
import { inlineStorageReferences } from '../../src/lib/asset-inline';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection, cleanupTestData,
} from '../setup';

const configured = Boolean(env.R2_PRIVATE_BUCKET_NAME) && env.R2_ENDPOINT.startsWith('http://127.0.0.1');

async function existsIn(bucket: string, key: string): Promise<boolean> {
    try {
        await getS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
    } catch {
        return false;
    }
}

describe.skipIf(!configured)('private storage for student files (P0-2)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    const t = { a: { inst: '', cookie: '', student: '' }, b: { inst: '', cookie: '', student: '' } };
    let photoRef = '';
    let photoKey = '';
    let storedBytes: Buffer;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        for (const side of [t.a, t.b]) {
            side.inst = (await createTestInstitution()).id;
            const admin = await createTestUser(side.inst, 'school_admin');
            side.cookie = (await createTestSession(admin.id)).cookie;
            const section = await createTestSection((await createTestClass(side.inst)).id);
            side.student = (await prisma.student.create({
                data: {
                    institutionId: side.inst, sectionId: section.id, admissionNumber: `PS${Math.random().toString(36).slice(2, 8)}`,
                    name: 'Photo Student', sex: 'female', dob: new Date('2012-01-01'), status: 'active', customData: {},
                },
            })).id;
        }
    });

    afterAll(async () => {
        await cleanupTestData(t.a.inst);
        await cleanupTestData(t.b.inst);
        await app.close();
    });

    it('an uploaded student photo lands in the private bucket only', async () => {
        const jpeg = await sharp({ create: { width: 300, height: 380, channels: 3, background: { r: 200, g: 120, b: 80 } } }).jpeg().toBuffer();
        const res = await request.post(`/api/v1/student/${t.a.student}/photo`)
            .set('Cookie', t.a.cookie).set('x-institution-id', t.a.inst)
            .attach('photo', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' });
        expect(res.status).toBe(200);

        const row = await prisma.student.findUnique({ where: { id: t.a.student }, select: { photoUrl: true } });
        photoRef = row!.photoUrl!;
        photoKey = photoRef.slice(env.R2_PUBLIC_URL.length + 1);
        expect(photoRef.startsWith(`${env.R2_PUBLIC_URL}/photos/${t.a.inst}/`)).toBe(true); // stored shape unchanged
        expect(await existsIn(env.R2_PRIVATE_BUCKET_NAME!, photoKey)).toBe(true);
        expect(await existsIn(env.R2_BUCKET_NAME, photoKey)).toBe(false);
    });

    it('the stored reference is not fetchable anonymously', async () => {
        const anon = await fetch(photoRef);
        expect(anon.status).toBeGreaterThanOrEqual(400);
    });

    it('the API hands the owning school a working signed URL', async () => {
        const res = await request.get(`/api/v1/student/${t.a.student}`).set('Cookie', t.a.cookie).set('x-institution-id', t.a.inst);
        expect(res.status).toBe(200);
        const url: string = res.body.data.photoUrl;
        expect(url).toContain(`/${env.R2_PRIVATE_BUCKET_NAME}/photos/`);
        expect(url).toContain('X-Amz-Signature=');
        const img = await fetch(url);
        expect(img.status).toBe(200);
        storedBytes = Buffer.from(await img.arrayBuffer());
        expect((await sharp(storedBytes).metadata()).format).toBe('webp');
        expect(res.body.data.thumbUrl).toContain('X-Amz-Signature=');
    });

    it('a reference to another school\'s file planted in a student row comes back as null', async () => {
        await prisma.student.update({
            where: { id: t.b.student },
            data: { photoUrl: photoRef, customData: { nested: { institutionId: t.a.inst, photoUrl: photoRef } } },
        });
        const res = await request.get(`/api/v1/student/${t.b.student}`).set('Cookie', t.b.cookie).set('x-institution-id', t.b.inst);
        expect(res.status).toBe(200);
        expect(res.body.data.photoUrl).toBeNull();
        expect(res.body.data.customData.nested.photoUrl).toBeNull();
        expect(JSON.stringify(res.body)).not.toContain('X-Amz-Signature');
    });

    it('the other school cannot read the student itself either', async () => {
        const res = await request.get(`/api/v1/student/${t.a.student}`).set('Cookie', t.b.cookie).set('x-institution-id', t.b.inst);
        expect([403, 404]).toContain(res.status);
    });

    it('rendering inlines the owning school\'s file and drops another school\'s', async () => {
        const own = await inlineStorageReferences({ student: { photoUrl: photoRef } }, t.a.inst);
        expect(own.student.photoUrl).toBe(`data:image/webp;base64,${storedBytes.toString('base64')}`);
        const foreign = await inlineStorageReferences({ student: { photoUrl: photoRef } }, t.b.inst);
        expect(foreign.student.photoUrl).toBe('');
    });
});
