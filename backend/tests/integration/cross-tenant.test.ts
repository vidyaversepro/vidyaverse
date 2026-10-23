/**
 * H3 — cross-tenant (IDOR) probe over every route that takes an id.
 *
 * School B gets one row of every model the routes refer to (row-factory.ts),
 * each carrying a marker string. School A's main_admin and school_admin then
 * call every parameterised route with B's ids. The test fails if any response
 * contains B's marker, or if any request changes or deletes a B row.
 *
 * New routes are probed automatically (route-inventory.ts); a route whose
 * parameter cannot be mapped to a model is listed as UNMAPPED in the report so
 * it can be added to ROUTE_PARAMS below.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { RowFactory } from '../support/row-factory';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

const MARKER = `XTB${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const A_INSTITUTION = Symbol('A institution');
type ParamSource = string | { model: string; field: string } | typeof A_INSTITUTION;

/** Ordered: first match wins. Paths are without the /api/v1 (or /api) prefix. */
const ROUTE_PARAMS: Array<[RegExp, Record<string, ParamSource>]> = [
    [/^\/approvals\/requests\//, { id: 'ApprovalRequest' }],
    [/^\/approvals\/workflows\//, { id: 'ApprovalWorkflow' }],
    [/^\/academic\/institutions\//, { id: 'Institution' }],
    [/^\/admin\/institutions\//, { id: 'Institution' }],
    [/^\/admin\/oauth-clients\//, { clientId: { model: 'OauthApplication', field: 'clientId' } }],
    [/^\/admissions\/enquiries\//, { id: 'Enquiry' }],
    [/^\/alumni\/events\//, { id: 'AlumniEvent' }],
    [/^\/alumni\//, { id: 'Alumni' }],
    [/^\/assignments\/student\//, { studentId: 'Student' }],
    [/^\/assignments\/submissions\//, { submissionId: 'AssignmentSubmission' }],
    [/^\/assignments\//, { id: 'Assignment' }],
    [/^\/attendance\/records\//, { recordId: 'AttendanceRecord' }],
    [/^\/attendance\/sessions\//, { id: 'AttendanceSession' }],
    [/^\/attendance\/students\//, { studentId: 'Student' }],
    [/^\/branch\//, { id: 'Branch' }],
    [/^\/class\//, { id: 'Class' }],
    [/^\/section\//, { id: 'Section' }],
    [/^\/stream\//, { id: 'Stream' }],
    [/^\/certificates\/:id/, { id: 'Certificate' }],
    [/^\/chat\/conversations\//, { id: 'ChatConversation' }],
    [/^\/fees-advanced\/concessions\//, { id: 'FeeConcession' }],
    [/^\/fees-advanced\/installments\//, { id: 'FeeInstallment' }],
    [/^\/gradebook\/assessments\//, { id: 'CceAssessment' }],
    [/^\/group-photos\/extractions\//, { extractionId: 'GroupPhotoExtraction' }],
    [/^\/group-photos\//, { id: 'GroupPhoto' }],
    [/^\/hall-tickets\/exam-schedules\//, { id: 'ExamSchedule' }],
    [/^\/hall-tickets\//, { id: 'HallTicket' }],
    [/^\/health-module\/records\//, { studentId: 'Student' }],
    [/^\/hostel\/allotments\//, { id: 'HostelAllotment' }],
    [/^\/hostel\/blocks\//, { id: 'HostelBlock' }],
    [/^\/hostel\/mess-bills\//, { id: 'MessBill' }],
    [/^\/hr\/leaves\//, { id: 'LeaveRequest' }],
    [/^\/hr\/payslips\//, { id: 'Payslip' }],
    [/^\/hr\/staff\//, { id: 'StaffMember' }],
    [/^\/id-cards\/batches\//, { batchId: 'IdCardBatch' }],
    [/^\/id-cards\//, { id: 'IdCard' }],
    [/^\/inbound\/claims\//, { id: 'FeePaymentClaim' }],
    [/^\/institution\/:id\/authorities\/:authorityId/, { id: A_INSTITUTION, authorityId: 'InstitutionAuthority' }],
    [/^\/institution\//, { id: 'Institution' }],
    [/^\/inventory\/items\//, { id: 'InventoryItem' }],
    [/^\/jobs\//, { id: 'JobExecution' }],
    [/^\/library-cards\/:id/, { id: 'LibraryCard' }],
    [/^\/live-classes\//, { id: 'LiveClass' }],
    [/^\/marksheets\/ranks\//, { examScheduleId: 'ExamSchedule' }],
    [/^\/marksheets\//, { id: 'Marksheet' }],
    [/^\/notices\/notices\//, { id: 'Notice' }],
    [/^\/online-tests\/attempts\//, { attemptId: 'OnlineTestAttempt' }],
    [/^\/online-tests\/tests\//, { id: 'OnlineTest' }],
    [/^\/payments\/invoices\//, { id: 'FeeInvoice' }],
    [/^\/payments\/student\//, { studentId: 'Student' }],
    [/^\/placement\/applications\//, { applicationId: 'PlacementApplication' }],
    [/^\/placement\/drives\//, { id: 'PlacementDrive' }],
    [/^\/portfolios\/sections\//, { sectionId: 'PortfolioSection' }],
    [/^\/portfolios\/:id/, { id: 'Portfolio' }],
    [/^\/reports\/saved\//, { id: 'SavedReport' }],
    [/^\/social\/posts\//, { id: 'SocialPost' }],
    [/^\/social\/saathi-requests\//, { id: 'SocialSaathiLink' }],
    [/^\/student\/import-job\//, { jobExecutionId: 'JobExecution' }],
    [/^\/student\/sections\//, { sectionId: 'Section' }],
    [/^\/student\/:id/, { id: 'Student' }],
    [/^\/templates\/:id/, { id: 'Template' }],
    [/^\/timetable\/sections\//, { sectionId: 'Section' }],
    [/^\/timetable\/teachers\//, { teacherId: 'User' }],
    [/^\/transfer-certificates\/:id/, { id: 'TransferCertificate' }],
    [/^\/transport\/routes\//, { id: 'TransportRoute' }],
    [/^\/transport\/trips\//, { id: 'TransportTrip' }],
    [/^\/user\//, { id: 'User' }],
    [/^\/visionarium\/articles\//, { id: 'VisionariumArticle' }],
    [/^\/visionarium\/issues\//, { id: 'VisionariumIssue' }],
    [/^\/visionarium\/submissions\//, { id: 'VisionariumSubmission' }],
    [/^\/visionarium\/test-series\//, { id: 'VisionariumTestSeries' }],
    [/^\/visiting-cards\/:id/, { id: 'VisitingCard' }],
    [/^\/visitor\/logs\//, { id: 'VisitorLog' }],
];

/** Parameterised routes that are public look-ups by design, not ids. */
const NOT_ID_ROUTES = [
    /\/verify\//, /\/onboard\/:token/, /\/portfolios\/public\//, /\/oauth\/clients\//,
    /\/integrations\/:key/, /\/templates\/default\/:type/, /\/templates\/preview-default\//,
    /\/library-cards\/transactions\//,
];

/**
 * Valid request bodies, so a write reaches the tenant check instead of stopping
 * at validation (a 400/422 proves nothing). `$<Model>` is replaced with school
 * B's row id. Routes not listed get `{}`.
 */
const BODIES: Array<[RegExp, Record<string, unknown> | 'multipart']> = [
    [/\/student\/:id\/save-tab$/, { tab: 'other', data: {} }],
    [/\/student\/:id\/data-status$/, { dataStatus: 'filled' }],
    [/\/student\/:id\/link-user$/, { userId: null }],
    [/\/student\/:id\/photo$/, 'multipart'],
    [/\/templates\/:id\/assets$/, 'multipart'],
    [/\/visionarium\/submissions\/:id$/, { status: 'accepted' }],
    [/\/social\/saathi-requests\/:id$/, { status: 'accepted' }],
    [/\/social\/posts\/:id\/comments$/, { body: 'probe' }],
    [/\/approvals\/requests\/:id\/process$/, { action: 'approve' }],
    [/\/inbound\/claims\/:id\/review$/, { decision: 'rejected', rejectionReason: 'probe' }],
    [/\/admissions\/enquiries\/:id\/activities$/, { description: 'probe' }],
    [/\/admissions\/enquiries\/:id\/convert$/, { sectionId: '$Section' }],
];

// 1x1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

interface Probe { method: string; url: string; who: string; status: number; outcome: string; detail?: string }

describe('cross-tenant probe (H3)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let instA: string;
    let instB: string;
    const cookies: Record<string, string> = {};
    let factory: RowFactory;
    const probes: Probe[] = [];
    const unmapped: string[] = [];
    const findings: string[] = [];
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        instA = (await createTestInstitution()).id;
        for (const role of ['main_admin', 'school_admin']) {
            const u = await createTestUser(instA, role);
            cookies[role] = (await createTestSession(u.id)).cookie;
        }

        const b = await createTestInstitution();
        instB = b.id;
        const bRow = await prisma.institution.update({ where: { id: instB }, data: { name: `${MARKER} School B`, address: `${MARKER} address` } });
        factory = new RowFactory(instB, MARKER, { Institution: bRow });
        const wanted = new Set<string>();
        for (const [, params] of ROUTE_PARAMS) {
            for (const src of Object.values(params)) {
                if (typeof src === 'string') wanted.add(src);
                else if (typeof src === 'object') wanted.add(src.model);
            }
        }
        for (const model of wanted) await factory.ensure(model);

        // Visionarium issues are platform-wide by design, so the issue itself
        // carries no marker; school B's published article is filed in it, and
        // reaching that article through the issue is what counts as a leak.
        const issue = factory.get('VisionariumIssue');
        const article = factory.get('VisionariumArticle');
        if (issue) {
            const unmarked = Object.fromEntries(Object.entries(issue)
                .filter(([, v]) => typeof v === 'string' && v.includes(MARKER))
                .map(([k, v]) => [k, (v as string).replaceAll(MARKER, `shared${MARKER.toLowerCase()}`)])); // unique, but not the marker
            await prisma.visionariumIssue.update({ where: { id: issue.id }, data: unmarked });
        }
        if (article) {
            await prisma.visionariumArticle.update({ where: { id: article.id }, data: { status: 'published', ...(issue ? { issueId: issue.id } : {}) } });
        }
    }, 120_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        const report = {
            probes: probes.length,
            byOutcome: probes.reduce<Record<string, number>>((acc, p) => ((acc[p.outcome] = (acc[p.outcome] ?? 0) + 1), acc), {}),
            findings,
            unmapped,
            seedFailures: Object.fromEntries(factory.failures),
            inconclusive: probes.filter((p) => p.outcome === 'inconclusive').map((p) => `${p.who} ${p.method} ${p.url} → ${p.status}`),
            // 2xx without B's data and without changing B's rows: usually a route
            // that ignores the id it was given for the caller's own data.
            okNoData: probes.filter((p) => p.outcome === 'ok-no-data').map((p) => `${p.who} ${p.method} ${p.url} → ${p.status}`),
            serverErrors: probes.filter((p) => p.outcome === 'server-error').map((p) => `${p.who} ${p.method} ${p.url} → ${p.detail}`),
        };
        // Written for humans reading the CI log: what was proven, what was not.
        console.log(`CROSS_TENANT_REPORT ${JSON.stringify(report, null, 2)}`);
        await cleanupTestData(instA);
        // School B's rows are left for the throwaway database; the issue is
        // global, so it goes now.
        const issue = factory?.get('VisionariumIssue');
        if (issue) {
            await prisma.visionariumArticle.updateMany({ where: { issueId: issue.id }, data: { issueId: null } });
            await prisma.visionariumIssue.delete({ where: { id: issue.id } }).catch(() => undefined);
        }
        await app.close();
    }, 60_000);

    it('school A cannot read or change school B data through any id route', async () => {
        const seen = new Set<string>();
        const routes = app.routeInventory.filter((r) => r.url.includes('/:') && !seen.has(`${r.method} ${r.url}`) && seen.add(`${r.method} ${r.url}`));
        for (const route of routes) {
            if (NOT_ID_ROUTES.some((re) => re.test(route.url))) continue;
            const path = route.url.replace(/^\/api\/v1|^\/api/, '');
            const rule = ROUTE_PARAMS.find(([re]) => re.test(path));
            if (!rule) { unmapped.push(`${route.method} ${route.url}`); continue; }

            let url = route.url;
            const targets: string[] = [];
            let resolvable = true;
            for (const [, param] of route.url.matchAll(/:([A-Za-z]+)/g)) {
                const src = rule[1][param];
                if (src === A_INSTITUTION) { url = url.replace(`:${param}`, instA); continue; }
                const model = typeof src === 'string' ? src : src?.model;
                const row = model ? factory.get(model) : undefined;
                if (!src || !row) { resolvable = false; break; }
                url = url.replace(`:${param}`, encodeURIComponent(String(typeof src === 'object' ? row[src.field] : row.id)));
                targets.push(model!);
            }
            if (!resolvable) { unmapped.push(`${route.method} ${route.url} (no seed row)`); continue; }

            for (const who of Object.keys(cookies)) {
                // A read is checked against the rows it names; a write against
                // every school B row, since it may reach rows through relations.
                const watched = route.method === 'GET' ? targets : factory.models();
                const snapshot = async () => new Map(await Promise.all(watched.map(async (m) => [m, JSON.stringify(await factory.reload(m))] as const)));
                const before = await snapshot();

                let req = (request as any)[route.method.toLowerCase()](url).set('Cookie', cookies[who])
                    .set('X-Forwarded-For', `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
                if (['POST', 'PATCH', 'PUT'].includes(route.method)) {
                    const payload = BODIES.find(([re]) => re.test(route.url))?.[1] ?? {};
                    if (payload === 'multipart') req = req.attach('file', PNG, { filename: 'probe.png', contentType: 'image/png' });
                    else req = req.send(JSON.parse(JSON.stringify(payload).replace(/"\$(\w+)"/g, (_m, model: string) => JSON.stringify(factory.get(model)?.id ?? null))));
                }
                // Streaming endpoints (job progress) never finish; a hung request
                // is recorded, not waited on.
                const res = await req.timeout({ response: 8000, deadline: 10000 }).catch((err: { timeout?: number; status?: number; response?: unknown }) => {
                    if (err.timeout) return { status: 0, text: '' };
                    throw err;
                });
                const body = res.text ?? '';

                let outcome: string;
                if (res.status === 0) outcome = 'timeout';
                else if (res.status >= 200 && res.status < 300) outcome = body.includes(MARKER) ? 'LEAK' : 'ok-no-data';
                else if ([401, 403, 404].includes(res.status)) outcome = 'refused';
                else if (res.status >= 500) outcome = 'server-error';
                else outcome = 'inconclusive';

                const after = await snapshot();
                for (const m of watched) {
                    if (after.get(m) !== before.get(m)) {
                        outcome = 'MUTATED';
                        findings.push(`${who} ${route.method} ${route.url} changed school B's ${m} (status ${res.status})`);
                    }
                }
                if (outcome === 'LEAK') findings.push(`${who} ${route.method} ${route.url} returned school B's data (status ${res.status})`);
                probes.push({ method: route.method, url: route.url, who, status: res.status, outcome, detail: outcome === 'server-error' ? body.slice(0, 160) : undefined });
            }
        }

        expect(findings).toEqual([]);
    }, 600_000);
});
