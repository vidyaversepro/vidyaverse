import { FastifyPluginAsync } from 'fastify';
import { documentPublicKeys } from '../../lib/document-signing.js';
import { verifyDocument } from './verify.service.js';

/**
 * Public (no login): whoever scans a document's QR — another school receiving
 * a TC, an employer, an exam-centre invigilator — has no Vidyaverse account.
 * Safe to expose because tokens are signed (no enumeration, no forgery) and
 * the response carries only what the document already prints.
 */
const verifyRoutes: FastifyPluginAsync = async (fastify) => {
    // Ed25519 public keys for offline verification of QR signatures.
    fastify.get('/keys', async (_request, reply) => {
        reply.header('Cache-Control', 'public, max-age=3600');
        return { keys: documentPublicKeys() };
    });

    fastify.get<{ Params: { token: string } }>('/:token', {
        config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
        handler: async (request, reply) => {
            const { outcome, institutionId } = await verifyDocument(request.params.token);
            // Lets the response hook sign the holder photo (hall ticket / ID
            // card) for this one institution, without any login.
            request.storageScope = institutionId;
            reply.header('Cache-Control', 'no-store');
            return outcome;
        },
    });
};

export default verifyRoutes;
