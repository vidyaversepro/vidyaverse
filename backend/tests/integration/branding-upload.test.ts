/** P1-11 through the real route: branding uploads are checked and re-encoded. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import supertest from 'supertest';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { storage } from '../../src/config/minio';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('institution branding upload', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let cookie: string;
    const upload = storage.uploadFile as unknown as ReturnType<typeof vi.fn>; // stubbed in tests/setup.ts

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        institutionId = (await createTestInstitution()).id;
        const admin = await createTestUser(institutionId, 'main_admin');
        cookie = (await createTestSession(admin.id)).cookie;
    });

    afterAll(async () => {
        await cleanupTestData(institutionId);
        await app.close();
    });

    const post = () => request.post(`/api/v1/institution/${institutionId}/branding`).set('Cookie', cookie).set('x-institution-id', institutionId);

    it('refuses HTML sent as image/png', async () => {
        upload.mockClear();
        const res = await post().attach('logo', Buffer.from('<html><body>phish</body></html>'), { filename: 'logo.png', contentType: 'image/png' });
        expect(res.status).toBe(400);
        expect(upload).not.toHaveBeenCalled();
    });

    it('stores a signature photo without its EXIF/GPS, as the type it really is', async () => {
        upload.mockClear();
        const jpeg = await sharp({ create: { width: 300, height: 120, channels: 3, background: '#fff' } })
            .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '28/1 36/1 50/1' } }).jpeg().toBuffer();
        const res = await post().attach('signature', jpeg, { filename: 'sign.gif', contentType: 'image/gif' });
        expect(res.status).toBeLessThan(300);
        const [objectName, stored, mimetype] = upload.mock.calls[0];
        expect(mimetype).toBe('image/jpeg');
        expect(objectName).toMatch(/\/signatures\/.*sign\.jpg$/);
        expect((await sharp(stored as Buffer).metadata()).exif).toBeUndefined();
    });

    it('rasterises an SVG logo after stripping script', async () => {
        upload.mockClear();
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><script>alert(1)</script><rect width="200" height="80" fill="#0a3"/></svg>';
        const res = await post().attach('logo', Buffer.from(svg), { filename: 'logo.svg', contentType: 'image/svg+xml' });
        expect(res.status).toBeLessThan(300);
        const [, stored, mimetype] = upload.mock.calls[0];
        expect(mimetype).toBe('image/png');
        expect((stored as Buffer).toString('latin1')).not.toContain('<script');
    });
});
