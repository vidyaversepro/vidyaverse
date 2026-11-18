import net from 'node:net';

/**
 * Fastify `trustProxy` for "N proxies in front of us" (TRUST_PROXY_HOPS).
 *
 * Fastify 4 took the number directly. Fastify 5.12 still accepts a number at
 * runtime but deliberately treats it as "trust nobody" (a hop count alone
 * cannot tell a proxy from a client), so request.ip would become Traefik's
 * address for everyone: one shared rate-limit bucket, the proxy's IP in every
 * audit row. This keeps the hop count and adds the check Fastify wants: the
 * immediate peer (hop 0) must be a private or loopback address — true for
 * Traefik on the Coolify network (the backend publishes no ports) — before any
 * X-Forwarded-For entry is believed.
 */
export function trustProxyHops(hops: number): false | ((addr: string, hop: number) => boolean) {
    if (!Number.isInteger(hops) || hops <= 0) return false;
    return (addr, hop) => hop < hops && (hop > 0 || isPrivateAddress(addr));
}

/** Loopback, RFC 1918, carrier-grade NAT, IPv6 unique-local/link-local, and IPv4-mapped forms. */
export function isPrivateAddress(raw: string): boolean {
    const addr = raw.startsWith('::ffff:') && net.isIPv4(raw.slice(7)) ? raw.slice(7) : raw;
    if (net.isIPv4(addr)) {
        const [a, b] = addr.split('.').map(Number);
        return (
            a === 10 ||
            a === 127 ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127)
        );
    }
    if (net.isIPv6(addr)) {
        const lower = addr.toLowerCase();
        return lower === '::1' || /^f[cd][0-9a-f]{2}:/.test(lower) || /^fe[89ab][0-9a-f]:/.test(lower);
    }
    return false;
}
