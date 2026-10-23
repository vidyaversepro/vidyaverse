import { describe, it, expect } from 'vitest';
import net from 'node:net';
import zlib from 'node:zlib';
import sharp from 'sharp';
import AdmZip from 'adm-zip';
import { normaliseImageUpload, sniffImageKind, withExtension } from '../upload-guard.js';
import { csvCell, toCsv } from '../csv.js';
import { scanBuffer } from '../virus-scan.js';
import { assertArchiveWithinLimits, readEntryWithinLimits, ZIP_LIMITS, ZipLimitError } from '../zip-guard.js';
import { processPhoto } from '../photo-processor.js';

const GPS_EXIF = {
    IFD0: { Make: 'PhoneCo', Model: 'Phone 12' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '28/1 36/1 50/1', GPSLongitudeRef: 'E', GPSLongitude: '77/1 12/1 30/1' },
};
const photoWithGps = () =>
    sharp({ create: { width: 640, height: 800, channels: 3, background: { r: 120, g: 90, b: 60 } } })
        .withExif(GPS_EXIF).jpeg().toBuffer();

describe('sniffImageKind', () => {
    it('reads the real format from the bytes', async () => {
        const base = sharp({ create: { width: 4, height: 4, channels: 3, background: '#888' } });
        expect(sniffImageKind(await base.clone().jpeg().toBuffer())).toBe('jpeg');
        expect(sniffImageKind(await base.clone().png().toBuffer())).toBe('png');
        expect(sniffImageKind(await base.clone().webp().toBuffer())).toBe('webp');
        expect(sniffImageKind(await base.clone().gif().toBuffer())).toBe('gif');
        expect(sniffImageKind(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
    });

    it('does not believe a name or a claimed type', () => {
        expect(sniffImageKind(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
        expect(sniffImageKind(Buffer.from('%PDF-1.7 ...'))).toBeNull();
        expect(sniffImageKind(Buffer.alloc(0))).toBeNull();
    });
});

describe('normaliseImageUpload', () => {
    it('drops EXIF, including GPS, and keeps orientation', async () => {
        const out = await normaliseImageUpload(await photoWithGps());
        const meta = await sharp(out.buffer).metadata();
        expect(out.mimetype).toBe('image/jpeg');
        expect(meta.exif).toBeUndefined();
        expect(meta.width).toBe(640);
    });

    it('refuses HTML posing as an image', async () => {
        await expect(normaliseImageUpload(Buffer.from('<html><body>phish</body></html>'))).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_IMAGE' });
    });

    it('refuses SVG unless allowed, and stores allowed SVG as pixels with no markup', async () => {
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><script>alert(1)</script><rect width="40" height="20" fill="red" onload="alert(2)"/></svg>');
        await expect(normaliseImageUpload(svg)).rejects.toMatchObject({ statusCode: 400 });
        const out = await normaliseImageUpload(svg, { allowSvg: true });
        expect(out.mimetype).toBe('image/png');
        expect(sniffImageKind(out.buffer)).toBe('png');
        expect(out.buffer.toString('latin1')).not.toContain('script');
    });

    it('refuses a decompression bomb (huge declared dimensions)', async () => {
        // A few hundred bytes whose header claims 20000 x 20000 px (400 MP).
        const chunk = (type: string, data: Buffer) => {
            const len = Buffer.alloc(4);
            len.writeUInt32BE(data.length);
            const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
            const crc = Buffer.alloc(4);
            crc.writeUInt32BE(zlib.crc32(body) >>> 0);
            return Buffer.concat([len, body, crc]);
        };
        const ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(20000, 0);
        ihdr.writeUInt32BE(20000, 4);
        ihdr.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale
        const bomb = Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            chunk('IHDR', ihdr),
            chunk('IDAT', zlib.deflateSync(Buffer.alloc(20001, 0))),
            chunk('IEND', Buffer.alloc(0)),
        ]);
        expect(bomb.length).toBeLessThan(1000);
        await expect(normaliseImageUpload(bomb)).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
    });

    it('names files by what is stored', () => {
        expect(withExtension('logo.svg', '.png')).toBe('logo.png');
        expect(withExtension('photo', '.jpg')).toBe('photo.jpg');
    });
});

describe('student photo pipeline', () => {
    it('no longer copies the phone EXIF (GPS) into the stored photo', async () => {
        const out = await processPhoto(await photoWithGps(), { tier: 1 });
        expect((await sharp(out.buffer).metadata()).exif).toBeUndefined();
    });
});

describe('CSV export cells', () => {
    it.each(['=HYPERLINK("http://evil","x")', '+91-98765', '-2+3', '@SUM(A1)', '\t=1', '\r=1'])('neutralises %j', (v) => {
        expect(csvCell(v).startsWith(`"'`)).toBe(true);
    });

    it('quotes and escapes, keeps ordinary values and Indian scripts as they are', () => {
        expect(csvCell('Ravi "Ram" Kumar')).toBe('"Ravi ""Ram"" Kumar"');
        expect(csvCell('आरव शर्मा')).toBe('"आरव शर्मा"');
        expect(csvCell(null)).toBe('""');
        expect(csvCell(42)).toBe('"42"');
    });

    it('starts with a UTF-8 BOM so Excel reads Hindi correctly', () => {
        const csv = toCsv([['Name'], ['आरव']]);
        expect(csv.charCodeAt(0)).toBe(0xfeff);
        expect(csv).toBe('\uFEFF"Name"\r\n"आरव"\r\n');
    });
});

describe('ZIP guards', () => {
    it('refuses a bomb entry before inflating it', () => {
        const zip = new AdmZip();
        zip.addFile('ADM-0001.jpg', Buffer.alloc(14 * 1024 * 1024, 0)); // under the size cap, compresses ~1000:1
        const entry = new AdmZip(zip.toBuffer()).getEntries()[0];
        expect(() => readEntryWithinLimits(entry)).toThrow(ZipLimitError);
    });

    it('refuses an entry over the size cap', () => {
        const zip = new AdmZip();
        zip.addFile('ADM-0002.jpg', Buffer.alloc(ZIP_LIMITS.maxEntryBytes + 1, 7));
        const entry = new AdmZip(zip.toBuffer()).getEntries()[0];
        expect(() => readEntryWithinLimits(entry)).toThrow(/larger than 15 MB/);
    });

    it('accepts a real photo', async () => {
        const zip = new AdmZip();
        const jpeg = await photoWithGps();
        zip.addFile('ADM-0003.jpg', jpeg);
        const entries = new AdmZip(zip.toBuffer()).getEntries();
        expect(() => assertArchiveWithinLimits(entries)).not.toThrow();
        expect(readEntryWithinLimits(entries[0]).equals(jpeg)).toBe(true);
    });

    it('refuses too many files', () => {
        const fake = Array.from({ length: ZIP_LIMITS.maxEntries + 1 }, () => ({ header: { size: 1 } })) as never;
        expect(() => assertArchiveWithinLimits(fake)).toThrow(/limit is 5000/);
    });
});

describe('clamd client', () => {
    /** A fake clamd that reassembles the INSTREAM framing and answers like the real one. */
    const fakeClamd = (answer: (payload: Buffer) => string | null) =>
        new Promise<{ port: number; close: () => void; received: Buffer[] }>((resolve) => {
            const received: Buffer[] = [];
            const server = net.createServer((sock) => {
                let buf = Buffer.alloc(0);
                sock.on('data', (d) => {
                    buf = Buffer.concat([buf, d]);
                    if (!buf.subarray(0, 10).equals(Buffer.from('zINSTREAM\0'))) return;
                    let off = 10;
                    const chunks: Buffer[] = [];
                    while (off + 4 <= buf.length) {
                        const len = buf.readUInt32BE(off);
                        if (len === 0) {
                            const payload = Buffer.concat(chunks);
                            received.push(payload);
                            const reply = answer(payload);
                            if (reply !== null) sock.end(`${reply}\0`);
                            return;
                        }
                        if (off + 4 + len > buf.length) return;
                        chunks.push(buf.subarray(off + 4, off + 4 + len));
                        off += 4 + len;
                    }
                });
            });
            server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close(), received }));
        });

    it('streams the whole file in chunks and reports clean / infected', async () => {
        const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
        const clamd = await fakeClamd((p) => (p.includes(Buffer.from('EICAR')) ? 'stream: Eicar-Test-Signature FOUND' : 'stream: OK'));
        try {
            const big = Buffer.alloc(200 * 1024, 3); // forces several 64 KB chunks
            expect(await scanBuffer(big, { host: '127.0.0.1', port: clamd.port })).toEqual({ status: 'clean' });
            expect(clamd.received[0].equals(big)).toBe(true);
            expect(await scanBuffer(eicar, { host: '127.0.0.1', port: clamd.port })).toEqual({ status: 'infected', signature: 'Eicar-Test-Signature' });
        } finally {
            clamd.close();
        }
    });

    it('reports an unreachable scanner as an error, not as clean', async () => {
        const res = await scanBuffer(Buffer.from('x'), { host: '127.0.0.1', port: 1 });
        expect(res.status).toBe('error');
    });

    it('skips (and says so) when no scanner is configured', async () => {
        expect(await scanBuffer(Buffer.from('x'))).toEqual({ status: 'skipped' });
    });
});
