import type { FastifyInstance } from 'fastify';
import academicSessionsRoutes from './academic-sessions.routes.js';

export async function academicSessionsModule(app: FastifyInstance) {
    app.register(academicSessionsRoutes, { prefix: '/api/v1/academic-sessions' });
}
