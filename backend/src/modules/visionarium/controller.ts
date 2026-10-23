import { FastifyRequest, FastifyReply } from 'fastify';
import { Prisma } from '@prisma/client';
import { service } from './service.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { requestTenant } from '../../utils/tenant-scope.js';
import {
    createArticleSchema,
    updateArticleSchema,
    createIssueSchema,
    createTestSeriesSchema,
    submitTestAttemptSchema,
    createSubmissionSchema,
    updateSubmissionSchema,
} from '@vidyaverse/shared-validation';

const STAFF_ROLES = new Set(['main_admin', 'school_admin', 'teacher']);

const isSuperAdmin = (request: FastifyRequest) => request.user?.globalRole === 'super_admin';
const isStaff = (request: FastifyRequest) => isSuperAdmin(request) || STAFF_ROLES.has(request.userRole?.role ?? '');

/**
 * Articles a request may read: published platform articles, plus its own
 * school's articles (drafts only for that school's staff). A super admin sees
 * everything, or platform + one school when acting on it. `request.institutionId`
 * is the RBAC-verified one, never a raw query value.
 */
function articleVisibility(request: FastifyRequest): Prisma.VisionariumArticleWhereInput {
    const school = request.institutionId;
    if (isSuperAdmin(request)) return school ? { OR: [{ institutionId: null }, { institutionId: school }] } : {};
    const published = { status: 'published' as const };
    if (!school) return { institutionId: null, ...published };
    return {
        OR: [
            { institutionId: null, ...published },
            { institutionId: school, ...(isStaff(request) ? {} : published) },
        ],
    };
}

/**
 * The student a request acts for. A student acts only for themself; staff
 * (and super admins) name a student of the given institution.
 */
async function resolveStudent(request: FastifyRequest, institutionId: string, requested: string | undefined, required: boolean) {
    if (request.userRole?.role === 'student') {
        const own = await service.findStudentForUser(request.user!.userId, institutionId);
        if (requested && requested !== own?.id) throw new ForbiddenError('Students can act only for themselves');
        if (!own && required) throw new ForbiddenError('No student record for this account');
        return own?.id;
    }
    if (!requested) {
        if (required) throw new BadRequestError('studentId is required');
        return undefined;
    }
    if (!(await service.studentInInstitution(requested, institutionId))) throw new NotFoundError('Student not found');
    return requested;
}

export const controller = {
    // ─── Articles ────────────────────────────────────────────────────────────────

    async listArticles(request: FastifyRequest, reply: FastifyReply) {
        const query = request.query as Record<string, string>;
        const result = await service.findAllArticles({
            page: Number(query.page) || 1,
            limit: Number(query.limit) || 20,
            visibility: articleVisibility(request),
            category: query.category,
            language: query.language,
            issueId: query.issueId,
            status: query.status,
        });
        return reply.send({ success: true, ...result });
    },

    async getArticle(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const data = await service.findArticleById(id, articleVisibility(request));
        if (!data) throw new NotFoundError('Article not found');
        return reply.send({ success: true, data });
    },

    async createArticle(request: FastifyRequest, reply: FastifyReply) {
        const body = createArticleSchema.parse(request.body);
        // If standard authentication is used, request.user exists
        const userId = request.user?.userId;
        if (!userId) {
            return reply.status(401).send({ success: false, message: 'Unauthorized' });
        }
        // A school writes into its own magazine; only a super admin publishes
        // platform-wide (institutionId null).
        const institutionId = isSuperAdmin(request) ? (body.institutionId ?? null) : requestTenant(request);
        if (body.translationOfId) await service.assertTranslationSource(body.translationOfId, institutionId);
        const data = await service.createArticle({ ...body, institutionId }, userId);
        return reply.status(201).send({ success: true, data });
    },

    async updateArticle(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const body = updateArticleSchema.parse(request.body);
        const data = await service.updateArticle(id, requestTenant(request), body);
        return reply.send({ success: true, data });
    },

    // ─── Issues ──────────────────────────────────────────────────────────────────

    async listIssues(request: FastifyRequest, reply: FastifyReply) {
        const query = request.query as Record<string, string>;
        const result = await service.findAllIssues({
            page: Number(query.page) || 1,
            limit: Number(query.limit) || 20,
            visibility: articleVisibility(request),
        });
        return reply.send({ success: true, ...result });
    },

    async getIssue(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const data = await service.findIssueById(id, articleVisibility(request));
        if (!data) throw new NotFoundError('Issue not found');
        return reply.send({ success: true, data });
    },

    async createIssue(request: FastifyRequest, reply: FastifyReply) {
        const body = createIssueSchema.parse(request.body);
        const data = await service.createIssue(body);
        return reply.status(201).send({ success: true, data });
    },

    // ─── Test Series ─────────────────────────────────────────────────────────────

    async listTestSeries(request: FastifyRequest, reply: FastifyReply) {
        const query = request.query as Record<string, string>;
        const result = await service.findAllTestSeries({
            page: Number(query.page) || 1,
            limit: Number(query.limit) || 20,
            institutionId: requestTenant(request),
            classId: query.classId,
            subjectId: query.subjectId,
        });
        return reply.send({ success: true, ...result });
    },

    async getTestSeries(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const data = await service.findTestSeriesById(id, requestTenant(request));
        if (!data) throw new NotFoundError('Test Series not found');
        return reply.send({ success: true, data });
    },

    async createTestSeries(request: FastifyRequest, reply: FastifyReply) {
        const body = createTestSeriesSchema.parse(request.body);
        const institutionId = requestTenant(request) ?? body.institutionId;
        const data = await service.createTestSeries({ ...body, institutionId });
        return reply.status(201).send({ success: true, data });
    },

    // ─── Test Attempts ───────────────────────────────────────────────────────────

    async submitAttempt(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const body = submitTestAttemptSchema.parse(request.body);
        const series = await service.findTestSeriesById(id, requestTenant(request));
        if (!series) throw new NotFoundError('Test Series not found');
        const query = request.query as Record<string, unknown>;
        const requestBody = request.body as any | undefined;
        const requested = (query.studentId || requestBody?.studentId) as string | undefined;
        const studentId = (await resolveStudent(request, series.institutionId, requested, true))!;
        const data = await service.submitTestAttempt(id, studentId, body);
        return reply.status(201).send({ success: true, data });
    },

    async getMyAttempts(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const series = await service.findTestSeriesById(id, requestTenant(request));
        if (!series) throw new NotFoundError('Test Series not found');
        const query = request.query as Record<string, unknown>;
        const studentId = (await resolveStudent(request, series.institutionId, query.studentId as string | undefined, true))!;
        const data = await service.getMyAttempts(id, studentId);
        return reply.send({ success: true, data });
    },

    // ─── Submissions ─────────────────────────────────────────────────────────────

    async listSubmissions(request: FastifyRequest, reply: FastifyReply) {
        const query = request.query as Record<string, string>;
        const result = await service.findAllSubmissions({
            page: Number(query.page) || 1,
            limit: Number(query.limit) || 20,
            institutionId: requestTenant(request),
            status: query.status,
            // Students see their own submissions; staff see the school's.
            submittedByUserId: isStaff(request) ? query.submittedByUserId : request.user!.userId,
        });
        return reply.send({ success: true, ...result });
    },

    async createSubmission(request: FastifyRequest, reply: FastifyReply) {
        const body = createSubmissionSchema.parse(request.body);
        const userId = request.user?.userId;
        if (!userId) {
            return reply.status(401).send({ success: false, message: 'Unauthorized' });
        }
        const institutionId = requestTenant(request) ?? body.institutionId;
        const studentId = await resolveStudent(request, institutionId, body.studentId, false);
        const data = await service.createSubmission({ ...body, institutionId, studentId }, userId);
        return reply.status(201).send({ success: true, data });
    },

    async updateSubmission(request: FastifyRequest, reply: FastifyReply) {
        const { id } = request.params as { id: string };
        const body = updateSubmissionSchema.parse(request.body);
        const data = await service.updateSubmission(id, requestTenant(request), body);
        return reply.send({ success: true, data });
    },
};
