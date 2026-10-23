import { FastifyRequest, FastifyReply } from 'fastify';
import '@fastify/multipart';
import { service } from './service.js';
import { storage } from '../../config/minio.js';
import { normaliseImageUpload, withExtension } from '../../utils/upload-guard.js';
import { pickFields } from '../../utils/tenant-scope.js';

/** What may be edited on an authority — never its id or institution. */
const AUTHORITY_FIELDS = ['name', 'designation', 'roleType', 'email', 'phone', 'signatureUrl', 'displayOrder'] as const;

export const controller = {
    async list(request: FastifyRequest<{ Querystring: { page?: number; limit?: number; search?: string; status?: string; tier?: string } }>, reply: FastifyReply) {
        const data = await service.findAll(request.query);
        return reply.send(data);
    },

    async checkUniqueness(
        request: FastifyRequest<{ Querystring: { code?: string; adminEmail?: string; contactEmail?: string; excludeInstitutionId?: string } }>,
        reply: FastifyReply
    ) {
        const { code, adminEmail, contactEmail, excludeInstitutionId } = request.query;
        const result = await service.checkUniqueness(code, adminEmail, contactEmail, excludeInstitutionId);
        return reply.send(result);
    },

    async create(request: FastifyRequest, reply: FastifyReply) {
        try {
            const data = await service.create(request.body as never);
            return reply.status(201).send({ data });
        } catch (error: any) {
            if (error.status === 409) {
                return reply.status(409).send({
                    error: 'Conflict',
                    message: error.message,
                    validationErrors: error.validationErrors,
                });
            }
            throw error;
        }
    },

    async getOne(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
        const data = await service.findById(request.params.id);
        if (!data) return reply.status(404).send({ error: 'Not found' });
        return reply.send({ data });
    },

    async update(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
        const data = await service.update(request.params.id, request.body as any);
        return reply.send({ data });
    },

    async delete(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
        await service.delete(request.params.id);
        return reply.status(204).send();
    },

    // ============================================================================
    // ONBOARDING & BRANDING
    // ============================================================================

    async completeOnboarding(request: FastifyRequest<{ Params: { id: string }; Body: { institutionType?: import('@prisma/client').InstitutionType } }>, reply: FastifyReply) {
        const data = await service.completeOnboarding(request.params.id, request.body);
        return reply.send({ data });
    },

    async updateBranding(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
        const institutionId = request.params.id;
        const parts = (request as any).parts();
        let logoUrl: string | undefined;
        let darkLogoUrl: string | undefined;
        let signatureUrl: string | undefined;
        let sealUrl: string | undefined;
        let signatureTitle: string | undefined;

        for await (const part of parts) {
            if (part.type === 'file') {
                // Real image check + re-encode: no markup, no EXIF, no trust in part.mimetype.
                const image = await normaliseImageUpload(await part.toBuffer(), { allowSvg: true });
                const folder = (part.fieldname === 'signature' || part.fieldname === 'seal') ? 'signatures' : 'photos';
                const objectName = storage.generateObjectName(institutionId, folder, withExtension(part.filename, image.ext));
                const url = await storage.uploadFile(objectName, image.buffer, image.mimetype);

                if (part.fieldname === 'logo') logoUrl = url;
                if (part.fieldname === 'darkLogo') darkLogoUrl = url;
                if (part.fieldname === 'signature') signatureUrl = url;
                if (part.fieldname === 'seal') sealUrl = url;
            } else if (part.type === 'field' && part.fieldname === 'signatureTitle') {
                signatureTitle = part.value as string;
            }
        }

        const data = await service.updateBranding(institutionId, {
            logoUrl, darkLogoUrl, signatureUrl, sealUrl, signatureTitle,
        });
        return reply.send({ data });
    },

    // ============================================================================
    // AUTHORITIES
    // ============================================================================

    async getAuthorities(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
        const data = await service.getAuthorities(request.params.id);
        return reply.send({ data });
    },

    async createAuthority(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
        const institutionId = request.params.id;
        // First check if it's a multipart upload for the signature
        if ((request as any).isMultipart()) {
            const parts = (request as any).parts();
            let signatureUrl: string | undefined;
            const bodyData: any = {};

            for await (const part of parts) {
                if (part.type === 'file' && part.fieldname === 'signature') {
                    const image = await normaliseImageUpload(await part.toBuffer(), { allowSvg: true });
                    const objectName = storage.generateObjectName(institutionId, 'signatures', withExtension(part.filename, image.ext));
                    signatureUrl = await storage.uploadFile(objectName, image.buffer, image.mimetype);
                } else if (part.type === 'field') {
                    bodyData[part.fieldname] = part.value;
                }
            }
            const data = await service.createAuthority(institutionId, { ...bodyData, signatureUrl });
            return reply.status(201).send({ data });
        } else {
            // If standard JSON
            const data = await service.createAuthority(institutionId, request.body as never);
            return reply.status(201).send({ data });
        }
    },

    async updateAuthority(request: FastifyRequest<{ Params: { id: string; authorityId: string } }>, reply: FastifyReply) {
        const institutionId = request.params.id;
        const authorityId = request.params.authorityId;

        if ((request as any).isMultipart()) {
            const parts = (request as any).parts();
            let signatureUrl: string | undefined;
            const bodyData: any = {};

            for await (const part of parts) {
                if (part.type === 'file' && part.fieldname === 'signature') {
                    const image = await normaliseImageUpload(await part.toBuffer(), { allowSvg: true });
                    const objectName = storage.generateObjectName(institutionId, 'signatures', withExtension(part.filename, image.ext));
                    signatureUrl = await storage.uploadFile(objectName, image.buffer, image.mimetype);
                } else if (part.type === 'field') {
                    bodyData[part.fieldname] = part.value;
                }
            }
            const data = await service.updateAuthority(institutionId, authorityId, pickFields({ ...bodyData, ...(signatureUrl && { signatureUrl }) }, AUTHORITY_FIELDS) as never);
            return reply.send({ data });
        } else {
            const data = await service.updateAuthority(institutionId, authorityId, pickFields(request.body as Record<string, unknown>, AUTHORITY_FIELDS) as never);
            return reply.send({ data });
        }
    },

    async deleteAuthority(request: FastifyRequest<{ Params: { id: string; authorityId: string } }>, reply: FastifyReply) {
        await service.deleteAuthority(request.params.id, request.params.authorityId);
        return reply.status(204).send();
    }
};
