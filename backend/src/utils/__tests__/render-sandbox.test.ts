import { describe, it, expect } from 'vitest';
import { isAllowedRenderUrl, allowedRenderHosts } from '../render-sandbox.js';

const ALLOWED = new Set(['storage.test.invalid', 'assets.example.com:8443']);

describe('isAllowedRenderUrl', () => {
    it.each([
        'data:image/png;base64,iVBORw0KGgo=',
        'data:font/woff2;base64,d09GMgAB',
        'blob:https://storage.test.invalid/1b2c',
        'about:blank',
        'about:srcdoc',
        'https://storage.test.invalid/inst/templates/bg.png',
        'http://storage.test.invalid/logo.png',
        'https://STORAGE.test.invalid/upper.png',
        'https://assets.example.com:8443/font.woff2',
    ])('allows %s', (url) => {
        expect(isAllowedRenderUrl(url, ALLOWED)).toBe(true);
    });

    it.each([
        // cloud metadata and internal services — the SSRF targets
        'http://169.254.169.254/latest/meta-data/',
        'http://localhost:3000/api/admin',
        'http://127.0.0.1:5432/',
        'http://coolify:8000/api/v1/applications',
        'http://[::1]/',
        // look-alikes of an allowed host
        'https://storage.test.invalid@evil.example/x.png',
        'https://user:pass@storage.test.invalid/x.png',
        'https://storage.test.invalid.evil.example/x.png',
        'https://evil.example/?u=https://storage.test.invalid',
        'https://storage.test.invalid:8443/x.png',
        'https://assets.example.com/font.woff2',
        // other schemes
        'file:///etc/passwd',
        'file:///C:/Windows/win.ini',
        'ftp://storage.test.invalid/x',
        'ws://storage.test.invalid/socket',
        'javascript:alert(1)',
        'chrome://settings',
        'about:config',
        // junk
        '',
        'not a url',
    ])('blocks %s', (url) => {
        expect(isAllowedRenderUrl(url, ALLOWED)).toBe(false);
    });
});

describe('allowedRenderHosts', () => {
    it('always includes the public asset host', () => {
        // R2_PUBLIC_URL is pinned in vitest.config.unit.ts
        expect(allowedRenderHosts().has('storage.test.invalid')).toBe(true);
    });
});
