import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
    academicSessionCreateSchema, academicSessionUpdateSchema, academicSessionReopenSchema,
    academicTermsSchema, academicCalendarDaysSchema, academicCalendarQuerySchema, workingDaysQuerySchema,
} from '@vidyaverse/shared-validation';
import { academicSessionsService as svc, type Actor } from './academic-sessions.service.js';

const ADMINS = ['main_admin', 'school_admin'] as const;

type IdParams = { Params: { id: string } };
type DayParams = { Params: { id: string; dayId: string } };

const actor = (req: FastifyRequest): Actor => ({
    userId: req.user?.userId, ipAddress: req.ip, userAgent: req.headers['user-agent'], requestId: req.id,
});
const inst = (req: FastifyRequest) => req.institutionId as string;

export default async function academicSessionsRoutes(app: FastifyInstance) {
    app.addHook('onRequest', app.authenticate);
    const staff = app.rbac({});
    const admin = app.rbac({ roles: [...ADMINS] });

    app.get('/', { preHandler: [staff] }, async (req) => ({ success: true, data: await svc.list(inst(req)) }));
    // Students' apps show the year they are in.
    app.get('/current', { preHandler: [app.rbac({ students: true })] }, async (req) => ({ success: true, data: await svc.current(inst(req)) }));
    app.get<IdParams>('/:id', { preHandler: [staff] }, async (req) => ({ success: true, data: await svc.get(inst(req), req.params.id) }));

    app.post('/', { preHandler: [admin] }, async (req, reply) => {
        const data = academicSessionCreateSchema.parse(req.body);
        return reply.status(201).send({ success: true, data: await svc.create(inst(req), data, actor(req)) });
    });
    app.patch<IdParams>('/:id', { preHandler: [admin] }, async (req) => ({
        success: true, data: await svc.update(inst(req), req.params.id, academicSessionUpdateSchema.parse(req.body), actor(req)),
    }));
    app.post<IdParams>('/:id/activate', { preHandler: [admin] }, async (req) => ({ success: true, data: await svc.activate(inst(req), req.params.id, actor(req)) }));
    app.post<IdParams>('/:id/current', { preHandler: [admin] }, async (req) => ({ success: true, data: await svc.setCurrent(inst(req), req.params.id, actor(req)) }));
    app.post<IdParams>('/:id/close', { preHandler: [admin] }, async (req) => ({ success: true, data: await svc.close(inst(req), req.params.id, actor(req)) }));
    app.post<IdParams>('/:id/reopen', { preHandler: [admin] }, async (req) => {
        const { reason } = academicSessionReopenSchema.parse(req.body);
        return { success: true, data: await svc.reopen(inst(req), req.params.id, reason, actor(req)) };
    });
    app.post<IdParams>('/:id/archive', { preHandler: [admin] }, async (req) => ({ success: true, data: await svc.archive(inst(req), req.params.id, actor(req)) }));

    app.put<IdParams>('/:id/terms', { preHandler: [admin] }, async (req) => ({
        success: true, data: await svc.replaceTerms(inst(req), req.params.id, academicTermsSchema.parse(req.body), actor(req)),
    }));

    app.get<IdParams>('/:id/calendar', { preHandler: [staff] }, async (req) => ({
        success: true, data: await svc.listCalendar(inst(req), req.params.id, academicCalendarQuerySchema.parse(req.query ?? {})),
    }));
    app.post<IdParams>('/:id/calendar', { preHandler: [admin] }, async (req) => ({
        success: true, data: await svc.upsertCalendarDays(inst(req), req.params.id, academicCalendarDaysSchema.parse(req.body), actor(req)),
    }));
    app.delete<DayParams>('/:id/calendar/:dayId', { preHandler: [admin] }, async (req) => ({
        success: true, data: await svc.deleteCalendarDay(inst(req), req.params.id, req.params.dayId, actor(req)),
    }));
    app.get<IdParams>('/:id/working-days', { preHandler: [staff] }, async (req) => ({
        success: true, data: await svc.workingDays(inst(req), req.params.id, workingDaysQuerySchema.parse(req.query ?? {})),
    }));
}
