import { FastifyInstance } from 'fastify';
import { controller } from './controller.js';

export async function routes(app: FastifyInstance) {
    // Reads that mix platform content with a school's own resolve the school
    // through RBAC (membership-checked) but do not require one: without it the
    // reader sees published platform content only.
    const readerScope = app.rbac({ requireInstitution: false, students: true });
    // Everything else is school data and needs a verified school membership.
    // Students included: test series, attempts and submissions are student features.
    const member = app.rbac({ students: true });

    // ─── Articles ────────────────────────────────────────────────────────────────

    // Public reading (authenticated users)
    app.get('/articles', {
        preHandler: [app.authenticate, readerScope],
    }, controller.listArticles);

    app.get('/articles/:id', {
        preHandler: [app.authenticate, readerScope],
    }, controller.getArticle);

    // Admin-only article creation/updates
    app.post('/articles', {
        preHandler: [app.authenticate, app.rbac({ roles: ['main_admin', 'school_admin'] })],
    }, controller.createArticle);

    app.patch('/articles/:id', {
        preHandler: [app.authenticate, app.rbac({ roles: ['main_admin', 'school_admin'] })],
    }, controller.updateArticle);

    // ─── Issues ──────────────────────────────────────────────────────────────────

    app.get('/issues', {
        preHandler: [app.authenticate, readerScope],
    }, controller.listIssues);

    app.get('/issues/:id', {
        preHandler: [app.authenticate, readerScope],
    }, controller.getIssue);

    // Issues are platform-wide, so only the platform creates them.
    app.post('/issues', {
        preHandler: [app.authenticate, app.requireGlobalRole(['super_admin'])],
    }, controller.createIssue);

    // ─── Test Series ─────────────────────────────────────────────────────────────

    app.get('/test-series', {
        preHandler: [app.authenticate, member],
    }, controller.listTestSeries);

    app.get('/test-series/:id', {
        preHandler: [app.authenticate, member],
    }, controller.getTestSeries);

    app.post('/test-series', {
        preHandler: [app.authenticate, app.rbac({ roles: ['main_admin', 'school_admin', 'teacher'] })],
    }, controller.createTestSeries);

    // ─── Test Attempts ───────────────────────────────────────────────────────────

    app.post('/test-series/:id/attempts', {
        preHandler: [app.authenticate, member],
    }, controller.submitAttempt);

    app.get('/test-series/:id/attempts/me', {
        preHandler: [app.authenticate, member],
    }, controller.getMyAttempts);

    // ─── Submissions ─────────────────────────────────────────────────────────────

    app.get('/submissions', {
        preHandler: [app.authenticate, member],
    }, controller.listSubmissions);

    app.post('/submissions', {
        preHandler: [app.authenticate, member],
    }, controller.createSubmission);

    app.patch('/submissions/:id', {
        preHandler: [app.authenticate, app.rbac({ roles: ['main_admin', 'school_admin'] })],
    }, controller.updateSubmission);
}
