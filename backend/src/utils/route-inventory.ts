/**
 * Every route the app registers, as { method, url }.
 *
 * Fastify 4 has no public route list, so this records them as they are added.
 * The cross-tenant test suite (tests/integration/cross-tenant.test.ts) probes
 * every route that takes an id; anything new is covered without editing the
 * test. Must be registered before the feature modules.
 */
import type { FastifyInstance, RouteOptions } from 'fastify';

export interface InventoriedRoute {
    method: string;
    url: string;
}

declare module 'fastify' {
    interface FastifyInstance {
        routeInventory: InventoriedRoute[];
    }
}

export function recordRouteInventory(fastify: FastifyInstance): void {
    fastify.decorate('routeInventory', [] as InventoriedRoute[]);
    fastify.addHook('onRoute', (route: RouteOptions) => {
        for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
            if (method === 'HEAD' || method === 'OPTIONS') continue;
            fastify.routeInventory.push({ method, url: route.url });
        }
    });
}
