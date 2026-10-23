/**
 * Signed verification QR codes for issued documents (P1-12).
 *
 * Every certificate, TC, marksheet, hall ticket, ID card, library card and
 * visiting card carries a QR that opens `${FRONTEND_URL}/v/<token>`. The token
 * is a compact Ed25519-signed reference to the document's record:
 *
 *   payload (22 bytes) = version(1) | key id(4) | document type(1) | record UUID(16)
 *   token              = base64url(payload) "." base64url(signature over payload)
 *
 * ~120 characters, so the QR stays scannable on an 85 mm ID card.
 *
 * Why signed instead of a plain number or URL: document numbers are sequential
 * per school (anyone could enumerate them) and a QR can be printed by anyone,
 * so an unsigned QR proves nothing. A valid signature proves Vidyaverse issued
 * the reference; the verify endpoint then shows the authoritative record —
 * name, status, grade — so an edited printout is caught. The public keys are
 * published (GET /api/v1/verify/keys) for offline verifiers.
 *
 * Keys: DOCUMENT_SIGNING_KEY is a 32-byte Ed25519 seed (base64). It must stay
 * stable for as long as printed documents exist; to rotate, move the old public
 * key into DOCUMENT_SIGNING_PREVIOUS_PUBLIC_KEYS so old QRs keep verifying.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { env } from '../config/env.js';
import { generateQRCodeDataURL } from '../utils/qrcode.js';
import { logger } from '../utils/logger.js';

export const DOCUMENT_TYPES = {
    id_card: 1,
    certificate: 2,
    transfer_certificate: 3,
    marksheet: 4,
    hall_ticket: 5,
    library_card: 6,
    visiting_card: 7,
} as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;
const TYPE_BY_CODE = new Map<number, DocumentType>(
    Object.entries(DOCUMENT_TYPES).map(([k, v]) => [v, k as DocumentType]),
);

const TOKEN_VERSION = 1;
// PKCS#8 DER prefix for a raw Ed25519 seed (RFC 8410).
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
// SPKI DER prefix for a raw Ed25519 public key.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
// Development only; env.ts refuses to boot production without a real key.
const DEV_SEED = createHash('sha256').update('vidyaverse-dev-only-document-signing').digest();

interface SigningKey {
    kid: Buffer; // 4 bytes
    privateKey: KeyObject;
    publicRaw: Buffer;
}

function publicKeyFromRaw(raw: Buffer): KeyObject {
    return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}

function kidOf(publicRaw: Buffer): Buffer {
    return createHash('sha256').update(publicRaw).digest().subarray(0, 4);
}

let signing: SigningKey | null = null;
let verifiers: Map<string, KeyObject> | null = null;
let warnedDev = false;

function signingKey(): SigningKey {
    if (signing) return signing;
    let seed: Buffer;
    if (env.DOCUMENT_SIGNING_KEY) {
        seed = Buffer.from(env.DOCUMENT_SIGNING_KEY, 'base64');
    } else {
        if (env.NODE_ENV === 'production') throw new Error('DOCUMENT_SIGNING_KEY is not configured');
        if (!warnedDev) {
            logger.warn('DOCUMENT_SIGNING_KEY not set — documents are signed with the development key');
            warnedDev = true;
        }
        seed = DEV_SEED;
    }
    const privateKey = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
    const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }) as Buffer;
    const publicRaw = spki.subarray(ED25519_SPKI_PREFIX.length);
    signing = { kid: kidOf(publicRaw), privateKey, publicRaw };
    return signing;
}

function verificationKeys(): Map<string, KeyObject> {
    if (verifiers) return verifiers;
    const current = signingKey();
    const map = new Map<string, KeyObject>([[current.kid.toString('hex'), publicKeyFromRaw(current.publicRaw)]]);
    for (const b64 of (env.DOCUMENT_SIGNING_PREVIOUS_PUBLIC_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean)) {
        const raw = Buffer.from(b64, 'base64');
        if (raw.length === 32) map.set(kidOf(raw).toString('hex'), publicKeyFromRaw(raw));
    }
    verifiers = map;
    return map;
}

function uuidToBytes(uuid: string): Buffer {
    const hex = uuid.replace(/-/g, '');
    if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error(`Not a UUID: ${uuid}`);
    return Buffer.from(hex, 'hex');
}

function bytesToUuid(b: Buffer): string {
    const h = b.toString('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function signDocumentToken(type: DocumentType, recordId: string): string {
    const key = signingKey();
    const payload = Buffer.concat([Buffer.from([TOKEN_VERSION]), key.kid, Buffer.from([DOCUMENT_TYPES[type]]), uuidToBytes(recordId)]);
    const signature = sign(null, payload, key.privateKey);
    return `${payload.toString('base64url')}.${signature.toString('base64url')}`;
}

/** The signed reference in `token`, or null if it is malformed, unknown-key or forged. */
export function verifyDocumentToken(token: string): { type: DocumentType; recordId: string; kid: string } | null {
    if (token.length > 200) return null;
    const [p, s, extra] = token.split('.');
    if (!p || !s || extra !== undefined) return null;
    const payload = Buffer.from(p, 'base64url');
    const signature = Buffer.from(s, 'base64url');
    if (payload.length !== 22 || payload[0] !== TOKEN_VERSION || signature.length !== 64) return null;
    const kid = payload.subarray(1, 5).toString('hex');
    const key = verificationKeys().get(kid);
    if (!key || !verify(null, payload, key, signature)) return null;
    const type = TYPE_BY_CODE.get(payload[5]);
    if (!type) return null;
    return { type, recordId: bytesToUuid(payload.subarray(6, 22)), kid };
}

/** Public keys for offline verification. */
export function documentPublicKeys(): Array<{ kid: string; kty: 'OKP'; crv: 'Ed25519'; x: string; current: boolean }> {
    const current = signingKey().kid.toString('hex');
    return [...verificationKeys().entries()].map(([kid, key]) => ({
        kid,
        kty: 'OKP',
        crv: 'Ed25519',
        x: (key.export({ format: 'der', type: 'spki' }) as Buffer).subarray(ED25519_SPKI_PREFIX.length).toString('base64url'),
        current: kid === current,
    }));
}

export function documentVerificationUrl(type: DocumentType, recordId: string): string {
    return `${(env.FRONTEND_URL || 'https://vidyaverse.app').replace(/\/$/, '')}/v/${signDocumentToken(type, recordId)}`;
}

/** QR (data URI) for a document's verification URL. */
export function documentQRCode(type: DocumentType, recordId: string): Promise<string> {
    return generateQRCodeDataURL(documentVerificationUrl(type, recordId), { errorCorrectionLevel: 'M', width: 240 });
}

/** Test seam. */
export function resetDocumentSigningKeysForTests(): void {
    signing = null;
    verifiers = null;
}
