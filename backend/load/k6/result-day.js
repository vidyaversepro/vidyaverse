// Result day: families open the app to see marks; class teachers finish entering them.
// Normal peak (2,000-student school): 0.5 dashboard opens per second (1,800 an hour,
// about the whole school in the first hour), teachers 0.1 page views and 0.02 bulk
// mark saves per second. Run at MULT× (default 10×).
import exec from 'k6/execution';
import { students, teachers, studentIp, STAFF_IP, headers, req, batch, rate, thresholds, summary, summaryTrendStats } from './lib.js';

const DASHBOARD = [
    'get-session', '/api/v1/auth/me', '/api/v1/auth/me/institution-role', '/api/v1/entitlements/me',
    '/api/v1/auth/me/student', '/api/v1/auth/me/attendance', '/api/v1/auth/me/timetable/today', '/api/v1/auth/me/notices',
    '/api/v1/auth/me/transport', '/api/v1/auth/me/hostel', '/api/v1/auth/me/documents',
    '/api/v1/payments/student/:studentId', '/api/v1/gradebook/report-card',
];

export const options = {
    scenarios: {
        ...rate('families', 0.5, 'family'),
        ...rate('teacher_views', 0.1, 'teacherViews', 50),
        ...rate('mark_saves', 0.02, 'markSave', 50),
    },
    thresholds: thresholds(
        [...DASHBOARD.map((r) => (r === 'get-session' ? '/api/auth/get-session' : r)), '/api/v1/gradebook/assessments', '/api/v1/gradebook/assessments/:id/marks'],
        ['POST /api/v1/gradebook/assessments/:id/marks'],
    ),
    summaryTrendStats,
};

export function family() {
    const i = exec.scenario.iterationInTest % students.length;
    const s = students[i];
    const p = { headers: headers(s.cookie, studentIp(i)) };
    // The SPA boots (session, profile, role, entitlements), then fires the dashboard queries together.
    batch([
        ['/api/auth/get-session', '/api/auth/get-session'],
        ['/api/v1/auth/me', '/api/v1/auth/me'],
    ], p);
    batch([
        ['/api/v1/auth/me/institution-role', '/api/v1/auth/me/institution-role'],
        ['/api/v1/entitlements/me', '/api/v1/entitlements/me'],
        ['/api/v1/auth/me/student', '/api/v1/auth/me/student'],
    ], p);
    batch([
        ['/api/v1/auth/me/attendance', '/api/v1/auth/me/attendance'],
        ['/api/v1/auth/me/timetable/today', '/api/v1/auth/me/timetable/today'],
        ['/api/v1/auth/me/notices', '/api/v1/auth/me/notices?limit=5'],
        ['/api/v1/auth/me/transport', '/api/v1/auth/me/transport'],
        ['/api/v1/auth/me/hostel', '/api/v1/auth/me/hostel'],
        ['/api/v1/auth/me/documents', '/api/v1/auth/me/documents'],
        ['/api/v1/payments/student/:studentId', `/api/v1/payments/student/${s.studentId}`],
        ['/api/v1/gradebook/report-card', `/api/v1/gradebook/report-card?sectionId=${s.sectionId}&studentId=${s.studentId}`],
    ], p);
}

export function teacherViews() {
    const t = teachers[exec.scenario.iterationInTest % teachers.length];
    const p = { headers: headers(t.cookie, STAFF_IP) };
    req('GET', '/api/v1/gradebook/assessments', `/api/v1/gradebook/assessments?sectionId=${t.sectionId}`, p);
    const id = t.assessmentIds[exec.scenario.iterationInTest % t.assessmentIds.length];
    req('GET', '/api/v1/gradebook/assessments/:id/marks', `/api/v1/gradebook/assessments/${id}/marks`, p);
}

export function markSave() {
    const n = exec.scenario.iterationInTest;
    const t = teachers[n % teachers.length];
    const id = t.assessmentIds[(n >> 3) % t.assessmentIds.length];
    const marks = t.studentIds.map((studentId, k) => ({ studentId, marksObtained: 8 + ((n + k) % 12) }));
    req('POST', '/api/v1/gradebook/assessments/:id/marks', `/api/v1/gradebook/assessments/${id}/marks`,
        { headers: headers(t.cookie, STAFF_IP, { 'Content-Type': 'application/json' }) }, JSON.stringify({ marks }));
}

export const handleSummary = summary('result-day');
