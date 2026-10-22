/**
 * Field-level encryption for regulated identifiers (Aadhaar today).
 *
 * - Confidentiality: AES-256-GCM with a random 96-bit IV per value. The field's
 *   context string ("student.aadhaar") is bound as AAD, so a ciphertext copied
 *   into another kind of field fails authentication instead of decrypting.
 * - Lookups: a keyed HMAC-SHA256 "blind index" of the normalised value lets the
 *   app find duplicates with an equality match without decrypting anything, and
 *   without the hash being reversible by brute force (Aadhaar has only ~10^12
 *   values, so an unkeyed hash would be).
 * - Keys: both sub-keys are derived with HKDF from one 32-byte master key
 *   (PII_ENCRYPTION_KEY). Every ciphertext carries a key id, so rotating means
 *   setting the new key, moving the old one to PII_ENCRYPTION_KEY_PREVIOUS and
 *   re-running scripts/backfill-aadhaar-encryption.ts --rotate.
 *
 * Token format: `v1.<kid>.<iv>.<ciphertext>.<tag>` (base64url segments).
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Development only: lets a fresh checkout save students without extra setup.
// env.ts refuses to boot in production without a real key, so this can never
// protect production data.
const DEV_FALLBACK_KEY = Buffer.alloc(32, 'vidyaverse-dev-only-pii-key');

interface KeySet {
    kid: string;
    encKey: Buffer;
    indexKey: Buffer;
}

export class PiiCryptoError extends Error {}

function derive(master: Buffer, label: string): Buffer {
    return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `vidyaverse:pii:${label}`, 32));
}

function keySetFrom(master: Buffer): KeySet {
    return {
        kid: derive(master, 'kid').subarray(0, 4).toString('hex'),
        encKey: derive(master, 'aes-256-gcm'),
        indexKey: derive(master, 'blind-index'),
    };
}

let current: KeySet | null = null;
let previous: KeySet | null = null;
let warnedDevKey = false;

function currentKeys(): KeySet {
    if (current) return current;
    if (env.PII_ENCRYPTION_KEY) {
        current = keySetFrom(Buffer.from(env.PII_ENCRYPTION_KEY, 'base64'));
    } else {
        if (env.NODE_ENV === 'production') {
            throw new PiiCryptoError('PII_ENCRYPTION_KEY is not configured');
        }
        if (!warnedDevKey) {
            logger.warn('PII_ENCRYPTION_KEY not set — using the insecure development key for PII encryption');
            warnedDevKey = true;
        }
        current = keySetFrom(DEV_FALLBACK_KEY);
    }
    return current;
}

function keysForKid(kid: string): KeySet | null {
    const now = currentKeys();
    if (now.kid === kid) return now;
    if (!previous && env.PII_ENCRYPTION_KEY_PREVIOUS) {
        previous = keySetFrom(Buffer.from(env.PII_ENCRYPTION_KEY_PREVIOUS, 'base64'));
    }
    return previous && previous.kid === kid ? previous : null;
}

/** Key id that new ciphertexts are written with (used by the rotation script). */
export function currentKeyId(): string {
    return currentKeys().kid;
}

export function encryptPii(plaintext: string, context: string): string {
    const keys = currentKeys();
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', keys.encKey, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, keys.kid, iv.toString('base64url'), body.toString('base64url'), tag.toString('base64url')].join('.');
}

export function decryptPii(token: string, context: string): string {
    const parts = token.split('.');
    if (parts.length !== 5 || parts[0] !== VERSION) {
        throw new PiiCryptoError('Unrecognised PII ciphertext format');
    }
    const [, kid, ivPart, bodyPart, tagPart] = parts;
    const keys = keysForKid(kid);
    if (!keys) throw new PiiCryptoError(`No key available for PII key id ${kid}`);
    try {
        const decipher = createDecipheriv('aes-256-gcm', keys.encKey, Buffer.from(ivPart, 'base64url'), {
            authTagLength: TAG_BYTES,
        });
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
        return Buffer.concat([decipher.update(Buffer.from(bodyPart, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
        // Never echo crypto internals: a tampered or mis-keyed value is just "invalid".
        throw new PiiCryptoError('PII ciphertext failed authentication');
    }
}

/** Key id embedded in a ciphertext, or null when the format is not recognised. */
export function keyIdOf(token: string): string | null {
    const parts = token.split('.');
    return parts.length === 5 && parts[0] === VERSION ? parts[1] : null;
}

/** Deterministic keyed hash for equality lookups. Hex, 64 chars. */
export function blindIndex(normalisedValue: string, context: string): string {
    return createHmac('sha256', currentKeys().indexKey).update(`${context}\0${normalisedValue}`).digest('hex');
}

/** Test seam: forget derived keys so a test can swap env values. */
export function resetPiiKeyCacheForTests(): void {
    current = null;
    previous = null;
}
