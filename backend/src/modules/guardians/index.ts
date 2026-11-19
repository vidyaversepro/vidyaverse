import type { FastifyInstance } from 'fastify';
import guardiansRoutes from './guardians.routes.js';
import parentPortalRoutes from './parent-portal.routes.js';

export async function guardiansModule(app: FastifyInstance) {
    app.register(guardiansRoutes, { prefix: '/api/v1/guardians' });
    // F4: the parent portal (guardian link checked per request, not rbac).
    app.register(parentPortalRoutes, { prefix: '/api/v1/me/children' });
}
