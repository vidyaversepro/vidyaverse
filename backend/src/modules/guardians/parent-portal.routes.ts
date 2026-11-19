/**
 * F4 Phase 3: the parent portal API, `/api/v1/me/children`.
 *
 * No `rbac` here on purpose: a parent's children can be in several schools, and
 * access comes from the guardian link, checked on every request by
 * `resolveChild` (see parent-portal.service.ts). Anyone else (staff, students)
 * simply has no children here: an empty list and 404s.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
    listChildren, resolveChild, childProfile, childAttendance, childTimetable, childHomework,
    childResults, childFees, childNotices, childTransport, childHostel, childDocuments,
    type ResolvedChild,
} from './parent-portal.service.js';

type ChildRequest = FastifyRequest<{ Params: { studentId: string } }>;

const attendanceQuery = z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const noticesQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) });

const parentPortalRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.addHook('onRequest', fastify.authenticate);
    // Family data: never cached by the browser or a shared proxy.
    fastify.addHook('onSend', async (_request, reply, payload) => {
        reply.header('Cache-Control', 'private, no-store');
        return payload;
    });

    fastify.get('/', async (request) => ({ success: true, data: await listChildren(request.user!.userId) }));

    /** Registers GET /:studentId<suffix>, behind the guardian-link check. */
    const child = <T>(suffix: string, read: (c: ResolvedChild, request: ChildRequest) => Promise<T> | T) =>
        fastify.get<{ Params: { studentId: string } }>(`/:studentId${suffix}`, async (request) => {
            const c = await resolveChild(request.user!.userId, request.params.studentId);
            return { success: true, data: await read(c, request) };
        });

    child('', (c) => childProfile(c));
    child('/attendance', (c, request) => {
        const q = attendanceQuery.parse(request.query);
        return childAttendance(c, q.from, q.to);
    });
    child('/timetable', (c) => childTimetable(c));
    child('/homework', (c) => childHomework(c));
    child('/results', (c) => childResults(c));
    child('/fees', (c) => childFees(c));
    child('/notices', (c, request) => childNotices(c, noticesQuery.parse(request.query).limit));
    child('/transport', (c) => childTransport(c));
    child('/hostel', (c) => childHostel(c));
    child('/documents', (c) => childDocuments(c));
};

export default parentPortalRoutes;
