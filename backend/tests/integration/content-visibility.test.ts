/**
 * H3: who may see and act on Visionarium and Saathi content. The cross-tenant
 * probe covers ids in the path; these cover the rules it cannot see — draft vs
 * published, platform vs school content, students acting only for themselves,
 * post scopes, and staff-only template writes.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import {
    createTestInstitution, createTestUser, createTestSession, cleanupTestData,
    createTestClass, createTestSection, createTestStudent,
} from '../setup';

const tag = Math.random().toString(36).slice(2, 8);

describe('content visibility (H3)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let instA: string;
    let instB: string;
    let adminA: { id: string; cookie: string };
    let studentA: { id: string; cookie: string };
    let adminB: { id: string; cookie: string };
    let classA: string;
    let studentRecA: string;
    let otherStudentA: string;
    const articles: Record<string, string> = {};
    const createdIssues: string[] = [];

    const as = (who: { cookie: string }, inst: string) => ({
        get: (url: string) => request.get(url).set('Cookie', who.cookie).set('x-institution-id', inst),
        post: (url: string) => request.post(url).set('Cookie', who.cookie).set('x-institution-id', inst),
        patch: (url: string) => request.patch(url).set('Cookie', who.cookie).set('x-institution-id', inst),
    });

    async function user(inst: string, role: string) {
        const u = await createTestUser(inst, role);
        if (role === 'student') {
            await prisma.userInstitutionRole.update({
                where: { userId_institutionId: { userId: u.id, institutionId: inst } },
                data: { studentAccessEnabled: true },
            });
        }
        return { id: u.id, cookie: (await createTestSession(u.id)).cookie };
    }

    async function article(key: string, institutionId: string | null, status: 'draft' | 'published') {
        const row = await prisma.visionariumArticle.create({
            data: { institutionId, status, title: `${key} ${tag}`, slug: `${key}-${tag}`, body: 'text' },
        });
        articles[key] = row.id;
    }

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        instA = (await createTestInstitution()).id;
        instB = (await createTestInstitution()).id;
        adminA = await user(instA, 'school_admin');
        studentA = await user(instA, 'student');
        adminB = await user(instB, 'school_admin');

        classA = (await createTestClass(instA, `VC ${tag}`)).id;
        const sectionA = (await createTestSection(classA)).id;
        studentRecA = (await createTestStudent(instA, sectionA)).id;
        await prisma.student.update({ where: { id: studentRecA }, data: { userId: studentA.id } });
        otherStudentA = (await createTestStudent(instA, sectionA)).id;

        await article('platformPublished', null, 'published');
        await article('platformDraft', null, 'draft');
        await article('aDraft', instA, 'draft');
        await article('bPublished', instB, 'published');
    }, 120_000);

    afterAll(async () => {
        await prisma.visionariumArticle.deleteMany({ where: { slug: { endsWith: tag } } });
        await prisma.visionariumArticle.deleteMany({ where: { institutionId: { in: [instA, instB] } } });
        await prisma.visionariumIssue.deleteMany({ where: { id: { in: createdIssues } } });
        await prisma.socialPost.deleteMany({ where: { authorUserId: { in: [adminA.id, adminB.id, studentA.id] } } });
        await prisma.socialSaathiLink.deleteMany({ where: { OR: [{ requesterUserId: adminB.id }, { targetUserId: adminB.id }] } });
        await prisma.visionariumSubmission.deleteMany({ where: { institutionId: instA } });
        await prisma.visionariumTestAttempt.deleteMany({ where: { studentId: { in: [studentRecA, otherStudentA] } } });
        await prisma.visionariumTestSeries.deleteMany({ where: { institutionId: instA } });
        await cleanupTestData(instA);
        await cleanupTestData(instB);
        await app.close();
    }, 60_000);

    // ─── Visionarium articles ───────────────────────────────────────────────────

    it('a student sees published platform articles only', async () => {
        const res = await as(studentA, instA).get('/api/v1/visionarium/articles?limit=50');
        expect(res.status).toBe(200);
        const ids = res.body.data.map((a: { id: string }) => a.id);
        expect(ids).toContain(articles.platformPublished);
        expect(ids).not.toContain(articles.platformDraft);
        expect(ids).not.toContain(articles.aDraft);
        expect(ids).not.toContain(articles.bPublished);
    });

    it('school staff also see their own drafts, never another school’s articles', async () => {
        const res = await as(adminA, instA).get('/api/v1/visionarium/articles?limit=50');
        const ids = res.body.data.map((a: { id: string }) => a.id);
        expect(ids).toContain(articles.aDraft);
        expect(ids).toContain(articles.platformPublished);
        expect(ids).not.toContain(articles.platformDraft);
        expect(ids).not.toContain(articles.bPublished);

        expect((await as(adminA, instA).get(`/api/v1/visionarium/articles/${articles.aDraft}`)).status).toBe(200);
        expect((await as(studentA, instA).get(`/api/v1/visionarium/articles/${articles.aDraft}`)).status).toBe(404);
        expect((await as(adminA, instA).get(`/api/v1/visionarium/articles/${articles.bPublished}`)).status).toBe(404);
    });

    it('naming another school in the query is refused, not obeyed', async () => {
        const res = await request.get(`/api/v1/visionarium/articles?institutionId=${instB}`).set('Cookie', adminA.cookie);
        expect(res.status).toBe(403);
    });

    it('a school admin cannot publish platform-wide or create issues', async () => {
        const res = await as(adminA, instA).post('/api/v1/visionarium/articles')
            .send({ title: 'Ours', slug: `ours-${tag}`, body: 'text', institutionId: null, status: 'published' });
        expect(res.status).toBe(201);
        expect(res.body.data.institutionId).toBe(instA);

        const issue = await as(adminA, instA).post('/api/v1/visionarium/issues')
            .send({ titleEnglish: 'Issue', issueCode: `i-${tag}`, publishDate: new Date().toISOString() });
        if (issue.body?.data?.id) createdIssues.push(issue.body.data.id);
        expect(issue.status).toBe(403);
    });

    it('a school admin cannot move an article to another school', async () => {
        const res = await as(adminA, instA).patch(`/api/v1/visionarium/articles/${articles.aDraft}`).send({ institutionId: instB, title: 'Renamed' });
        // RBAC refuses the conflicting institution before the update runs.
        expect([400, 403]).toContain(res.status);
        const row = await prisma.visionariumArticle.findUnique({ where: { id: articles.aDraft } });
        expect(row?.institutionId).toBe(instA);
    });

    // ─── Test series and submissions ────────────────────────────────────────────

    it('a student submits attempts only for themself', async () => {
        const series = await prisma.visionariumTestSeries.create({ data: { institutionId: instA, title: `TS ${tag}`, totalMarks: 10 } });

        const forOther = await as(studentA, instA).post(`/api/v1/visionarium/test-series/${series.id}/attempts`)
            .send({ studentId: otherStudentA, responseData: {}, scoreObtained: 5 });
        expect(forOther.status).toBe(403);

        const own = await as(studentA, instA).post(`/api/v1/visionarium/test-series/${series.id}/attempts`)
            .send({ responseData: {}, scoreObtained: 5 });
        expect(own.status).toBe(201);
        expect(own.body.data.studentId).toBe(studentRecA);

        const mine = await as(studentA, instA).get(`/api/v1/visionarium/test-series/${series.id}/attempts/me`);
        expect(mine.status).toBe(200);
        expect(mine.body.data).toHaveLength(1);

        expect((await as(adminB, instB).get(`/api/v1/visionarium/test-series/${series.id}`)).status).toBe(404);
    });

    it('a student lists only their own submissions; staff list the school’s', async () => {
        await as(adminA, instA).post('/api/v1/visionarium/submissions').send({ institutionId: instA, title: 'Staff piece' }).expect(201);
        const own = await as(studentA, instA).post('/api/v1/visionarium/submissions').send({ institutionId: instA, title: 'My poem' });
        expect(own.status).toBe(201);
        expect(own.body.data.studentId).toBe(studentRecA);

        const studentList = await as(studentA, instA).get('/api/v1/visionarium/submissions');
        expect(studentList.body.data.map((s: { title: string }) => s.title)).toEqual(['My poem']);
        const staffList = await as(adminA, instA).get('/api/v1/visionarium/submissions');
        expect(staffList.body.total).toBe(2);
    });

    // ─── Saathi posts ───────────────────────────────────────────────────────────

    async function postBy(author: { id: string }, institutionId: string | null, scope: 'institution_only' | 'public_vidyaverse' | 'my_saathi') {
        return (await prisma.socialPost.create({ data: { authorUserId: author.id, institutionId, scope, body: `${scope} ${tag}` } })).id;
    }

    it('another school’s posts cannot be read or commented on, public ones can', async () => {
        const schoolPost = await postBy(adminB, instB, 'institution_only');
        expect((await as(adminA, instA).post(`/api/v1/social/posts/${schoolPost}/comments`).send({ body: 'hi' })).status).toBe(404);
        expect((await as(adminA, instA).get(`/api/v1/social/posts/${schoolPost}/comments`)).status).toBe(404);
        expect((await as(adminA, instA).post(`/api/v1/social/posts/${schoolPost}/reactions`)).status).toBe(404);
        expect((await as(adminB, instB).post(`/api/v1/social/posts/${schoolPost}/comments`).send({ body: 'ours' })).status).toBe(201);

        const publicPost = await postBy(adminB, instB, 'public_vidyaverse');
        expect((await as(adminA, instA).post(`/api/v1/social/posts/${publicPost}/comments`).send({ body: 'hi' })).status).toBe(201);
    });

    it('Saathi-only posts are for accepted Saathis', async () => {
        const post = await postBy(adminB, instB, 'my_saathi');
        expect((await as(adminA, instA).get(`/api/v1/social/posts/${post}/comments`)).status).toBe(404);
        await prisma.socialSaathiLink.create({ data: { requesterUserId: adminB.id, targetUserId: adminA.id, status: 'accepted' } });
        expect((await as(adminA, instA).get(`/api/v1/social/posts/${post}/comments`)).status).toBe(200);
    });

    it('only the two people on a Saathi link can change it', async () => {
        const link = await prisma.socialSaathiLink.create({ data: { requesterUserId: adminB.id, targetUserId: studentA.id } });
        const res = await as(adminA, instA).patch(`/api/v1/social/saathi-requests/${link.id}`).send({ status: 'blocked' });
        expect(res.status).toBe(404);
        expect((await prisma.socialSaathiLink.findUnique({ where: { id: link.id } }))?.status).toBe('pending');
    });

    it('a post lands in the verified school, and a student’s class post in their class', async () => {
        const schoolPost = await as(studentA, instA).post('/api/v1/social/posts').send({ body: 'hello school', scope: 'institution_only' });
        expect(schoolPost.status).toBe(201);
        expect(schoolPost.body.data.institutionId).toBe(instA);

        const forged = await as(studentA, instA).post('/api/v1/social/posts').send({ body: 'x', scope: 'institution_only', institutionId: instB });
        expect([400, 403]).toContain(forged.status);

        const classPost = await as(studentA, instA).post('/api/v1/social/posts').send({ body: 'hello class', scope: 'class_only' });
        expect(classPost.status).toBe(201);
        expect(classPost.body.data.classId).toBe(classA);

        const feed = await as(studentA, instA).get('/api/v1/social/posts/class');
        expect(feed.status).toBe(200);
        expect(feed.body.data.map((p: { id: string }) => p.id)).toContain(classPost.body.data.id);
    });

    // ─── Templates ──────────────────────────────────────────────────────────────

    it('students cannot write templates', async () => {
        const res = await as(studentA, instA).post('/api/v1/templates').send({ name: 'x', type: 'id_card', htmlContent: '<p>x</p>' });
        expect(res.status).toBe(403);
    });
});
