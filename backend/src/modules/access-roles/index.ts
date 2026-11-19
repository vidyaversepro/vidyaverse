import type { FastifyInstance } from 'fastify';
import accessRolesRoutes from './access-roles.routes.js';

export async function accessRolesModule(app: FastifyInstance) {
    app.register(accessRolesRoutes, { prefix: '/api/v1/access-roles' });
}
