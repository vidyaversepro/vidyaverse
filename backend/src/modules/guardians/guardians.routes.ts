/**
 * F4: a student's guardians, for staff. Staff read; admins change. Custom staff
 * roles reach these through `students.view` / `students.manage` (F3 map).
 */
import type { FastifyPluginAsync } from 'fastify';
import { guardianAddSchema, guardianLinkUpdateSchema, guardianUpdateSchema } from '@vidyaverse/shared-validation';
import { guardiansService } from './guardians.service.js';

const STAFF = ['main_admin', 'school_admin', 'teacher'] as const;
const ADMINS = ['main_admin', 'school_admin'] as const;

const guardiansRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.addHook('onRequest', fastify.authenticate);
    const view = [fastify.rbac({ roles: [...STAFF] })];
    const manage = [fastify.rbac({ roles: [...ADMINS] })];

    fastify.get<{ Params: { studentId: string } }>('/student/:studentId', {
        preHandler: view,
        handler: async (request) => ({
            success: true,
            data: await guardiansService.listForStudent(request.institutionId!, request.params.studentId),
        }),
    });

    fastify.post<{ Params: { studentId: string } }>('/student/:studentId', {
        preHandler: manage,
        handler: async (request, reply) => {
            const input = guardianAddSchema.parse(request.body);
            const data = await guardiansService.add(request.institutionId!, request.params.studentId, input, request.user?.userId);
            return reply.status(201).send({ success: true, data });
        },
    });

    fastify.patch<{ Params: { guardianId: string } }>('/:guardianId', {
        preHandler: manage,
        handler: async (request) => ({
            success: true,
            data: await guardiansService.updateGuardian(request.institutionId!, request.params.guardianId, guardianUpdateSchema.parse(request.body), request.user?.userId),
        }),
    });

    fastify.patch<{ Params: { linkId: string } }>('/links/:linkId', {
        preHandler: manage,
        handler: async (request) => ({
            success: true,
            data: await guardiansService.updateLink(request.institutionId!, request.params.linkId, guardianLinkUpdateSchema.parse(request.body), request.user?.userId),
        }),
    });

    fastify.delete<{ Params: { linkId: string } }>('/links/:linkId', {
        preHandler: manage,
        handler: async (request) => ({
            success: true,
            data: await guardiansService.removeLink(request.institutionId!, request.params.linkId, request.user?.userId),
        }),
    });
};

export default guardiansRoutes;
