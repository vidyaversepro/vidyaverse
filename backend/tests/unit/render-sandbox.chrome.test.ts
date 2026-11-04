/**
 * End-to-end check of the renderer network sandbox against a real Chrome.
 *
 * Two local HTTP servers stand in for "internal service" and "allow-listed asset
 * host". A template that references the internal one through every fetch vector
 * we know of must produce zero hits there, while the allow-listed one must still
 * be reached — the positive control that proves the test can see a fetch at all.
 *
 * Needs a Chrome binary. CI installs with --ignore-scripts, so Puppeteer's
 * download never runs there and this suite skips; run it locally with
 * PUPPETEER_EXECUTABLE_PATH pointing at any recent Chrome.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import puppeteer from 'puppeteer';
import { env } from '../../src/config/env';
import { generatePDFFromHTML, generateImageFromHTML, closeBrowser } from '../../src/utils/pdf-generator';

async function chromePath(): Promise<string | null> {
    const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH;
    if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
    try {
        // A Promise since Puppeteer 25.
        const bundled = await puppeteer.executablePath();
        return existsSync(bundled) ? bundled : null;
    } catch {
        return null;
    }
}

interface CountingServer { server: Server; hits: string[]; origin: string }

async function startCountingServer(): Promise<CountingServer> {
    const hits: string[] = [];
    const server = createServer((req, res) => {
        hits.push(req.url ?? '');
        if ((req.url ?? '').endsWith('.css')) {
            res.writeHead(200, { 'content-type': 'text/css' });
            res.end('body{color:red}');
            return;
        }
        res.writeHead(200, { 'content-type': 'image/gif' });
        // 1x1 transparent GIF
        res.end(Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return { server, hits, origin: `http://127.0.0.1:${port}` };
}

const chrome = await chromePath();

describe.skipIf(!chrome)('document renderer network sandbox (real Chrome)', () => {
    let internal: CountingServer;
    let allowed: CountingServer;
    const originalAllowed = env.PDF_RENDER_ALLOWED_HOSTS;

    beforeAll(async () => {
        process.env.PUPPETEER_EXECUTABLE_PATH = chrome!;
        internal = await startCountingServer();
        allowed = await startCountingServer();
        // Only the second server is allow-listed. Both are on 127.0.0.1, so this
        // also proves the filter keys on host:port, not just the hostname.
        env.PDF_RENDER_ALLOWED_HOSTS = new URL(allowed.origin).host;
    });

    afterAll(async () => {
        env.PDF_RENDER_ALLOWED_HOSTS = originalAllowed;
        await closeBrowser();
        internal?.server.close();
        allowed?.server.close();
    });

    const hostileHtml = (i: string, a: string) => `<!DOCTYPE html>
<html><head>
  <link rel="stylesheet" href="${i}/link.css">
  <style>
    @import url("${i}/import.css");
    body { background-image: url("${i}/background.gif"); }
  </style>
  <meta http-equiv="refresh" content="0;url=${i}/meta-refresh">
</head><body>
  <img src="${i}/img.gif">
  <img srcset="${i}/srcset.gif 1x">
  <picture><source srcset="${i}/picture.gif"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="></picture>
  <iframe src="${i}/iframe"></iframe>
  <object data="${i}/object"></object>
  <embed src="${i}/embed">
  <video poster="${i}/poster.gif"></video>
  <script src="${i}/script.js"></script>
  <script>new Image().src = "${i}/inline-script.gif"; fetch("${i}/fetch");</script>
  <img src="${a}/allowed.gif">
</body></html>`;

    it('PDF render: blocks every vector to a non-allow-listed host', async () => {
        const pdf = await generatePDFFromHTML(hostileHtml(internal.origin, allowed.origin), { width: 85.6, height: 54 });
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(internal.hits).toEqual([]);
        expect(allowed.hits).toContain('/allowed.gif');
    }, 60_000);

    it('image render: blocks the same vectors', async () => {
        internal.hits.length = 0;
        const png = await generateImageFromHTML(hostileHtml(internal.origin, allowed.origin), { width: 85.6, height: 54, scale: 1 });
        expect(png.subarray(1, 4).toString()).toBe('PNG');
        expect(internal.hits).toEqual([]);
    }, 60_000);
});
