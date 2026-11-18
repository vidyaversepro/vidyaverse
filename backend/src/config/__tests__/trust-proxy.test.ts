import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { isPrivateAddress, trustProxyHops } from '../trust-proxy.js';

describe('isPrivateAddress', () => {
    it.each(['10.0.1.18', '127.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.2', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.1.18'])(
        '%s is private', (a) => expect(isPrivateAddress(a)).toBe(true),
    );
    it.each(['8.8.8.8', '172.32.0.1', '172.15.0.1', '104.16.0.1', '2606:4700::1', '::ffff:8.8.8.8', 'not-an-ip'])(
        '%s is not', (a) => expect(isPrivateAddress(a)).toBe(false),
    );
});

describe('trustProxyHops', () => {
    it('is off for 0 or invalid', () => {
        expect(trustProxyHops(0)).toBe(false);
        expect(trustProxyHops(-1)).toBe(false);
        expect(trustProxyHops(1.5)).toBe(false);
    });

    it('trusts N hops when the immediate peer is private', () => {
        const t = trustProxyHops(2) as (a: string, i: number) => boolean;
        expect(t('10.0.1.18', 0)).toBe(true);
        expect(t('104.16.0.1', 1)).toBe(true); // e.g. a Cloudflare edge, hop 2
        expect(t('203.0.113.9', 2)).toBe(false);
        expect(t('203.0.113.9', 0)).toBe(false); // public direct peer: believe nothing
    });

    // Through Fastify 5 itself, so a change in how it applies trustProxy shows up here.
    async function ipSeen(remoteAddress: string, xff: string): Promise<string> {
        const app = Fastify({ trustProxy: trustProxyHops(1) });
        app.get('/', async (req) => ({ ip: req.ip }));
        const res = await app.inject({ url: '/', remoteAddress, headers: { 'x-forwarded-for': xff } });
        await app.close();
        return res.json().ip;
    }

    it('behind the proxy, request.ip is the client the proxy saw (right-most entry)', async () => {
        expect(await ipSeen('10.0.1.18', '198.51.100.7')).toBe('198.51.100.7');
        expect(await ipSeen('10.0.1.18', '6.6.6.6, 198.51.100.7')).toBe('198.51.100.7'); // forged left entry ignored
    });

    it('a direct public client cannot choose its address', async () => {
        expect(await ipSeen('203.0.113.9', '198.51.100.7')).toBe('203.0.113.9');
    });

    it('a bare number is what Fastify 5 refuses to honour (why this exists)', async () => {
        const app = Fastify({ trustProxy: 1 as unknown as boolean });
        app.get('/', async (req) => ({ ip: req.ip }));
        const res = await app.inject({ url: '/', remoteAddress: '10.0.1.18', headers: { 'x-forwarded-for': '198.51.100.7' } });
        await app.close();
        expect(res.json().ip).toBe('10.0.1.18');
    });
});
