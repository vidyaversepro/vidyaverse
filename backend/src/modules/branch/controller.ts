import { FastifyRequest, FastifyReply } from 'fastify';
import type { Prisma } from '@prisma/client';
import { service } from './service.js';
import { NotFoundError } from '../../utils/errors.js';
import { pickFields, requestTenant } from '../../utils/tenant-scope.js';

/** What an admin may change on a branch — never its id or institution. */
const EDITABLE = ['name', 'code', 'address', 'contactEmail', 'contactPhone', 'isActive'] as const;

export const controller = {
    async findAll(request: FastifyRequest, reply: FastifyReply) {
        const query = request.query as Record<string, string>;
        const result = await service.findAll({
            page: Number(query.page),
            limit: Number(query.limit),
            search: query.search,
            // RBAC already verified query.institutionId; with no scope at all a
            // non-super-admin is refused rather than shown every school's branches.
            institutionId: requestTenant(request) ?? undefined,
        });
        return reply.send({ success: true, ...result });
    },

    async findById(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const branch = await service.findById(id, requestTenant(request));
        if (!branch) throw new NotFoundError('Branch not found');
        return reply.send({ success: true, data: branch });
    },

    async create(request: FastifyRequest, reply: FastifyReply) {
        const body = request.body as {
            institutionId: string;
            name: string;
            code: string;
            address?: string;
            contactEmail?: string;
            contactPhone?: string;
        };
        // Created in the request's own institution, whatever the body says.
        const institutionId = requestTenant(request) ?? body.institutionId;
        const branch = await service.create({ ...body, institutionId });
        return reply.status(201).send({ success: true, data: branch });
    },

    async update(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const body = request.body as Record<string, unknown>;
        const branch = await service.update(id, requestTenant(request), pickFields(body, EDITABLE) as Prisma.BranchUpdateInput);
        return reply.send({ success: true, data: branch });
    },

    async delete(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        await service.delete(id, requestTenant(request));
        return reply.send({ success: true, message: 'Branch deleted' });
    },
};
