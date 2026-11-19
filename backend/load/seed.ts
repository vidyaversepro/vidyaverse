/**
 * Load-test school (roadmap H8). Builds one large school in a LOCAL database and
 * signs in a pool of its users, so k6 can replay result day, fee-deadline day
 * and admission launch without logging in under load.
 *
 *   DATABASE_URL=postgresql://…@127.0.0.1:15433/vv_load npx tsx load/seed.ts
 *
 * Refuses any database that is not on this machine. Re-running replaces the
 * school (code LOAD-TEST) and its users. Writes load/.data/fixtures.json
 * (session cookies: git-ignored, throwaway).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/config/database.js';
import { auth } from '../src/lib/auth.js';

const SCALE = {
    classes: 12,
    sectionsPerClass: 4,
    studentsPerSection: 42,          // 12 × 4 × 42 = 2,016 students
    studentLogins: 600,              // students with an account and a live session
    attendanceDays: 60,              // school days already marked this term
    subjects: ['English', 'Hindi', 'Mathematics', 'Science', 'Social Science', 'Sanskrit'],
    terms: ['FA1', 'FA2', 'SA1', 'FA3'] as const,
    notices: 30,
    enquiries: 1500,
};
const CODE = 'LOAD-TEST';
const EMAIL_DOMAIN = 'load.vidyaverse.test';
const PASSWORD = 'LoadTest-Passw0rd!';

function assertLocalDatabase() {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
        console.error(`Refusing to seed ${url.hostname}: load tests run against a local database only.`);
        process.exit(1);
    }
}

async function inBatches<T>(rows: T[], size: number, write: (chunk: T[]) => Promise<unknown>) {
    for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

/** A day in the past that falls Monday–Saturday. */
function schoolDays(count: number): Date[] {
    const days: Date[] = [];
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    while (days.length < count) {
        d.setUTCDate(d.getUTCDate() - 1);
        if (d.getUTCDay() !== 0) days.push(new Date(d));
    }
    return days;
}

const pick = <T>(arr: readonly T[], i: number) => arr[i % arr.length];

async function reset() {
    await prisma.institution.deleteMany({ where: { code: CODE } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${EMAIL_DOMAIN}` } } });
}

async function main() {
    assertLocalDatabase();
    const t0 = Date.now();
    await reset();

    const ctx = await auth.$context;
    const passwordHash = await ctx.password.hash(PASSWORD);

    const institution = await prisma.institution.create({
        data: {
            name: 'Load Test Public School', code: CODE, enabledFields: {}, customFields: {}, enabledServices: [],
            subscriptionTier: 'enterprise', subscriptionStatus: 'active', academicYear: '2026-2027',
        },
    });
    const institutionId = institution.id;

    // ── Users ────────────────────────────────────────────────────────────────
    type Seeded = { id: string; email: string; role: 'student' | 'teacher' | 'school_admin' };
    const users: Seeded[] = [];
    const mkUser = (role: Seeded['role'], n: number) => {
        const u = { id: randomUUID(), email: `${role}-${n}@${EMAIL_DOMAIN}`, role };
        users.push(u);
        return u;
    };
    const teachers = Array.from({ length: SCALE.classes * SCALE.sectionsPerClass }, (_, i) => mkUser('teacher', i));
    const accountants = Array.from({ length: 3 }, (_, i) => mkUser('school_admin', i));
    const frontOffice = Array.from({ length: 5 }, (_, i) => mkUser('school_admin', 100 + i));
    const studentUsers = Array.from({ length: SCALE.studentLogins }, (_, i) => mkUser('student', i));

    await inBatches(users, 1000, (chunk) => prisma.user.createMany({
        data: chunk.map((u) => ({
            id: u.id, email: u.email, name: `${u.role} ${u.email.split('@')[0]}`,
            emailVerified: true, isVerified: true, globalRole: u.role === 'student' ? 'student' : 'user',
        })),
    }));
    await inBatches(users, 1000, (chunk) => prisma.account.createMany({
        data: chunk.map((u) => ({ id: randomUUID(), accountId: u.id, providerId: 'credential', userId: u.id, password: passwordHash })),
    }));

    // ── Classes, sections, students ─────────────────────────────────────────
    const sections: { id: string; classId: string; teacherId: string }[] = [];
    for (let c = 0; c < SCALE.classes; c++) {
        const klass = await prisma.class.create({ data: { institutionId, name: `Class ${c + 1}`, displayOrder: c + 1 } });
        for (let s = 0; s < SCALE.sectionsPerClass; s++) {
            const teacher = teachers[c * SCALE.sectionsPerClass + s];
            const section = await prisma.section.create({
                data: {
                    institutionId, classId: klass.id, name: String.fromCharCode(65 + s),
                    expectedStudentCount: SCALE.studentsPerSection, classTeacherId: teacher.id,
                },
            });
            sections.push({ id: section.id, classId: klass.id, teacherId: teacher.id });
        }
    }

    const students: { id: string; sectionId: string; userId: string | null }[] = [];
    for (const section of sections) {
        for (let r = 1; r <= SCALE.studentsPerSection; r++) {
            students.push({ id: randomUUID(), sectionId: section.id, userId: null });
        }
    }
    // Spread the logged-in students across every class instead of the first fourteen sections.
    const order = students.map((_, i) => i).sort((a, b) => (a % 48) - (b % 48) || a - b);
    const withLogin = new Set(order.slice(0, studentUsers.length));
    let u = 0;
    for (let i = 0; i < students.length; i++) students[i].userId = withLogin.has(i) ? studentUsers[u++].id : null;

    await inBatches(students, 1000, (chunk) => prisma.student.createMany({
        data: chunk.map((s, i) => ({
            id: s.id, institutionId, sectionId: s.sectionId, userId: s.userId,
            name: `Student ${s.id.slice(0, 6)}`, admissionNumber: `LT-${s.id.slice(0, 8)}`,
            rollNumber: String((i % SCALE.studentsPerSection) + 1), academicYear: '2026-2027', customData: {},
            fatherName: 'Parent', guardianPhone: `9${String(7000000000 + i).slice(1)}`,
        })),
    }));

    await prisma.userInstitutionRole.createMany({
        data: [
            ...teachers.map((t, i) => ({ userId: t.id, institutionId, role: 'teacher' as const, assignedSections: [sections[i].id] })),
            ...[...accountants, ...frontOffice].map((a) => ({ userId: a.id, institutionId, role: 'school_admin' as const })),
            ...studentUsers.map((s) => ({ userId: s.id, institutionId, role: 'student' as const, studentAccessEnabled: true })),
        ],
    });

    // ── Notices ─────────────────────────────────────────────────────────────
    await prisma.notice.createMany({
        data: Array.from({ length: SCALE.notices }, (_, i) => ({
            institutionId, title: `Notice ${i + 1}`, body: 'Results for the half-yearly examination are now available. '.repeat(8),
            audience: pick(['all', 'students', 'parents', 'staff'] as const, i), category: pick(['circular', 'exam', 'event', 'holiday'] as const, i),
            isPinned: i < 2, publishedAt: new Date(Date.now() - i * 86_400_000),
        })),
    });

    // ── Attendance: one session per section per school day ──────────────────
    const days = schoolDays(SCALE.attendanceDays);
    const sessionRows = sections.flatMap((s) => days.map((date) => ({
        id: randomUUID(), institutionId, classId: s.classId, sectionId: s.id, createdById: s.teacherId,
        date, startTime: '08:00', status: 'closed' as const,
    })));
    await inBatches(sessionRows, 2000, (chunk) => prisma.attendanceSession.createMany({ data: chunk }));
    const sessionsBySection = new Map<string, string[]>();
    for (const r of sessionRows) sessionsBySection.set(r.sectionId, [...(sessionsBySection.get(r.sectionId) ?? []), r.id]);
    const recordRows = students.flatMap((st, si) => (sessionsBySection.get(st.sectionId) ?? []).map((sessionId, di) => ({
        id: randomUUID(), sessionId, studentId: st.id,
        status: (si + di) % 17 === 0 ? 'absent' as const : (si + di) % 23 === 0 ? 'late' as const : 'present' as const,
    })));
    await inBatches(recordRows, 5000, (chunk) => prisma.attendanceRecord.createMany({ data: chunk }));

    // ── Fees: quarterly invoices, the current quarter mostly unpaid ─────────
    const structures = await Promise.all(sections.filter((_, i) => i % SCALE.sectionsPerClass === 0).map((s, c) =>
        prisma.feeStructure.create({
            data: { institutionId, academicYear: '2026-2027', classId: s.classId, name: `Tuition Class ${c + 1}`, category: 'tuition', amount: '12000.00', frequency: 'quarterly', dueDayOfMonth: 10 },
        })));
    const structureByClass = new Map(structures.map((f) => [f.classId, f.id]));
    const classOfSection = new Map(sections.map((s) => [s.id, s.classId]));
    const quarters = ['2026-04-10', '2026-07-10', '2026-10-10', '2027-01-10'];
    const invoiceRows = students.flatMap((st, si) => quarters.map((due, q) => {
        const paid = q < 2 || (q === 2 && si % 10 < 6);
        return {
            id: randomUUID(), institutionId, studentId: st.id, feeStructureId: structureByClass.get(classOfSection.get(st.sectionId)!)!,
            invoiceNumber: `LT-${q + 1}-${st.id.slice(0, 8)}`, amount: '12000.00', netAmount: '12000.00',
            dueDate: new Date(due), status: paid ? 'paid' as const : 'unpaid' as const,
            paidAmount: paid ? '12000.00' : '0.00', paidAt: paid ? new Date(due) : null,
        };
    }));
    await inBatches(invoiceRows, 2000, (chunk) => prisma.feeInvoice.createMany({ data: chunk }));

    // ── Gradebook: subjects × terms per section, every mark entered ─────────
    const assessmentRows = sections.flatMap((s) => SCALE.subjects.flatMap((subjectName) => SCALE.terms.map((termType) => ({
        id: randomUUID(), institutionId, sectionId: s.id, subjectName, name: `${termType} ${subjectName}`, termType,
        maxMarks: termType.startsWith('SA') ? '80.00' : '20.00', weightage: termType.startsWith('SA') ? 40 : 15,
    }))));
    await inBatches(assessmentRows, 2000, (chunk) => prisma.cceAssessment.createMany({ data: chunk }));
    const assessmentsBySection = new Map<string, typeof assessmentRows>();
    for (const a of assessmentRows) assessmentsBySection.set(a.sectionId, [...(assessmentsBySection.get(a.sectionId) ?? []), a]);
    const markRows = students.flatMap((st, si) => (assessmentsBySection.get(st.sectionId) ?? []).map((a, ai) => {
        const max = Number(a.maxMarks);
        return { id: randomUUID(), institutionId, assessmentId: a.id, studentId: st.id, marksObtained: String(Math.round(max * (0.45 + ((si * 7 + ai * 13) % 55) / 100))) };
    }));
    await inBatches(markRows, 5000, (chunk) => prisma.cceMark.createMany({ data: chunk }));

    // ── Admission enquiries already in the CRM ──────────────────────────────
    await inBatches(Array.from({ length: SCALE.enquiries }, (_, i) => i), 1000, (chunk) => prisma.enquiry.createMany({
        data: chunk.map((i) => ({
            institutionId, enquiryNumber: `LT-ENQ-${i}`, studentName: `Applicant ${i}`, guardianName: `Guardian ${i}`,
            phone: `98${String(10000000 + i)}`, classInterested: `Class ${(i % SCALE.classes) + 1}`,
            source: pick(['walk_in', 'website', 'referral', 'whatsapp', 'phone', 'social'] as const, i),
            status: pick(['new', 'new', 'contacted', 'visited', 'application', 'admitted', 'lost'] as const, i),
            assignedToUserId: frontOffice[i % frontOffice.length].id,
        })),
    }));

    // ── Sessions: sign every account in once, as the SPA would ──────────────
    const cookies = new Map<string, string>();
    const queue = [...users];
    await Promise.all(Array.from({ length: 8 }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
            const res = await auth.api.signInEmail({ body: { email: next.email, password: PASSWORD }, asResponse: true });
            const setCookie = res.headers.get('set-cookie') ?? '';
            const pair = setCookie.split(/,(?=\s*[\w.-]+=)/).map((c) => c.split(';')[0].trim()).find((c) => c.includes('session_token='));
            if (!pair) throw new Error(`No session for ${next.email} (HTTP ${res.status})`);
            cookies.set(next.id, pair);
        }
    }));
    // Admins enrol a second factor (MFA is enforced for school admins). Turned on
    // after sign-in, because a 2FA account's password sign-in stops at the code step.
    await prisma.user.updateMany({ where: { id: { in: [...accountants, ...frontOffice].map((a) => a.id) } }, data: { twoFactorEnabled: true } });

    // ── Fixtures for k6 ─────────────────────────────────────────────────────
    const studentByUser = new Map(students.filter((s) => s.userId).map((s) => [s.userId!, s]));
    const unpaid = invoiceRows.filter((r) => r.status === 'unpaid').map((r) => ({ id: r.id, amount: 1200000 }));
    const fixtures = {
        institutionId,
        createdAt: new Date().toISOString(),
        students: studentUsers.map((su) => {
            const st = studentByUser.get(su.id)!;
            return { cookie: cookies.get(su.id), studentId: st.id, sectionId: st.sectionId };
        }),
        teachers: teachers.map((t, i) => ({
            cookie: cookies.get(t.id), sectionId: sections[i].id,
            assessmentIds: (assessmentsBySection.get(sections[i].id) ?? []).map((a) => a.id),
            studentIds: students.filter((s) => s.sectionId === sections[i].id).map((s) => s.id),
        })),
        accountants: accountants.map((a) => ({ cookie: cookies.get(a.id) })),
        frontOffice: frontOffice.map((a) => ({ cookie: cookies.get(a.id) })),
        unpaidInvoices: unpaid,
    };
    const out = join(dirname(fileURLToPath(import.meta.url)), '.data', 'fixtures.json');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(fixtures));

    console.log(JSON.stringify({
        school: CODE, students: students.length, logins: cookies.size, attendanceRecords: recordRows.length,
        invoices: invoiceRows.length, unpaid: unpaid.length, assessments: assessmentRows.length, marks: markRows.length,
        enquiries: SCALE.enquiries, seconds: Math.round((Date.now() - t0) / 1000), fixtures: out,
    }, null, 2));
}

main()
    .then(() => prisma.$disconnect().then(() => process.exit(0)))
    .catch(async (err) => {
        console.error(err);
        await prisma.$disconnect().catch(() => {});
        process.exit(1);
    });
