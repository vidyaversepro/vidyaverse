import type { FastifyInstance } from 'fastify';
import guardiansRoutes from './guardians.routes.js';

export async function guardiansModule(app: FastifyInstance) {
    app.register(guardiansRoutes, { prefix: '/api/v1/guardians' });
}
