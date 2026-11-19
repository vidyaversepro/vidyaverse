import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
    accessRoleCreateSchema, accessRoleUpdateSchema, accessRoleMemberRolesSchema,
} from '@vidyaverse/shared-validation';
import { accessRolesService as svc, type Actor } from './access-roles.service.js';
import { ALL_PERMISSIONS, builtInPermissions } from './catalog.js';

type IdParams = { Params: { id: string } };
type MemberParams = { Params: { membershipId: string } };

/** What the caller holds in this school: their custom roles, or their built-in role's permissions. */
export function actorPermissions(req: FastifyRequest): Set<string> {
    if (req.user?.globalRole === 'super_admin') return new Set(ALL_PERMISSIONS);
    if (req.access && req.access.institutionId === req.institutionId) return new Set(req.access.permissions);
    return new Set(builtInPermissions(req.userRole?.role ?? ''));
}

const actor = (req: FastifyRequest): Actor => ({
    userId: req.user!.userId, permissions: actorPermissions(req),
    ipAddress: req.ip, userAgent: req.headers['user-agent'], requestId: req.id,
});
const inst = (req: FastifyRequest) => req.institutionId as string;

export default async function accessRolesRoutes(app: FastifyInstance) {
    app.addHook('onRequest', app.authenticate);
    // rbac first (sets the school), then the permission.
    const view = [app.rbac({}), app.requirePermission('roles.view')];
    const manage = [app.rbac({}), app.requirePermission('roles.manage')];

    app.get('/catalog', { preHandler: view }, async () => ({ success: true, data: svc.catalog() }));
    app.get<{ Querystring: { archived?: string } }>('/', { preHandler: view }, async (req) => ({
        success: true, data: await svc.list(inst(req), req.query.archived === 'true'),
    }));
    app.get('/members', { preHandler: view }, async (req) => ({ success: true, data: await svc.members(inst(req)) }));
    app.get<IdParams>('/:id', { preHandler: view }, async (req) => ({ success: true, data: await svc.get(inst(req), req.params.id) }));

    app.post('/', { preHandler: manage }, async (req, reply) => {
        const data = accessRoleCreateSchema.parse(req.body);
        return reply.status(201).send({ success: true, data: await svc.create(inst(req), data, actor(req)) });
    });
    app.patch<IdParams>('/:id', { preHandler: manage }, async (req) => ({
        success: true, data: await svc.update(inst(req), req.params.id, accessRoleUpdateSchema.parse(req.body), actor(req)),
    }));
    app.post<IdParams>('/:id/archive', { preHandler: manage }, async (req) => ({
        success: true, data: await svc.archive(inst(req), req.params.id, actor(req)),
    }));
    app.put<MemberParams>('/members/:membershipId', { preHandler: manage }, async (req) => ({
        success: true,
        data: await svc.setMemberRoles(inst(req), req.params.membershipId, accessRoleMemberRolesSchema.parse(req.body).roleIds, actor(req)),
    }));
}
