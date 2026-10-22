import { describe, it, expect, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import {
    blindIndex,
    currentKeyId,
    decryptPii,
    encryptPii,
    keyIdOf,
    PiiCryptoError,
    resetPiiKeyCacheForTests,
} from '../pii-crypto.js';

const CTX = 'student.aadhaar';
const originalKey = env.PII_ENCRYPTION_KEY;
const originalPrevious = env.PII_ENCRYPTION_KEY_PREVIOUS;

afterEach(() => {
    env.PII_ENCRYPTION_KEY = originalKey;
    env.PII_ENCRYPTION_KEY_PREVIOUS = originalPrevious;
    resetPiiKeyCacheForTests();
});

describe('encryptPii / decryptPii', () => {
    it('round-trips and never contains the plaintext', () => {
        const token = encryptPii('123456789012', CTX);
        expect(token).toMatch(/^v1\.[0-9a-f]{8}\.[\w-]+\.[\w-]+\.[\w-]+$/);
        expect(token).not.toContain('123456789012');
        expect(decryptPii(token, CTX)).toBe('123456789012');
    });

    it('uses a fresh IV every time', () => {
        expect(encryptPii('123456789012', CTX)).not.toBe(encryptPii('123456789012', CTX));
    });

    it('refuses a ciphertext moved to another field (AAD binding)', () => {
        const token = encryptPii('123456789012', CTX);
        expect(() => decryptPii(token, 'guardian.aadhaar')).toThrow(PiiCryptoError);
    });

    it('refuses a tampered ciphertext', () => {
        const parts = encryptPii('123456789012', CTX).split('.');
        const body = Buffer.from(parts[3], 'base64url');
        body[0] ^= 0x01;
        parts[3] = body.toString('base64url');
        expect(() => decryptPii(parts.join('.'), CTX)).toThrow(PiiCryptoError);
    });

    it('rejects unknown formats', () => {
        expect(() => decryptPii('123456789012', CTX)).toThrow(PiiCryptoError);
        expect(() => decryptPii('v2.a.b.c.d', CTX)).toThrow(PiiCryptoError);
    });

    it('decrypts with the previous key during rotation, and not after it is removed', () => {
        const oldKey = randomBytes(32).toString('base64');
        env.PII_ENCRYPTION_KEY = oldKey;
        resetPiiKeyCacheForTests();
        const token = encryptPii('123456789012', CTX);
        const oldKid = keyIdOf(token);

        env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
        env.PII_ENCRYPTION_KEY_PREVIOUS = oldKey;
        resetPiiKeyCacheForTests();
        expect(currentKeyId()).not.toBe(oldKid);
        expect(decryptPii(token, CTX)).toBe('123456789012');

        env.PII_ENCRYPTION_KEY_PREVIOUS = undefined;
        resetPiiKeyCacheForTests();
        expect(() => decryptPii(token, CTX)).toThrow(/No key available/);
    });
});

describe('blindIndex', () => {
    it('is deterministic, hex, and context-separated', () => {
        const a = blindIndex('123456789012', CTX);
        expect(a).toMatch(/^[0-9a-f]{64}$/);
        expect(blindIndex('123456789012', CTX)).toBe(a);
        expect(blindIndex('123456789013', CTX)).not.toBe(a);
        expect(blindIndex('123456789012', 'other.field')).not.toBe(a);
    });

    it('depends on the key, so a leaked database alone cannot brute-force it', () => {
        const a = blindIndex('123456789012', CTX);
        env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
        resetPiiKeyCacheForTests();
        expect(blindIndex('123456789012', CTX)).not.toBe(a);
    });
});
