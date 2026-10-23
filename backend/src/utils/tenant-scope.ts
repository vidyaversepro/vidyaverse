import type { FastifyRequest } from 'fastify';
import { ForbiddenError } from './errors.js';

/**
 * The institution a request may act on (H3).
 *
 * - Anyone but a super admin: the RBAC-verified `request.institutionId`.
 *   Without one the request is refused — a missing scope must never fall
 *   through to an unfiltered query over every tenant.
 * - Super admin: the institution they named, or null meaning "platform-wide".
 *
 * Services then look rows up by `{ id, institutionId }`, never by `id` alone,
 * so an id from another school is simply "not found".
 */
export function requestTenant(request: FastifyRequest): string | null {
    if (request.user?.globalRole === 'super_admin') return request.institutionId ?? null;
    if (!request.institutionId) throw new ForbiddenError('Institution context required');
    return request.institutionId;
}

/** Prisma `where` fragment for {@link requestTenant}. */
export function tenantWhere(institutionId: string | null): { institutionId?: string } {
    return institutionId ? { institutionId } : {};
}

/** Copy only the listed keys of an update payload (never ids or tenant columns). */
export function pickFields<T extends Record<string, unknown>, K extends string>(body: T | undefined, keys: readonly K[]): Partial<Record<K, unknown>> {
    const out: Partial<Record<K, unknown>> = {};
    for (const k of keys) {
        if (body && Object.prototype.hasOwnProperty.call(body, k)) out[k] = body[k];
    }
    return out;
}
