/**
 * GET /api/v1/visiting-cards/verify/:institutionCode/:cardNumber
 *
 * Card numbers are per-institution sequences (VC2026000001, ...), so every
 * school has the same numbers; a lookup by number alone is ambiguous across
 * tenants and trivially enumerable. Verification therefore keys on the issuing
 * institution's code plus the exact card number, and returns only what the
 * printed card already shows.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('visiting card verification', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    const a = { id: '', code: '' };
    const b = { id: '', code: '' };
    let viewerCookie: string;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        for (const side of [a, b]) {
            const inst = await createTestInstitution();
            side.id = inst.id;
            side.code = inst.code;
            const staff = await createTestUser(inst.id, 'teacher');
            await prisma.user.update({ where: { id: staff.id }, data: { name: side === a ? 'Asha Verma' : 'Bimal Rao' } });
            // Both schools issue the same first card number.
            await prisma.visitingCard.create({
                data: {
                    institutionId: inst.id, userId: staff.id, cardNumber: 'VC2026000001', status: 'issued',
                    designation: side === a ? 'Physics Teacher' : 'Accountant', issuedAt: new Date(),
                    email: `${side === a ? 'asha' : 'bimal'}@school.test`, phone: '9876543210',
                    frontPdfUrl: `https://storage.test.invalid/visiting-cards/${inst.id}/VC2026000001.pdf`,
                },
            });
            await prisma.visitingCard.create({
                data: { institutionId: inst.id, userId: staff.id, cardNumber: 'VC2026000002', status: 'cancelled' },
            });
        }
        // An ordinary signed-in user from school B does the verifying.
        const viewer = await createTestUser(b.id, 'teacher');
        viewerCookie = (await createTestSession(viewer.id)).cookie;
    }, 60_000); // three sign-ups, each waiting on the sign-up mail

    afterAll(async () => {
        for (const side of [a, b]) {
            await prisma.visitingCard.deleteMany({ where: { institutionId: side.id } });
            await cleanupTestData(side.id);
        }
        await app.close();
    });

    const verify = (path: string) => request.get(`/api/v1/visiting-cards/verify/${path}`).set('Cookie', viewerCookie);

    it('verifies the card of the named institution, not another school with the same number', async () => {
        const res = await verify(`${a.code}/VC2026000001`);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            valid: true,
            card: {
                cardNumber: 'VC2026000001',
                name: 'Asha Verma',
                designation: 'Physics Teacher',
                institution: expect.any(String),
                status: 'issued',
                issuedAt: expect.any(String),
            },
        });
    });

    it('discloses nothing beyond what the printed card shows', async () => {
        const body = JSON.stringify((await verify(`${a.code}/VC2026000001`)).body);
        for (const leak of ['asha@school.test', '9876543210', '.pdf', a.id, 'userId', 'studentId']) {
            expect(body).not.toContain(leak);
        }
    });

    it('does not match partial numbers or names (no search)', async () => {
        for (const probe of [`${a.code}/VC2026`, `${a.code}/000001`, `${a.code}/Asha`]) {
            expect((await verify(probe)).body).toEqual({ valid: false, message: 'Card not found' });
        }
    });

    it('reports cancelled cards as not valid', async () => {
        const res = await verify(`${a.code}/VC2026000002`);
        expect(res.body).toEqual({ valid: false, message: 'This card has been cancelled' });
    });

    it('a card number without the institution code is not a lookup', async () => {
        expect((await verify('VC2026000001')).status).toBe(404);
    });

    it('unknown institution code is just "not found"', async () => {
        expect((await verify('NO-SUCH-SCHOOL/VC2026000001')).body).toEqual({ valid: false, message: 'Card not found' });
    });
});
