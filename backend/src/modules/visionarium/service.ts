import { prisma } from '../../config/database';
import { Prisma } from '@prisma/client';
import { NotFoundError } from '../../utils/errors.js';
import { tenantWhere } from '../../utils/tenant-scope.js';

/*
 * Tenant rules (H3):
 * - Articles with institutionId = null are platform articles, readable by every
 *   school once published; a school's own articles are readable only inside it.
 *   The controller passes the reader's `visibility` filter into every read.
 * - Test series, attempts and submissions always belong to one institution and
 *   are looked up by `{ id, institutionId }`; `institutionId` null means a
 *   super admin acting platform-wide.
 * - Issues are platform-wide by design.
 */
export const service = {
    // ─── Articles ────────────────────────────────────────────────────────────────

    async findAllArticles(opts: {
        page?: number;
        limit?: number;
        visibility: Prisma.VisionariumArticleWhereInput;
        category?: string;
        language?: string;
        issueId?: string;
        status?: string;
    }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const where: Prisma.VisionariumArticleWhereInput = {
            AND: [opts.visibility],
            translationOfId: null, // Return only canonical rows
        };

        if (opts.category) where.category = opts.category as Prisma.VisionariumArticleWhereInput['category'];
        if (opts.language) where.language = opts.language as Prisma.VisionariumArticleWhereInput['language'];
        if (opts.issueId) where.issueId = opts.issueId;
        if (opts.status) where.status = opts.status as Prisma.VisionariumArticleWhereInput['status'];

        const [data, total] = await Promise.all([
            prisma.visionariumArticle.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    authorUser: { select: { id: true, name: true } },
                    authorStudent: { select: { id: true, name: true } },
                    issue: { select: { id: true, titleEnglish: true, issueCode: true } },
                    translations: { where: opts.visibility, select: { id: true, language: true } },
                },
            }),
            prisma.visionariumArticle.count({ where }),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    async findArticleById(id: string, visibility: Prisma.VisionariumArticleWhereInput) {
        return prisma.visionariumArticle.findFirst({
            where: { id, AND: [visibility] },
            include: {
                authorUser: { select: { id: true, name: true } },
                authorStudent: { select: { id: true, name: true } },
                issue: true,
                translations: { where: visibility, select: { id: true, language: true } },
            },
        });
    },

    /** An article another one may be a translation of: same owner (school or platform). */
    async assertTranslationSource(translationOfId: string, institutionId: string | null) {
        const source = await prisma.visionariumArticle.findFirst({
            where: { id: translationOfId, institutionId },
            select: { id: true },
        });
        if (!source) throw new NotFoundError('Source article not found');
    },

    async createArticle(data: any, authorUserId: string) {
        return prisma.visionariumArticle.create({
            data: {
                ...data,
                authorUserId,
                publishedAt: data.status === 'published' ? new Date() : null,
            },
        });
    },

    async updateArticle(id: string, institutionId: string | null, data: any) {
        const existing = await prisma.visionariumArticle.findFirst({
            where: { id, ...tenantWhere(institutionId) },
            select: { id: true, institutionId: true },
        });
        if (!existing) throw new NotFoundError('Article not found');

        // An article never moves between schools (or to/from the platform).
        const { institutionId: _owner, ...updateData } = data;
        if (updateData.translationOfId) await this.assertTranslationSource(updateData.translationOfId, existing.institutionId);
        if (data.status === 'published' && !updateData.publishedAt) {
            updateData.publishedAt = new Date();
        }
        return prisma.visionariumArticle.update({
            where: { id },
            data: updateData,
        });
    },

    // ─── Issues ──────────────────────────────────────────────────────────────────

    async findAllIssues(opts: { page?: number; limit?: number; visibility: Prisma.VisionariumArticleWhereInput }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const [data, total] = await Promise.all([
            prisma.visionariumIssue.findMany({
                skip,
                take: limit,
                orderBy: { publishDate: 'desc' },
                include: { _count: { select: { articles: { where: opts.visibility } } } },
            }),
            prisma.visionariumIssue.count(),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    async findIssueById(id: string, visibility: Prisma.VisionariumArticleWhereInput) {
        return prisma.visionariumIssue.findUnique({
            where: { id },
            include: {
                articles: {
                    where: { status: 'published', AND: [visibility] },
                    orderBy: { createdAt: 'desc' },
                    include: {
                        authorUser: { select: { id: true, name: true } },
                        authorStudent: { select: { id: true, name: true } },
                    },
                },
            },
        });
    },

    async createIssue(data: any) {
        return prisma.visionariumIssue.create({
            data: {
                titleEnglish: data.titleEnglish,
                titleHindi: data.titleHindi,
                volume: data.volume,
                number: data.number,
                issueCode: data.issueCode,
                coverImageUrl: data.coverImageUrl,
                publishDate: new Date(data.publishDate),
            },
        });
    },

    // ─── Test Series ─────────────────────────────────────────────────────────────

    async findAllTestSeries(opts: {
        page?: number;
        limit?: number;
        institutionId: string | null;
        classId?: string;
        subjectId?: string;
    }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const where: Prisma.VisionariumTestSeriesWhereInput = { ...tenantWhere(opts.institutionId) };
        if (opts.classId) where.classId = opts.classId;
        if (opts.subjectId) where.subjectId = opts.subjectId;

        const [data, total] = await Promise.all([
            prisma.visionariumTestSeries.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    class: { select: { id: true, name: true } },
                    subject: { select: { id: true, subjectName: true } },
                    _count: { select: { attempts: true } },
                },
            }),
            prisma.visionariumTestSeries.count({ where }),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    async findTestSeriesById(id: string, institutionId: string | null) {
        return prisma.visionariumTestSeries.findFirst({
            where: { id, ...tenantWhere(institutionId) },
            include: {
                class: { select: { id: true, name: true } },
                subject: { select: { id: true, subjectName: true } },
            },
        });
    },

    async createTestSeries(data: any) {
        if (data.classId) {
            const cls = await prisma.class.findFirst({ where: { id: data.classId, institutionId: data.institutionId }, select: { id: true } });
            if (!cls) throw new NotFoundError('Class not found');
        }
        if (data.subjectId) {
            const subject = await prisma.subject.findFirst({ where: { id: data.subjectId, institutionId: data.institutionId }, select: { id: true } });
            if (!subject) throw new NotFoundError('Subject not found');
        }
        return prisma.visionariumTestSeries.create({ data });
    },

    // ─── Students ────────────────────────────────────────────────────────────────

    async findStudentForUser(userId: string, institutionId: string) {
        return prisma.student.findFirst({ where: { userId, institutionId }, select: { id: true } });
    },

    async studentInInstitution(studentId: string, institutionId: string) {
        return prisma.student.findFirst({ where: { id: studentId, institutionId }, select: { id: true } });
    },

    // ─── Test Attempts ───────────────────────────────────────────────────────────

    async submitTestAttempt(testSeriesId: string, studentId: string, data: any) {
        return prisma.visionariumTestAttempt.create({
            data: {
                testSeriesId,
                studentId,
                scoreObtained: data.scoreObtained,
                responseData: data.responseData,
                completedAt: new Date(),
            },
        });
    },

    async getMyAttempts(testSeriesId: string, studentId: string) {
        return prisma.visionariumTestAttempt.findMany({
            where: { testSeriesId, studentId },
            orderBy: { createdAt: 'desc' },
        });
    },

    // ─── Submissions ─────────────────────────────────────────────────────────────

    async findAllSubmissions(opts: {
        page?: number;
        limit?: number;
        institutionId: string | null;
        status?: string;
        submittedByUserId?: string;
    }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const where: Prisma.VisionariumSubmissionWhereInput = { ...tenantWhere(opts.institutionId) };
        if (opts.status) where.status = opts.status as Prisma.VisionariumSubmissionWhereInput['status'];
        if (opts.submittedByUserId) where.submittedByUserId = opts.submittedByUserId;

        const [data, total] = await Promise.all([
            prisma.visionariumSubmission.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    submittedBy: { select: { id: true, name: true } },
                    student: { select: { id: true, name: true } },
                    linkedArticle: { select: { id: true, title: true, slug: true } },
                },
            }),
            prisma.visionariumSubmission.count({ where }),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    async createSubmission(data: any, userId: string) {
        return prisma.visionariumSubmission.create({
            data: {
                ...data,
                submittedByUserId: userId,
            },
        });
    },

    async updateSubmission(id: string, institutionId: string | null, data: { status: string; linkedArticleId?: string }) {
        const existing = await prisma.visionariumSubmission.findFirst({
            where: { id, ...tenantWhere(institutionId) },
            select: { id: true, institutionId: true },
        });
        if (!existing) throw new NotFoundError('Submission not found');

        // A school links its submissions to its own articles; a super admin
        // acting platform-wide may also link to a platform article.
        if (data.linkedArticleId) {
            const article = await prisma.visionariumArticle.findFirst({
                where: {
                    id: data.linkedArticleId,
                    ...(institutionId === null
                        ? { OR: [{ institutionId: existing.institutionId }, { institutionId: null }] }
                        : { institutionId: existing.institutionId }),
                },
                select: { id: true },
            });
            if (!article) throw new NotFoundError('Article not found');
        }

        return prisma.visionariumSubmission.update({
            where: { id },
            data: {
                status: data.status as Prisma.VisionariumSubmissionUpdateInput['status'],
                linkedArticleId: data.linkedArticleId,
            },
        });
    },
};
