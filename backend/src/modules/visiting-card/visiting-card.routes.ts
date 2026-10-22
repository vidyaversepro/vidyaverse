// @ts-nocheck
import { FastifyPluginAsync } from 'fastify';
import { createVisitingCardService } from './service.js';
import { getTenantPrisma } from '../../lib/prisma-tenant.js';
import { visitingCardQuerySchema } from '@vidyaverse/shared-validation';
import { clientUrlFor, storageAccessFor } from '../../utils/storage-access.js';

function getService(request: any) {
    if (request.institutionId) {
        return createVisitingCardService(getTenantPrisma(request.institutionId));
    }
    return createVisitingCardService();
}



const visitingCardRoutes: FastifyPluginAsync = async (fastify) => {
    // Verify a printed visiting card by the (institution code, card number) pair
    // its QR carries. Exact match, minimal fields — see service.verify(). The old
    // /verify/:cardNumber searched every institution's cards by substring (it only
    // failed to leak because the query it built was invalid and threw a 500).
    fastify.get('/verify/:institutionCode/:cardNumber', {
        config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
        handler: async (request: any) => {
            const { institutionCode, cardNumber } = request.params;
            // Deliberately not tenant-scoped: whoever scans a card does not belong
            // to the issuing institution. The service returns no tenant data.
            return createVisitingCardService().verify(institutionCode, cardNumber);
        },
    });

    // Protected routes
    fastify.register(async (protectedRoutes) => {
        protectedRoutes.addHook('onRequest', fastify.authenticate);

        /**
         * Create/generate visiting card
         */
        protectedRoutes.post('/', {
            preHandler: [fastify.requireInstitution, fastify.requireRole(['main_admin', 'school_admin', 'teacher'])],
            handler: async (request: any, reply) => {
                const institutionId = request.institutionId;
                const data = request.body;
                const result = await getService(request).create(institutionId, data);

                return reply.status(201).send({
                    success: true,
                    data: result,
                });
            },
        });

        /**
         * Generate visiting cards in bulk
         */
        protectedRoutes.post('/bulk', {
            preHandler: [fastify.requireInstitution, fastify.requireRole(['main_admin', 'school_admin'])],
            handler: async (request: any, reply) => {
                const institutionId = request.institutionId;
                const data = request.body;
                const results = await getService(request).generateBulk(institutionId, data);

                return reply.status(201).send({
                    success: true,
                    data: results,
                });
            },
        });

        /**
         * List visiting cards
         */
        protectedRoutes.get('/', {
            preHandler: [fastify.requireInstitution],
            handler: async (request: any) => {
                const institutionId = request.institutionId;
                const query = visitingCardQuerySchema.parse(request.query);
                const result = await getService(request).list(institutionId, query);

                return {
                    success: true,
                    data: result.visitingCards,
                    pagination: result.pagination,
                };
            },
        });

        /**
         * Get visiting card by ID
         */
        protectedRoutes.get('/:id', {
            preHandler: [fastify.requireInstitution],
            handler: async (request: any) => {
                const { id } = request.params;
                const institutionId = request.institutionId;
                const card = await getService(request).getById(id, institutionId);

                return {
                    success: true,
                    data: card,
                };
            },
        });

        /**
         * Download visiting card PDF
         */
        protectedRoutes.get('/:id/download', {
            preHandler: [fastify.requireInstitution],
            handler: async (request: any, reply) => {
                const { id } = request.params;
                const institutionId = request.institutionId;
                const card = await getService(request).getById(id, institutionId);

                if (!card.frontPdfUrl) {
                    return reply.status(404).send({
                        success: false,
                        error: 'PDF not available',
                    });
                }

                const url = await clientUrlFor(card.frontPdfUrl, await storageAccessFor(request));
                if (!url) return reply.status(404).send({ success: false, error: 'PDF not available' });
                return reply.redirect(url);
            },
        });
    });
};

export default visitingCardRoutes;
