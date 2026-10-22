/**
 * Network sandbox for server-side HTML rendering (Puppeteer).
 *
 * Templates are tenant-authored HTML, so anything the renderer fetches is
 * attacker-controlled: `<img src="http://coolify:8000/...">` or a cloud metadata
 * address would make the API server issue requests into the private network
 * (SSRF), and the response could be painted straight into a downloadable PDF.
 *
 * Rendering therefore runs with page JavaScript off and a deny-by-default request
 * filter that only lets through inline URIs and the public asset host. Everything
 * a document legitimately needs — branding, photos, QR codes, fonts — is already
 * inlined as data URIs before render (see lib/asset-inline.ts, lib/document-fonts.ts),
 * so the only remote fetches left are template-studio assets on R2_PUBLIC_URL.
 */
import type { HTTPRequest, Page } from 'puppeteer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

const INLINE_PROTOCOLS = new Set(['data:', 'blob:']);
const INLINE_DOCUMENTS = new Set(['about:blank', 'about:srcdoc']);

/** host[:port] values a render may fetch from, lower-cased. */
export function allowedRenderHosts(): Set<string> {
    const hosts = new Set<string>();
    try {
        hosts.add(new URL(env.R2_PUBLIC_URL).host.toLowerCase());
    } catch {
        // env validation guarantees a URL; a malformed one simply allows nothing
    }
    for (const raw of env.PDF_RENDER_ALLOWED_HOSTS.split(',')) {
        const host = raw.trim().toLowerCase();
        if (host) hosts.add(host);
    }
    return hosts;
}

/**
 * Whether the renderer may load `url`. Comparison is on the parsed `host`, so
 * userinfo tricks (`https://allowed.host@evil.host/`) and port changes do not pass.
 */
export function isAllowedRenderUrl(url: string, allowedHosts: Set<string>): boolean {
    if (INLINE_DOCUMENTS.has(url)) return true;
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    if (INLINE_PROTOCOLS.has(parsed.protocol)) return true;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    return allowedHosts.has(parsed.host.toLowerCase());
}

/** Strip query and fragment so tokens in a blocked URL never reach the logs. */
function describeForLog(url: string): string {
    try {
        const u = new URL(url);
        return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 200);
    } catch {
        return url.slice(0, 60);
    }
}

/**
 * Lock a freshly created page down before any content is set on it.
 * Must be awaited before `page.setContent()`.
 */
export async function applyRenderSandbox(page: Page): Promise<void> {
    const allowedHosts = allowedRenderHosts();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (request: HTTPRequest) => {
        if (request.isInterceptResolutionHandled()) return;
        if (isAllowedRenderUrl(request.url(), allowedHosts)) {
            void request.continue();
            return;
        }
        logger.warn(
            { url: describeForLog(request.url()), resourceType: request.resourceType() },
            'Blocked outbound request from document renderer',
        );
        void request.abort('blockedbyclient');
    });
}
