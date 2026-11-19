/**
 * F3: every route the app registers maps to a permission (or is open to every
 * member, or platform-only). The map is fail-closed, so an unmapped route is
 * refused to every custom staff role; this test names it so it gets mapped.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { ALL_PERMISSIONS, OPEN, PLATFORM, TEMPLATES, builtInPermissions, isPermission, permissionForRoute } from '../../src/modules/access-roles/catalog';

describe('permission map', () => {
    let app: FastifyInstance;
    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
    }, 60_000);
    afterAll(async () => { await app.close(); });

    it('maps every route', () => {
        const unmapped = app.routeInventory
            .filter((r) => permissionForRoute(r.method, r.url) === null)
            .map((r) => `${r.method} ${r.url}`);
        expect(unmapped).toEqual([]);
    });

    it('maps only to permissions in the catalogue', () => {
        const bad = app.routeInventory
            .map((r) => permissionForRoute(r.method, r.url))
            .filter((p): p is string => typeof p === 'string' && p !== OPEN && p !== PLATFORM && !isPermission(p));
        expect(bad).toEqual([]);
    });

    it('every permission guards at least one route', () => {
        const used = new Set(app.routeInventory.map((r) => permissionForRoute(r.method, r.url)));
        expect(ALL_PERMISSIONS.filter((p) => !used.has(p))).toEqual([]);
    });

    it('templates use known permissions; school admins cannot manage roles', () => {
        for (const t of TEMPLATES) expect(t.permissions.filter((p) => !isPermission(p)), t.key).toEqual([]);
        expect([...TEMPLATES.find((t) => t.key === 'librarian')!.permissions].sort()).toEqual(
            ['classes.view', 'documents.view', 'library.manage', 'library.view', 'students.view'],
        );
        expect(builtInPermissions('school_admin')).not.toContain('roles.manage');
        expect(builtInPermissions('main_admin')).toContain('roles.manage');
        expect(builtInPermissions('student')).toEqual([]);
    });
});
