import { describe, it, expect, afterEach } from 'vitest';
import { randomBytes, randomUUID, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { env } from '../../config/env.js';
import {
    documentPublicKeys,
    documentVerificationUrl,
    resetDocumentSigningKeysForTests,
    signDocumentToken,
    verifyDocumentToken,
} from '../document-signing.js';

const originalKey = env.DOCUMENT_SIGNING_KEY;
const originalPrev = env.DOCUMENT_SIGNING_PREVIOUS_PUBLIC_KEYS;
afterEach(() => {
    env.DOCUMENT_SIGNING_KEY = originalKey;
    env.DOCUMENT_SIGNING_PREVIOUS_PUBLIC_KEYS = originalPrev;
    resetDocumentSigningKeysForTests();
});

describe('document verification tokens', () => {
    it('round-trips type and record id', () => {
        const id = randomUUID();
        const token = signDocumentToken('transfer_certificate', id);
        expect(verifyDocumentToken(token)).toMatchObject({ type: 'transfer_certificate', recordId: id });
    });

    it('stays small enough for a QR on an ID card', () => {
        const url = documentVerificationUrl('id_card', randomUUID());
        expect(signDocumentToken('id_card', randomUUID()).length).toBeLessThanOrEqual(120);
        expect(url.length).toBeLessThan(160);
    });

    it('rejects a token whose payload was altered (e.g. pointed at another record)', () => {
        const [p, s] = signDocumentToken('marksheet', randomUUID()).split('.');
        const payload = Buffer.from(p, 'base64url');
        payload[10] ^= 0x01;
        expect(verifyDocumentToken(`${payload.toString('base64url')}.${s}`)).toBeNull();
    });

    it('rejects a token signed by any other key', () => {
        const forged = signDocumentToken('certificate', randomUUID());
        env.DOCUMENT_SIGNING_KEY = randomBytes(32).toString('base64');
        resetDocumentSigningKeysForTests();
        expect(verifyDocumentToken(forged)).toBeNull();
    });

    it('keeps verifying old tokens after rotation when the old public key is listed', () => {
        const oldSeed = randomBytes(32);
        env.DOCUMENT_SIGNING_KEY = oldSeed.toString('base64');
        resetDocumentSigningKeysForTests();
        const old = signDocumentToken('id_card', randomUUID());
        const oldPublic = documentPublicKeys()[0].x;

        env.DOCUMENT_SIGNING_KEY = randomBytes(32).toString('base64');
        env.DOCUMENT_SIGNING_PREVIOUS_PUBLIC_KEYS = Buffer.from(oldPublic, 'base64url').toString('base64');
        resetDocumentSigningKeysForTests();
        expect(verifyDocumentToken(old)).not.toBeNull();
        expect(documentPublicKeys()).toHaveLength(2);
        expect(documentPublicKeys().filter((k) => k.current)).toHaveLength(1);
    });

    it.each(['', 'abc', 'a.b', 'a.b.c', `${'A'.repeat(30)}.${'B'.repeat(86)}`, 'x'.repeat(500)])('rejects garbage %j', (t) => {
        expect(verifyDocumentToken(t)).toBeNull();
    });

    it('publishes a key that an independent Ed25519 implementation can use', () => {
        const [{ x }] = documentPublicKeys();
        const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
        expect(key.asymmetricKeyType).toBe('ed25519');
        // An independent verify with that key accepts our signature.
        const token = signDocumentToken('certificate', randomUUID());
        const [p, s] = token.split('.');
        expect(cryptoVerify(null, Buffer.from(p, 'base64url'), key, Buffer.from(s, 'base64url'))).toBe(true);
    });
});
