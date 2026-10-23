/**
 * Malware scanning for files kept as received (P1-11).
 *
 * Most uploads never need it: images are re-encoded (utils/upload-guard.ts) and
 * CSVs are parsed, so no uploaded bytes are ever served back. The exception is
 * WhatsApp media from parents — PDFs and documents stored raw and later opened
 * by school staff. Those go through clamd when CLAMAV_HOST is set.
 *
 * Speaks clamd's INSTREAM protocol directly over TCP (no extra dependency):
 * "zINSTREAM\0", then <4-byte big-endian length><chunk>..., then a zero length.
 */
import net from 'node:net';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export type ScanResult =
    | { status: 'clean' }
    | { status: 'infected'; signature: string }
    | { status: 'error'; reason: string }
    | { status: 'skipped' };

const CHUNK = 64 * 1024;
const TIMEOUT_MS = 30_000;
let warnedUnconfigured = false;

export function isVirusScanConfigured(): boolean {
    return Boolean(env.CLAMAV_HOST);
}

export async function scanBuffer(buffer: Buffer, opts: { host?: string; port?: number } = {}): Promise<ScanResult> {
    const host = opts.host ?? env.CLAMAV_HOST;
    const port = opts.port ?? env.CLAMAV_PORT;
    if (!host) {
        if (!warnedUnconfigured) {
            logger.warn('CLAMAV_HOST not set — raw uploads (WhatsApp documents) are stored unscanned');
            warnedUnconfigured = true;
        }
        return { status: 'skipped' };
    }

    return new Promise<ScanResult>((resolve) => {
        const socket = net.createConnection({ host, port });
        const replies: Buffer[] = [];
        let settled = false;
        const finish = (result: ScanResult) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolve(result);
        };

        socket.setTimeout(TIMEOUT_MS, () => finish({ status: 'error', reason: 'clamd timed out' }));
        socket.on('error', (err) => finish({ status: 'error', reason: err.message }));
        socket.on('data', (d) => replies.push(d));
        socket.on('end', () => {
            const reply = Buffer.concat(replies).toString('utf8').replace(/\0/g, '').trim();
            // "stream: OK" | "stream: <Signature> FOUND" | "INSTREAM size limit exceeded. ERROR"
            if (/:\s*OK$/.test(reply)) return finish({ status: 'clean' });
            const found = reply.match(/:\s*(.+)\s+FOUND$/);
            if (found) return finish({ status: 'infected', signature: found[1] });
            finish({ status: 'error', reason: reply || 'empty reply from clamd' });
        });
        socket.on('connect', () => {
            socket.write('zINSTREAM\0');
            for (let offset = 0; offset < buffer.length; offset += CHUNK) {
                const chunk = buffer.subarray(offset, offset + CHUNK);
                const size = Buffer.alloc(4);
                size.writeUInt32BE(chunk.length, 0);
                socket.write(size);
                socket.write(chunk);
            }
            socket.write(Buffer.alloc(4)); // zero-length chunk ends the stream
        });
    });
}
