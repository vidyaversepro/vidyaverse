import { prisma } from '../../config/database';
import { Prisma } from '@prisma/client';
import { NotFoundError } from '../../utils/errors.js';
import { tenantWhere } from '../../utils/tenant-scope.js';



export const service = {
    async findAll(params?: {
        page?: number;
        limit?: number;
        search?: string;
        institutionId?: string;
    }) {
        const page = Number(params?.page) || 1;
        const limit = Number(params?.limit) || 10;
        const skip = (page - 1) * limit;

        const where: Prisma.BranchWhereInput = {
            ...(params?.institutionId && { institutionId: params.institutionId }),
            ...(params?.search && {
                OR: [
                    { name: { contains: params.search } },
                    { code: { contains: params.search } },
                ],
            }),
        };

        const [data, total] = await Promise.all([
            prisma.branch.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    _count: {
                        select: { classes: true, students: true },
                    },
                },
            }),
            prisma.branch.count({ where }),
        ]);

        return {
            data,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        };
    },

    // Every lookup is { id, institutionId }: a branch id from another school is
    // "not found", never another school's branch (H3).
    async findById(id: string, institutionId: string | null) {
        return prisma.branch.findFirst({
            where: { id, ...tenantWhere(institutionId) },
            include: {
                institution: { select: { id: true, name: true, code: true } },
                _count: { select: { classes: true, students: true } },
            },
        });
    },

    async create(data: {
        institutionId: string;
        name: string;
        code: string;
        address?: string;
        contactEmail?: string;
        contactPhone?: string;
    }) {
        return prisma.branch.create({ data });
    },

    async update(id: string, institutionId: string | null, data: Prisma.BranchUpdateInput) {
        const existing = await prisma.branch.findFirst({ where: { id, ...tenantWhere(institutionId) }, select: { id: true } });
        if (!existing) throw new NotFoundError('Branch not found');
        return prisma.branch.update({ where: { id }, data });
    },

    async delete(id: string, institutionId: string | null) {
        const existing = await prisma.branch.findFirst({ where: { id, ...tenantWhere(institutionId) }, select: { id: true } });
        if (!existing) throw new NotFoundError('Branch not found');
        return prisma.branch.delete({ where: { id } });
    },
};


