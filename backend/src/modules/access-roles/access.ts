/**
 * F3: a user's custom staff roles, per school, with a short per-process cache.
 *
 * Most users hold no custom role, so the common answer is an empty map, cached
 * like any other. Changes made through the access-roles service clear the cache
 * at once in this process; another API process sees them within CACHE_MS.
 */
import { prisma } from '../../config/database.js';
import { permissionForRoute, type RoutePermission } from './catalog.js';

export interface MemberAccess {
    membershipId: string;
    institutionId: string;
    roles: Array<{ id: string; key: string; name: string }>;
    permissions: Set<string>;
    /** The built-in role the member acts as: school_admin if any role says so, else teacher. */
    baseRole: 'school_admin' | 'teacher';
}

const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; byInstitution: Map<string, MemberAccess> }>();

export function clearAccessCache(userId?: string) {
    if (userId) cache.delete(userId);
    else cache.clear();
}

export async function loadCustomAccess(userId: string): Promise<Map<string, MemberAccess>> {
    const hit = cache.get(userId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.byInstitution;

    const rows = await prisma.accessRoleAssignment.findMany({
        where: { membership: { userId } },
        select: {
            membershipId: true,
            membership: { select: { institutionId: true } },
            role: { select: { id: true, key: true, name: true, baseRole: true, permissions: { select: { permission: true } } } },
        },
    });
    const byInstitution = new Map<string, MemberAccess>();
    for (const row of rows) {
        const institutionId = row.membership.institutionId;
        let access = byInstitution.get(institutionId);
        if (!access) {
            access = { membershipId: row.membershipId, institutionId, roles: [], permissions: new Set(), baseRole: 'teacher' };
            byInstitution.set(institutionId, access);
        }
        access.roles.push({ id: row.role.id, key: row.role.key, name: row.role.name });
        for (const p of row.role.permissions) access.permissions.add(p.permission);
        if (row.role.baseRole === 'school_admin') access.baseRole = 'school_admin';
    }
    if (cache.size > 5_000) cache.clear(); // bound memory; a miss only costs one query
    cache.set(userId, { at: Date.now(), byInstitution });
    return byInstitution;
}

const routeCache = new Map<string, RoutePermission | null>();

/** permissionForRoute, memoised per route pattern. */
export function routePermission(method: string, url: string): RoutePermission | null {
    const k = `${method} ${url}`;
    if (!routeCache.has(k)) routeCache.set(k, permissionForRoute(method, url));
    return routeCache.get(k)!;
}
