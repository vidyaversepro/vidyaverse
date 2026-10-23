import { prisma } from '../../config/database';
import { Prisma, type SaathiLinkStatus } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';

export interface Viewer { userId: string; globalRole?: string | null }



// Inverse relationship mapping
const INVERSE_RELATIONSHIP: Record<string, string> = {
    guardian_of: 'ward_of',
    ward_of: 'guardian_of',
    teacher_of: 'student_of',
    student_of: 'teacher_of',
    sibling: 'sibling',
    batchmate: 'batchmate',
    schoolmate: 'schoolmate',
};

export const service = {
    // â”€â”€â”€ Relationships â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    async createRelationship(data: {
        fromUserId: string;
        toUserId: string;
        relationshipType: string;
        institutionId?: string;
        sinceAcademicYear?: string;
    }) {
        const inverseType = INVERSE_RELATIONSHIP[data.relationshipType];
        if (!inverseType) throw new Error(`Unknown relationship type: ${data.relationshipType}`);

        // Use transaction to create both directions atomically
        return prisma.$transaction(async (tx) => {
            const forward = await tx.socialRelationship.create({
                data: {
                    fromUserId: data.fromUserId,
                    toUserId: data.toUserId,
                    relationshipType: data.relationshipType as import('@prisma/client').SocialRelationshipType,
                    institutionId: data.institutionId,
                    sinceAcademicYear: data.sinceAcademicYear,
                },
            });

            // Auto-insert inverse (skip if symmetric and already same direction)
            await tx.socialRelationship.upsert({
                where: {
                    fromUserId_toUserId_relationshipType: {
                        fromUserId: data.toUserId,
                        toUserId: data.fromUserId,
                        relationshipType: inverseType as import('@prisma/client').SocialRelationshipType,
                    },
                },
                create: {
                    fromUserId: data.toUserId,
                    toUserId: data.fromUserId,
                    relationshipType: inverseType as import('@prisma/client').SocialRelationshipType,
                    institutionId: data.institutionId,
                    sinceAcademicYear: data.sinceAcademicYear,
                },
                update: {}, // no-op if already exists
            });

            return forward;
        });
    },

    async getMyRelationships(userId: string) {
        return prisma.socialRelationship.findMany({
            where: { fromUserId: userId },
            include: {
                toUser: { select: { id: true, name: true, email: true } },
                institution: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
    },

    // â”€â”€â”€ Saathi Links â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    async createSaathiRequest(requesterId: string, data: { targetUserId: string; context: string; message?: string }) {
        // Prevent self-link
        if (requesterId === data.targetUserId) throw new Error('Cannot send Saathi request to yourself');

        return prisma.socialSaathiLink.create({
            data: {
                requesterUserId: requesterId,
                targetUserId: data.targetUserId,
                context: data.context as never,
                message: data.message,
            },
        });
    },

    async listSaathiRequests(userId: string, direction: 'incoming' | 'outgoing' | 'all') {
        const where: Prisma.SocialSaathiLinkWhereInput = {};
        if (direction === 'incoming') where.targetUserId = userId;
        else if (direction === 'outgoing') where.requesterUserId = userId;
        else where.OR = [{ requesterUserId: userId }, { targetUserId: userId }];

        return prisma.socialSaathiLink.findMany({
            where,
            include: {
                requester: { select: { id: true, name: true, email: true } },
                target: { select: { id: true, name: true, email: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
    },

    async updateSaathiRequest(id: string, userId: string, status: string) {
        // Only the two people on a link can see or change it: the target
        // accepts or rejects, the requester cancels, either one blocks.
        const link = await prisma.socialSaathiLink.findFirst({
            where: { id, OR: [{ requesterUserId: userId }, { targetUserId: userId }] },
        });
        if (!link) throw new NotFoundError('Saathi request not found');

        if (['accepted', 'rejected'].includes(status) && link.targetUserId !== userId) {
            throw new ForbiddenError('Only the target user can accept or reject');
        }
        if (status === 'cancelled' && link.requesterUserId !== userId) {
            throw new ForbiddenError('Only the requester can cancel');
        }

        return prisma.socialSaathiLink.update({
            where: { id },
            data: { status: status as SaathiLinkStatus },
        });
    },

    async listAcceptedSaathis(userId: string) {
        const links = await prisma.socialSaathiLink.findMany({
            where: {
                status: 'accepted',
                OR: [{ requesterUserId: userId }, { targetUserId: userId }],
            },
            include: {
                requester: { select: { id: true, name: true, email: true } },
                target: { select: { id: true, name: true, email: true } },
            },
            orderBy: { updatedAt: 'desc' },
        });

        // Normalize: return the "other" user in each link
        return links.map((link) => {
            const otherUser = link.requesterUserId === userId ? link.target : link.requester;
            return {
                linkId: link.id,
                saathi: otherUser,
                context: link.context,
                since: link.createdAt,
            };
        });
    },

    // â”€â”€â”€ Posts & Feeds â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    /** The class (and section) of a student account in an institution, if any. */
    async studentPlacement(userId: string, institutionId: string) {
        const student = await prisma.student.findFirst({
            where: { userId, institutionId },
            select: { sectionId: true, section: { select: { classId: true } } },
        });
        return student ? { classId: student.section.classId, sectionId: student.sectionId } : null;
    },

    /**
     * A post the viewer may see, or 404. Authors and super admins see their
     * posts; public posts are for everyone; institution and class posts are for
     * members of that institution (a student only for their own class); Saathi
     * posts for the author's accepted Saathis.
     */
    async visiblePost(postId: string, viewer: Viewer) {
        const post = await prisma.socialPost.findUnique({
            where: { id: postId },
            select: { id: true, institutionId: true, scope: true, authorUserId: true, classId: true },
        });
        if (!post) throw new NotFoundError('Post not found');
        if (post.authorUserId === viewer.userId || viewer.globalRole === 'super_admin' || post.scope === 'public_vidyaverse') return post;

        if (post.scope === 'my_saathi') {
            const link = await prisma.socialSaathiLink.findFirst({
                where: {
                    status: 'accepted',
                    OR: [
                        { requesterUserId: viewer.userId, targetUserId: post.authorUserId },
                        { requesterUserId: post.authorUserId, targetUserId: viewer.userId },
                    ],
                },
                select: { id: true },
            });
            if (link) return post;
            throw new NotFoundError('Post not found');
        }

        if (post.institutionId) {
            const membership = await prisma.userInstitutionRole.findUnique({
                where: { userId_institutionId: { userId: viewer.userId, institutionId: post.institutionId } },
                select: { role: true },
            });
            if (membership && (post.scope !== 'class_only' || membership.role !== 'student' || !post.classId)) return post;
            if (membership) {
                const placement = await this.studentPlacement(viewer.userId, post.institutionId);
                if (placement?.classId === post.classId) return post;
            }
        }
        throw new NotFoundError('Post not found');
    },

    /** Class and section of a new post must belong to its institution. */
    async assertPostTargets(institutionId: string | null, classId?: string, sectionId?: string) {
        if (!classId && !sectionId) return;
        if (!institutionId) throw new BadRequestError('A class post needs an institution');
        if (classId) {
            const cls = await prisma.class.findFirst({ where: { id: classId, institutionId }, select: { id: true } });
            if (!cls) throw new NotFoundError('Class not found');
        }
        if (sectionId) {
            const section = await prisma.section.findFirst({
                where: { id: sectionId, class: { institutionId }, ...(classId ? { classId } : {}) },
                select: { id: true },
            });
            if (!section) throw new NotFoundError('Section not found');
        }
    },

    async createPost(authorUserId: string, data: any) {
        return prisma.socialPost.create({
            data: {
                authorUserId,
                institutionId: data.institutionId,
                authorStudentId: data.authorStudentId,
                scope: data.scope,
                classId: data.classId,
                sectionId: data.sectionId,
                title: data.title,
                body: data.body,
                mediaUrl: data.mediaUrl,
                linkedArticleId: data.linkedArticleId,
            },
            include: {
                authorUser: { select: { id: true, name: true } },
                _count: { select: { comments: true, reactions: true } },
            },
        });
    },

    async getInstitutionFeed(institutionId: string, opts: { page?: number; limit?: number }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const where: Prisma.SocialPostWhereInput = {
            institutionId,
            scope: { in: ['institution_only', 'public_vidyaverse'] },
        };

        const [data, total] = await Promise.all([
            prisma.socialPost.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    authorUser: { select: { id: true, name: true } },
                    authorStudent: { select: { id: true, name: true } },
                    linkedArticle: { select: { id: true, title: true, slug: true } },
                    _count: { select: { comments: true, reactions: true } },
                },
            }),
            prisma.socialPost.count({ where }),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    async getClassFeed(classId: string, sectionId: string | undefined, institutionId: string | null, opts: { page?: number; limit?: number }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const where: Prisma.SocialPostWhereInput = {
            scope: 'class_only',
            classId,
            ...(institutionId ? { institutionId } : {}),
        };
        if (sectionId) where.sectionId = sectionId;

        const [data, total] = await Promise.all([
            prisma.socialPost.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    authorUser: { select: { id: true, name: true } },
                    authorStudent: { select: { id: true, name: true } },
                    _count: { select: { comments: true, reactions: true } },
                },
            }),
            prisma.socialPost.count({ where }),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    async getMyPosts(userId: string, opts: { page?: number; limit?: number }) {
        const page = Math.max(1, opts.page || 1);
        const limit = Math.min(50, Math.max(1, opts.limit || 20));
        const skip = (page - 1) * limit;

        const where: Prisma.SocialPostWhereInput = { authorUserId: userId };

        const [data, total] = await Promise.all([
            prisma.socialPost.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    _count: { select: { comments: true, reactions: true } },
                },
            }),
            prisma.socialPost.count({ where }),
        ]);

        return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    },

    // â”€â”€â”€ Comments â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    async addComment(postId: string, authorUserId: string, body: string) {
        return prisma.socialComment.create({
            data: { postId, authorUserId, body },
            include: {
                authorUser: { select: { id: true, name: true } },
            },
        });
    },

    async getComments(postId: string) {
        return prisma.socialComment.findMany({
            where: { postId },
            orderBy: { createdAt: 'asc' },
            include: {
                authorUser: { select: { id: true, name: true } },
            },
        });
    },

    // â”€â”€â”€ Reactions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    async addReaction(postId: string, userId: string) {
        return prisma.socialReaction.upsert({
            where: { postId_userId: { postId, userId } },
            create: { postId, userId, reactionType: 'prerna' },
            update: {}, // no-op if already exists
        });
    },

    async removeReaction(postId: string, userId: string) {
        return prisma.socialReaction.deleteMany({
            where: { postId, userId },
        });
    },
};


