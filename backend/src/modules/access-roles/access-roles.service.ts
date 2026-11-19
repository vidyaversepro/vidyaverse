/**
 * F3: a school's custom staff roles and who holds them.
 *
 * Guards, so a role can never be a way to gain access:
 * - only someone holding `roles.manage` changes roles (built in: the main admin);
 * - a role may only contain permissions the person editing or assigning it holds;
 * - nobody changes their own roles, and the main admin and students never get one;
 * - a role still held by someone cannot be archived.
 *
 * Holding a custom role sets the membership's built-in role to the role's base
 * role (school_admin or teacher), so code that reads the membership agrees with
 * the permission check. Taking the last custom role away leaves a plain teacher,
 * never the base role, which could be wider.
 */
import type { InstitutionRole } from '@prisma/client';
import type { AccessRoleCreate, AccessRoleUpdate } from '@vidyaverse/shared-validation';
import { prisma } from '../../config/database.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit.js';
import { MODULES, TEMPLATES, builtInPermissions, isPermission } from './catalog.js';
import { clearAccessCache } from './access.js';

export interface Actor {
    userId: string;
    /** What the actor holds in this school (see actorPermissions). */
    permissions: Set<string>;
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

const roleSelect = {
    id: true, key: true, name: true, description: true, template: true, baseRole: true, archivedAt: true,
    createdAt: true, updatedAt: true,
    permissions: { select: { permission: true }, orderBy: { permission: 'asc' as const } },
    _count: { select: { assignments: true } },
};

type RoleRow = Awaited<ReturnType<typeof findRole>>;
const findRole = (institutionId: string, id: string) =>
    prisma.accessRole.findFirst({ where: { id, institutionId }, select: roleSelect });

const present = (r: NonNullable<RoleRow>) => ({
    id: r.id, key: r.key, name: r.name, description: r.description, template: r.template, baseRole: r.baseRole,
    archivedAt: r.archivedAt, createdAt: r.createdAt, updatedAt: r.updatedAt,
    permissions: r.permissions.map((p) => p.permission), members: r._count.assignments,
});

function audit(action: string, institutionId: string, entityId: string, actor: Actor, changes: Record<string, unknown>) {
    logAudit({
        action, institutionId, entityType: 'access_role', entityId, changes,
        userId: actor.userId, ipAddress: actor.ipAddress, userAgent: actor.userAgent, requestId: actor.requestId,
    });
}

/** Unknown keys are refused; so is any permission the actor does not hold. */
function checkPermissions(perms: string[], actor: Actor): string[] {
    const unique = [...new Set(perms)];
    const unknown = unique.filter((p) => !isPermission(p));
    if (unknown.length) throw new BadRequestError(`Unknown permission: ${unknown.join(', ')}`, 'UNKNOWN_PERMISSION');
    const beyond = unique.filter((p) => !actor.permissions.has(p));
    if (beyond.length) {
        throw new ForbiddenError(`You cannot give permissions you do not hold: ${beyond.join(', ')}`, 'PERMISSION_ESCALATION');
    }
    return unique.sort();
}

function slug(name: string) {
    return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'role';
}

async function freeKey(institutionId: string, base: string) {
    const taken = new Set((await prisma.accessRole.findMany({
        where: { institutionId, key: { startsWith: base } }, select: { key: true },
    })).map((r) => r.key));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** The membership's built-in role for a set of custom roles. */
const baseFor = (roles: Array<{ baseRole: InstitutionRole }>): InstitutionRole =>
    roles.some((r) => r.baseRole === 'school_admin') ? 'school_admin' : 'teacher';

/** Members' built-in role follows their custom roles; called after a role's base role changes. */
async function resyncMembers(roleId: string) {
    const memberships = await prisma.userInstitutionRole.findMany({
        where: { accessRoleAssignments: { some: { roleId } } },
        select: { id: true, userId: true, accessRoleAssignments: { select: { role: { select: { baseRole: true } } } } },
    });
    for (const m of memberships) {
        await prisma.userInstitutionRole.update({ where: { id: m.id }, data: { role: baseFor(m.accessRoleAssignments.map((a) => a.role)) } });
        clearAccessCache(m.userId);
    }
}

export const accessRolesService = {
    catalog() {
        return {
            modules: Object.entries(MODULES).map(([key, def]) => ({
                key, label: def.label,
                actions: Object.entries(def.actions).map(([action, description]) => ({ permission: `${key}.${action}`, action, description })),
            })),
            templates: TEMPLATES,
            builtIn: (['main_admin', 'school_admin', 'teacher'] as const).map((role) => ({ role, permissions: builtInPermissions(role) })),
        };
    },

    async list(institutionId: string, includeArchived = false) {
        const rows = await prisma.accessRole.findMany({
            where: { institutionId, ...(includeArchived ? {} : { archivedAt: null }) },
            select: roleSelect, orderBy: { name: 'asc' },
        });
        return rows.map(present);
    },

    async get(institutionId: string, id: string) {
        const row = await findRole(institutionId, id);
        if (!row) throw new NotFoundError('Role not found');
        return present(row);
    },

    async create(institutionId: string, input: AccessRoleCreate, actor: Actor) {
        const template = input.template ? TEMPLATES.find((t) => t.key === input.template) : undefined;
        if (input.template && !template) throw new BadRequestError(`Unknown template: ${input.template}`, 'UNKNOWN_TEMPLATE');
        const baseRole = input.baseRole ?? template?.baseRole;
        if (!baseRole) throw new BadRequestError('Choose school_admin or teacher as the base role', 'BASE_ROLE_REQUIRED');
        const permissions = checkPermissions(input.permissions ?? template?.permissions ?? [], actor);
        if (permissions.length === 0) throw new BadRequestError('A role needs at least one permission', 'NO_PERMISSIONS');

        const key = await freeKey(institutionId, slug(input.template && input.name === template?.name ? input.template : input.name));
        const row = await prisma.accessRole.create({
            data: {
                institutionId, key, name: input.name, description: input.description ?? template?.description ?? null,
                template: template?.key ?? null, baseRole, createdById: actor.userId,
                permissions: { create: permissions.map((permission) => ({ permission })) },
            },
            select: roleSelect,
        });
        audit('access_role.create', institutionId, row.id, actor, { key, name: row.name, baseRole, permissions });
        return present(row);
    },

    async update(institutionId: string, id: string, input: AccessRoleUpdate, actor: Actor) {
        const before = await findRole(institutionId, id);
        if (!before) throw new NotFoundError('Role not found');
        if (before.archivedAt) throw new ConflictError('This role is archived', 'ROLE_ARCHIVED');
        await assertNotOwnRole(id, actor);
        const permissions = input.permissions ? checkPermissions(input.permissions, actor) : undefined;
        if (permissions && permissions.length === 0) throw new BadRequestError('A role needs at least one permission', 'NO_PERMISSIONS');

        await prisma.$transaction(async (tx) => {
            await tx.accessRole.update({
                where: { id },
                data: {
                    ...(input.name !== undefined ? { name: input.name } : {}),
                    ...(input.description !== undefined ? { description: input.description } : {}),
                    ...(input.baseRole ? { baseRole: input.baseRole } : {}),
                },
            });
            if (permissions) {
                await tx.accessRolePermission.deleteMany({ where: { roleId: id } });
                await tx.accessRolePermission.createMany({ data: permissions.map((permission) => ({ roleId: id, permission })) });
            }
        });
        if (input.baseRole && input.baseRole !== before.baseRole) await resyncMembers(id);
        clearAccessCache();

        const after = (await findRole(institutionId, id))!;
        const old = before.permissions.map((p) => p.permission);
        audit('access_role.update', institutionId, id, actor, {
            name: after.name,
            ...(input.baseRole && input.baseRole !== before.baseRole ? { baseRole: { from: before.baseRole, to: input.baseRole } } : {}),
            ...(permissions ? { added: permissions.filter((p) => !old.includes(p)), removed: old.filter((p) => !permissions.includes(p)) } : {}),
        });
        return present(after);
    },

    async archive(institutionId: string, id: string, actor: Actor) {
        const row = await findRole(institutionId, id);
        if (!row) throw new NotFoundError('Role not found');
        if (row._count.assignments > 0) {
            throw new ConflictError(`${row._count.assignments} staff still hold this role; give them another role first`, 'ROLE_IN_USE');
        }
        if (!row.archivedAt) {
            await prisma.accessRole.update({ where: { id }, data: { archivedAt: new Date() } });
            audit('access_role.archive', institutionId, id, actor, { name: row.name });
        }
        return present((await findRole(institutionId, id))!);
    },

    /** Staff of the school (not students or parents) with their built-in role and custom roles. */
    async members(institutionId: string) {
        const rows = await prisma.userInstitutionRole.findMany({
            where: { institutionId, role: { notIn: ['student', 'parent'] } },
            select: {
                id: true, role: true, userId: true,
                user: { select: { name: true, email: true } },
                accessRoleAssignments: { select: { role: { select: { id: true, key: true, name: true } } } },
            },
            orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }],
        });
        return rows.map((m) => ({
            membershipId: m.id, userId: m.userId, name: m.user.name, email: m.user.email, role: m.role,
            customRoles: m.accessRoleAssignments.map((a) => a.role),
        }));
    },

    async setMemberRoles(institutionId: string, membershipId: string, roleIds: string[], actor: Actor) {
        const member = await prisma.userInstitutionRole.findFirst({
            where: { id: membershipId, institutionId },
            select: {
                id: true, userId: true, role: true,
                accessRoleAssignments: { select: { role: { select: { id: true, name: true, permissions: { select: { permission: true } } } } } },
            },
        });
        if (!member) throw new NotFoundError('Staff member not found');
        if (member.userId === actor.userId) throw new ForbiddenError('You cannot change your own roles', 'OWN_ROLES');
        if (member.role === 'student' || member.role === 'parent') {
            throw new BadRequestError('Students and parents cannot hold staff roles', 'NOT_STAFF');
        }
        if (member.role === 'main_admin') throw new BadRequestError('The main admin already has full access', 'MAIN_ADMIN');

        const ids = [...new Set(roleIds)];
        const roles = await prisma.accessRole.findMany({
            where: { id: { in: ids }, institutionId },
            select: { id: true, name: true, baseRole: true, archivedAt: true, permissions: { select: { permission: true } } },
        });
        if (roles.length !== ids.length) throw new NotFoundError('Role not found');
        if (roles.some((r) => r.archivedAt)) throw new ConflictError('An archived role cannot be given', 'ROLE_ARCHIVED');

        // Whoever assigns must hold everything the member would hold, and
        // everything the member holds now (no taking over a wider account).
        const current = member.accessRoleAssignments.length
            ? member.accessRoleAssignments.flatMap((a) => a.role.permissions.map((p) => p.permission))
            : builtInPermissions(member.role);
        checkPermissions([...roles.flatMap((r) => r.permissions.map((p) => p.permission)), ...current], actor);

        const wasCustom = member.accessRoleAssignments.length > 0;
        if (!wasCustom && ids.length === 0) return (await this.members(institutionId)).find((m) => m.membershipId === membershipId)!;
        const role: InstitutionRole = ids.length ? baseFor(roles) : 'teacher';
        await prisma.$transaction([
            prisma.accessRoleAssignment.deleteMany({ where: { membershipId } }),
            prisma.accessRoleAssignment.createMany({ data: ids.map((roleId) => ({ membershipId, roleId, assignedById: actor.userId })) }),
            prisma.userInstitutionRole.update({ where: { id: membershipId }, data: { role } }),
        ]);
        clearAccessCache(member.userId);
        audit('access_role.assign', institutionId, membershipId, actor, {
            userId: member.userId,
            from: wasCustom ? member.accessRoleAssignments.map((a) => a.role.name) : member.role,
            to: ids.length ? roles.map((r) => r.name) : role,
        });
        return (await this.members(institutionId)).find((m) => m.membershipId === membershipId)!;
    },
};

/** Editing a role you hold would let you change your own access. */
async function assertNotOwnRole(roleId: string, actor: Actor) {
    const own = await prisma.accessRoleAssignment.count({ where: { roleId, membership: { userId: actor.userId } } });
    if (own > 0) throw new ForbiddenError('You cannot change a role you hold', 'OWN_ROLES');
}

