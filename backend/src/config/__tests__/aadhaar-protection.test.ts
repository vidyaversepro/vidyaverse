import { describe, it, expect, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
    AADHAAR_CONTEXT,
    aadhaarBlindIndex,
    aadhaarProtection,
    protectAadhaarOperation,
    protectAadhaarWrite,
    redactAadhaar,
    selectLast4WithAadhaar,
} from '../aadhaar-protection.js';
import { decryptPii } from '../../lib/pii-crypto.js';

describe('protectAadhaarWrite', () => {
    it('replaces the number with ciphertext, hash and last4, and NULLs the plaintext column', () => {
        const out = protectAadhaarWrite({ name: 'A', aadharNumber: '1234 5678-9012' }) as Record<string, unknown>;
        expect(out.aadharNumber).toBeNull();
        expect(decryptPii(out.aadhaarCiphertext as string, AADHAAR_CONTEXT)).toBe('123456789012');
        expect(out.aadhaarHash).toBe(aadhaarBlindIndex('123456789012'));
        expect(out.aadhaarLast4).toBe('9012');
        expect(out.name).toBe('A');
    });

    it('does not mutate the caller\'s object', () => {
        const input = { aadharNumber: '123456789012' };
        protectAadhaarWrite(input);
        expect(input).toEqual({ aadharNumber: '123456789012' });
    });

    it('unwraps Prisma { set } updates', () => {
        const out = protectAadhaarWrite({ aadharNumber: { set: '123456789012' } }) as Record<string, unknown>;
        expect(out.aadhaarLast4).toBe('9012');
        expect(out.aadharNumber).toBeNull();
    });

    it.each(['XXXX XXXX 9012', 'xxxx xxxx 9012', 'XXXXXXXX9012'])('treats the masked form %s as unchanged', (masked) => {
        const out = protectAadhaarWrite({ name: 'A', aadharNumber: masked }) as Record<string, unknown>;
        expect(out).toEqual({ name: 'A' });
    });

    it.each([null, '', '   '])('clears every Aadhaar column for %j', (value) => {
        expect(protectAadhaarWrite({ aadharNumber: value })).toEqual({
            aadharNumber: null,
            aadhaarCiphertext: null,
            aadhaarHash: null,
            aadhaarLast4: null,
        });
    });

    it('leaves payloads without the field untouched', () => {
        const input = { name: 'A' };
        expect(protectAadhaarWrite(input)).toBe(input);
        expect(protectAadhaarWrite(undefined)).toBeUndefined();
    });
});

describe('redactAadhaar', () => {
    it('masks a full row and strips ciphertext and hash', () => {
        const row = { id: '1', aadharNumber: null, aadhaarCiphertext: 'v1.x', aadhaarHash: 'ab', aadhaarLast4: '9012' };
        redactAadhaar(row);
        expect(row).toEqual({ id: '1', aadharNumber: 'XXXX XXXX 9012', aadhaarLast4: '9012' });
    });

    it('masks legacy plaintext rows that the backfill has not reached', () => {
        const row = { aadharNumber: '123456789012', aadhaarCiphertext: null, aadhaarHash: null, aadhaarLast4: null };
        redactAadhaar(row);
        expect(row.aadharNumber).toBe('XXXX XXXX 9012');
    });

    it('reaches students nested in other models, inside arrays', () => {
        const result = [{
            id: 'card',
            issuedAt: new Date('2026-01-01'),
            amount: new Prisma.Decimal('12.50'),
            student: { name: 'A', aadharNumber: '123456789012', section: { students: [{ aadhaarCiphertext: 'v1.y', aadhaarLast4: '0001', aadhaarHash: 'cd' }] } },
        }];
        redactAadhaar(result);
        expect(result[0].student.aadharNumber).toBe('XXXX XXXX 9012');
        expect(result[0].student.section.students[0]).toEqual({ aadhaarLast4: '0001', aadharNumber: 'XXXX XXXX 0001' });
        expect(result[0].issuedAt).toBeInstanceOf(Date);
        expect(result[0].amount.toString()).toBe('12.5');
    });

    it('returns null for students without an Aadhaar', () => {
        const row = { aadharNumber: null, aadhaarCiphertext: null, aadhaarHash: null, aadhaarLast4: null };
        redactAadhaar(row);
        expect(row.aadharNumber).toBeNull();
    });

    it('ignores primitives and rows without the field', () => {
        expect(redactAadhaar(3)).toBe(3);
        expect(redactAadhaar(null)).toBeNull();
        const row = { id: 'x' };
        redactAadhaar(row);
        expect(row).toEqual({ id: 'x' });
    });
});

describe('aadhaarProtection extension', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type Sent = { args: any };
    const run = async (
        params: { model?: string; action?: string; args?: unknown },
        result: unknown = null,
    ) => {
        const query = vi.fn().mockResolvedValue(result);
        const out = await protectAadhaarOperation(
            'model' in params ? params.model : 'Student',
            params.action ?? 'create',
            params.args ?? {},
            query,
        );
        return { out, sent: { args: query.mock.calls[0][0] } as Sent };
    };

    it('is a named Prisma extension', () => {
        expect(aadhaarProtection()).toBeTypeOf('function');
    });

    it('masks raw query results too (no model)', async () => {
        const { out } = await run(
            { model: undefined, action: '$queryRaw', args: [] },
            [{ aadharNumber: '123456789012' }],
        );
        expect(out).toEqual([{ aadharNumber: 'XXXX XXXX 9012' }]);
    });

    it('encrypts on create, createMany, update, updateMany and both upsert branches', async () => {
        for (const action of ['create', 'update', 'updateMany'] as const) {
            const { sent } = await run({ action, args: { where: { id: '1' }, data: { aadharNumber: '123456789012' } } });
            expect(sent.args.data.aadharNumber).toBeNull();
            expect(sent.args.data.aadhaarLast4).toBe('9012');
        }
        for (const action of ['createMany', 'createManyAndReturn'] as const) {
            const many = await run({ action, args: { data: [{ aadharNumber: '111122223333' }, { name: 'B' }] } });
            expect(many.sent.args.data[0].aadhaarLast4).toBe('3333');
            expect(many.sent.args.data[0].aadharNumber).toBeNull();
            expect(many.sent.args.data[1]).toEqual({ name: 'B' });
        }
        const um = await run({ action: 'updateManyAndReturn', args: { where: {}, data: { aadharNumber: '123456789012' } } });
        expect(um.sent.args.data.aadhaarLast4).toBe('9012');

        const upsert = await run({
            action: 'upsert',
            args: { where: { id: '1' }, create: { aadharNumber: '111122223333' }, update: { aadharNumber: '444455556666' } },
        });
        expect(upsert.sent.args.create.aadhaarLast4).toBe('3333');
        expect(upsert.sent.args.update.aadhaarLast4).toBe('6666');
    });

    it('does not rewrite writes to other models', async () => {
        const { sent } = await run({ model: 'Guardian', args: { data: { aadharNumber: '123456789012' } } });
        expect(sent.args.data.aadharNumber).toBe('123456789012');
    });

    it('masks the result of any query, including other models', async () => {
        const { out } = await run(
            { model: 'IdCard', action: 'findMany', args: {} },
            [{ student: { aadharNumber: '123456789012', aadhaarCiphertext: null, aadhaarHash: null, aadhaarLast4: null } }],
        );
        expect(out).toEqual([{ student: { aadharNumber: 'XXXX XXXX 9012', aadhaarLast4: null } }]);
    });
});

describe('selectLast4WithAadhaar', () => {
    it('adds aadhaarLast4 next to a selected aadharNumber, at any depth', () => {
        expect(selectLast4WithAadhaar({ id: true, aadharNumber: true })).toEqual({ id: true, aadharNumber: true, aadhaarLast4: true });
        expect(selectLast4WithAadhaar({ student: { select: { name: true, aadharNumber: true } } }))
            .toEqual({ student: { select: { name: true, aadharNumber: true, aadhaarLast4: true } } });
    });

    it('leaves selects without the field, and where clauses, untouched', () => {
        const select = { id: true, name: true };
        expect(selectLast4WithAadhaar(select)).toBe(select);
        const include = { students: { where: { aadharNumber: '123' } } };
        expect(selectLast4WithAadhaar(include)).toBe(include);
        expect(selectLast4WithAadhaar(undefined)).toBeUndefined();
    });
});
