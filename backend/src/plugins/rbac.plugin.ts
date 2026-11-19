import { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { prisma } from '../config/database.js';
import { BadRequestError, ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { loadCustomAccess, routePermission, type MemberAccess } from '../modules/access-roles/access.js';
import { OPEN, PLATFORM, builtInPermissions } from '../modules/access-roles/catalog.js';
import { entitlementsService } from '../modules/entitlements/entitlements.service.js';

type GlobalRole = 'super_admin' | 'support';
type InstitutionRole = 'main_admin' | 'school_admin' | 'teacher' | 'student' | 'parent';
type Role = GlobalRole | InstitutionRole;

interface RBACOptions {
    roles?: Role[];
    requireInstitution?: boolean;
    checkAssignment?: boolean; // For teachers: check if assigned to the resource
    /**
     * Student accounts may use this route. Off by default: a student reaches an
     * institution-scoped route only when the route says so here or names
     * 'student' in `roles`. (Before, any route without a role list was open to
     * students, so a student account could read every invoice, enquiry,
     * marksheet and certificate in the school.)
     */
    students?: boolean;
    /**
     * F4: parent accounts may use this route. Off by default, like `students`:
     * a parent reaches only routes built for them (the parent portal), and
     * only in a school with the Mobile App module on.
     */
    parents?: boolean;
}

/**
 * Every place a request can name an institution, in RBAC's precedence order.
 * Arrays (a repeated header or query key) are flattened so a duplicate cannot
 * hide a second value.
 */
function institutionCandidates(request: FastifyRequest): string[] {
    const query = request.query as Record<string, unknown>;
    const body = request.body as Record<string, unknown> | undefined;
    const params = request.params as Record<string, unknown> | undefined;
    const headers = request.headers;
    const raw = [
        params?.institutionId,
        query?.institutionId,
        body?.institutionId,
        headers['x-institution-id'],
        headers['institutionid'], // legacy spelling, still accepted
    ];
    return raw
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/** The institution a request is about: the one it names, else the user's only membership. */
async function resolveInstitution(request: FastifyRequest, userId: string): Promise<string | undefined> {
    const candidates = institutionCandidates(request);
    if (new Set(candidates).size > 1) {
        throw new BadRequestError('The request names more than one institution', 'INSTITUTION_CONTEXT_CONFLICT');
    }
    if (candidates[0]) return candidates[0];
    const memberships = await prisma.userInstitutionRole.findMany({ where: { userId }, select: { institutionId: true }, take: 2 });
    return memberships.length === 1 ? memberships[0].institutionId : undefined;
}

const rbacPlugin: FastifyPluginAsync = async (fastify) => {
    fastify.decorateRequest('access', null);

    // F3: members holding a custom staff role (librarian, accountant, ...) may use
    // a route only when one of their roles has the permission the route maps to
    // (modules/access-roles/catalog.ts). Unmapped routes are refused to them.
    // Members without a custom role skip this entirely; the route role lists
    // below decide for them, as before. Runs before body validation, so a refused
    // member learns nothing about what the route expects.
    fastify.addHook('preValidation', async (request) => {
        const user = request.user;
        if (!user || user.globalRole === 'super_admin' || user.globalRole === 'support') return;
        const url = request.routeOptions?.url;
        if (!url) return; // not-found handler
        const custom = await loadCustomAccess(user.userId);
        if (custom.size === 0) return;

        const needed = routePermission(request.method, url);
        if (needed === PLATFORM) return; // the route checks the global role itself
        const institutionId = await resolveInstitution(request, user.userId);
        const access = institutionId ? custom.get(institutionId) : undefined;
        if (!access) {
            // A built-in membership in this school (or none: RBAC refuses that), or a
            // request that names no school while the user has several.
            if (!institutionId && needed !== OPEN) throw new ForbiddenError('Institution context required');
            return;
        }
        if (needed === OPEN) {
            request.access = { ...access, granted: null };
            return;
        }
        if (needed === null) {
            request.log?.warn({ method: request.method, url }, 'Denied: route has no permission mapping');
            throw new ForbiddenError('This page is not available to custom staff roles', 'PERMISSION_UNMAPPED');
        }
        if (!access.permissions.has(needed)) {
            throw new ForbiddenError(`Your staff role does not include ${needed}`, 'PERMISSION_DENIED');
        }
        request.access = { ...access, granted: needed };
    });

    // RBAC middleware factory
    fastify.decorate(
        'rbac',
        (options: RBACOptions) => async (request: FastifyRequest, _reply: FastifyReply) => {
            if (!request.user) {
                throw new UnauthorizedError('Authentication required');
            }

            const { roles, requireInstitution = true, checkAssignment: _checkAssignment = false, students = false, parents = false } = options;

            // Super admin bypasses all checks
            if (request.user.globalRole === 'super_admin') {
                // Set institution from query/body if provided
                const query = request.query as Record<string, unknown>;
                const body = request.body as Record<string, unknown> | undefined;
                const params = request.params as Record<string, unknown> | undefined;
                const headers = request.headers;

                const institutionId = (query.institutionId || body?.institutionId || params?.institutionId || headers['x-institution-id'] || headers['institutionid']) as string | undefined;
                request.institutionId = institutionId || null;
                return;
            }

            // Support staff carry no institution membership, so RBAC cannot scope
            // them to a tenant. They get only routes that name 'support' in their
            // roles; everything else is closed. (It used to be the reverse: any
            // route without a role list let support through, unscoped, to every
            // institution's data.)
            if (request.user.globalRole === 'support') {
                if (!roles || !roles.includes('support')) {
                    throw new ForbiddenError('Access denied for this role');
                }
                return;
            }

            // A request may name its institution in the path, query, body or a
            // header. RBAC checks one of them; a service might read another. If
            // they disagree, a member of A could pass the check with A and have a
            // service act on B — so disagreement is refused, not resolved.
            const candidates = institutionCandidates(request);
            if (new Set(candidates).size > 1) {
                throw new BadRequestError(
                    'The request names more than one institution',
                    'INSTITUTION_CONTEXT_CONFLICT',
                );
            }
            let institutionId: string | undefined = candidates[0];

            // Fallback: if no institution was supplied explicitly but the user
            // belongs to exactly one institution, use it. This keeps single-tenant
            // users working without every request having to thread institutionId,
            // while still requiring an explicit choice when membership is ambiguous.
            if (!institutionId) {
                const memberships = await prisma.userInstitutionRole.findMany({
                    where: { userId: request.user.userId },
                    select: { institutionId: true },
                    take: 2,
                });
                if (memberships.length === 1) {
                    institutionId = memberships[0].institutionId;
                }
            }

            if (requireInstitution && !institutionId) {
                throw new ForbiddenError('Institution context required');
            }

            if (institutionId) {
                const userRole = await prisma.userInstitutionRole.findUnique({
                    where: {
                        userId_institutionId: {
                            userId: request.user.userId,
                            institutionId,
                        },
                    },
                    select: {
                        role: true,
                        assignedClasses: true,
                        assignedSections: true,
                        studentAccessEnabled: true,
                        studentAccessExpires: true,
                    },
                });

                if (!userRole) {
                    // Identifiers stay in the server log, not the response.
                    request.log?.warn({ userId: request.user.userId, institutionId }, 'Denied: not a member of the requested institution');
                    throw new ForbiddenError('No access to this institution');
                }

                // Check student access expiry
                if (userRole.role === 'student') {
                    if (!userRole.studentAccessEnabled) {
                        throw new ForbiddenError('Student access not enabled');
                    }
                    if (userRole.studentAccessExpires && userRole.studentAccessExpires < new Date()) {
                        throw new ForbiddenError('Student access has expired');
                    }
                }

                // Students only where the route allows them (see RBACOptions.students).
                if (userRole.role === 'student' && !students && !(roles ?? []).includes('student')) {
                    throw new ForbiddenError('Not available to student accounts', 'STUDENT_NOT_ALLOWED');
                }

                // Parents only where the route allows them, and only while the
                // school has the parent portal (the Mobile App module) on.
                if (userRole.role === 'parent') {
                    if (!parents && !(roles ?? []).includes('parent')) {
                        throw new ForbiddenError('Not available to parent accounts', 'PARENT_NOT_ALLOWED');
                    }
                    if (!(await entitlementsService.isModuleEnabled(institutionId, 'mobile_app'))) {
                        throw new ForbiddenError('The parent portal is not switched on for this school', 'PARENT_PORTAL_OFF');
                    }
                }

                // Check role permission. A custom staff role that passed its permission
                // check above stands in for the role list, except on routes only the
                // main admin may use (custom roles are never the main admin).
                const viaPermission = request.access?.institutionId === institutionId && !!request.access.granted
                    && !(roles ?? []).every((r) => r === 'main_admin');
                if (roles && roles.length > 0 && !viaPermission) {
                    if (!roles.includes(userRole.role as Role)) {
                        throw new ForbiddenError(`Required role: ${roles.join(' or ')}`);
                    }
                }

                request.institutionId = institutionId;
                request.userRole = {
                    role: userRole.role,
                    assignedClasses: userRole.assignedClasses as string[] | null,
                    assignedSections: userRole.assignedSections as string[] | null,
                };
            }
        }
    );

    // Convenience shorthand: requireInstitution
    fastify.decorate(
        'requireInstitution',
        async (request: FastifyRequest, reply: FastifyReply) => {
            const rbacHandler = (fastify as any).rbac({ requireInstitution: true });
            await rbacHandler(request, reply);
        }
    );

    // Convenience shorthand: requireRole(['main_admin', 'teacher', ...])
    fastify.decorate(
        'requireRole',
        (roles: string[]) => async (request: FastifyRequest, reply: FastifyReply) => {
            const rbacHandler = (fastify as any).rbac({ roles: roles as Role[], requireInstitution: true });
            await rbacHandler(request, reply);
        }
    );

    // Convenience shorthand: requireGlobalRole(['super_admin', ...])
    fastify.decorate(
        'requireGlobalRole',
        (roles: string[]) => async (request: FastifyRequest, _reply: FastifyReply) => {
            if (!request.user) {
                throw new UnauthorizedError('Authentication required');
            }
            if (!roles.includes(request.user.globalRole as GlobalRole)) {
                throw new ForbiddenError(`Required global role: ${roles.join(' or ')}`);
            }
        }
    );

    // requirePermission('fees.waive'): for routes that check a permission rather than
    // a role list. Built-in roles hold the permissions builtInPermissions() gives them.
    fastify.decorate(
        'requirePermission',
        (permission: string) => async (request: FastifyRequest, reply: FastifyReply) => {
            if (request.user?.globalRole === 'super_admin') return;
            if (!request.userRole) await (fastify as any).rbac({})(request, reply);
            if (request.user?.globalRole === 'super_admin') return;
            const custom = request.access?.institutionId === request.institutionId ? request.access : null;
            const held = custom ? custom.permissions : new Set(builtInPermissions(request.userRole?.role ?? ''));
            if (!held.has(permission)) {
                throw new ForbiddenError(`Your role does not include ${permission}`, 'PERMISSION_DENIED');
            }
        }
    );

    // Helper to check if teacher has access to a section
    fastify.decorate('checkSectionAccess', async (request: FastifyRequest, sectionId: string) => {
        if (!request.userRole) {
            throw new ForbiddenError('No role context');
        }

        // Admins have full access
        if (['main_admin', 'school_admin'].includes(request.userRole.role)) {
            return true;
        }

        // Teachers need explicit assignment
        if (request.userRole.role === 'teacher') {
            const assignedSections = request.userRole.assignedSections || [];
            if (!assignedSections.includes(sectionId)) {
                throw new ForbiddenError('Not assigned to this section');
            }
        }

        return true;
    });

    // Helper to check if teacher has access to a class
    fastify.decorate('checkClassAccess', async (request: FastifyRequest, classId: string) => {
        if (!request.userRole) {
            throw new ForbiddenError('No role context');
        }

        // Admins have full access
        if (['main_admin', 'school_admin'].includes(request.userRole.role)) {
            return true;
        }

        // Teachers need explicit assignment
        if (request.userRole.role === 'teacher') {
            const assignedClasses = request.userRole.assignedClasses || [];
            if (!assignedClasses.includes(classId)) {
                throw new ForbiddenError('Not assigned to this class');
            }
        }

        return true;
    });
};

declare module 'fastify' {
    interface FastifyRequest {
        /** Set for members holding a custom staff role (F3). `granted` is the permission this route used. */
        access: (MemberAccess & { granted: string | null }) | null;
    }
    interface FastifyInstance {
        authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        optionalAuth: (request: FastifyRequest) => Promise<void>;
        rbac: (options: RBACOptions) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        requireInstitution: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        requireRole: (roles: string[]) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        requireGlobalRole: (roles: string[]) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        requirePermission: (permission: string) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        checkSectionAccess: (request: FastifyRequest, sectionId: string) => Promise<boolean>;
        checkClassAccess: (request: FastifyRequest, classId: string) => Promise<boolean>;
    }
}

export default fp(rbacPlugin, {
    name: 'rbac-plugin',
    dependencies: ['auth-plugin'],
});
