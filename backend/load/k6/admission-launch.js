// Admission launch: parents create accounts, the front office logs enquiries and
// works the pipeline. (There is no public admission form yet: enquiries are entered
// by staff. Re-run this when Admissions 2.0 adds one.)
// Normal peak (300 enquiries on day one, 30 % in the busiest hour): 0.025 enquiries/s,
// 0.05 parent sign-ups/s, front office 0.1 list views/s.
import exec from 'k6/execution';
import { frontOffice, STAFF_IP, freshIp, ORIGIN, headers, req, rate, thresholds, summary, summaryTrendStats } from './lib.js';

const RUN = Date.now().toString(36);

export const options = {
    scenarios: {
        ...rate('enquiries', 0.025, 'enquiry', 50),
        ...rate('sign_ups', 0.05, 'signUp', 50),
        ...rate('pipeline_views', 0.1, 'pipeline', 50),
    },
    thresholds: thresholds(
        ['/api/v1/admissions/enquiries', '/api/v1/admissions/stats', '/api/v1/reports/admissions-funnel'],
        ['POST /api/v1/admissions/enquiries', 'POST /api/auth/sign-up/email'],
    ),
    summaryTrendStats,
};

export function enquiry() {
    const n = exec.scenario.iterationInTest;
    const f = frontOffice[n % frontOffice.length];
    req('POST', '/api/v1/admissions/enquiries', '/api/v1/admissions/enquiries',
        { headers: headers(f.cookie, STAFF_IP, { 'Content-Type': 'application/json' }) },
        JSON.stringify({ studentName: `Walk-in ${RUN}-${n}`, guardianName: 'Guardian', phone: `97${String(10000000 + n)}`, classInterested: `Class ${(n % 12) + 1}`, source: 'walk_in' }));
}

export function signUp() {
    const n = exec.scenario.iterationInTest;
    req('POST', '/api/auth/sign-up/email', '/api/auth/sign-up/email',
        { headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Forwarded-For': freshIp(n % 60000) } },
        JSON.stringify({ email: `parent-${RUN}-${n}@signup.load.vidyaverse.test`, password: 'LoadTest-Passw0rd!', name: `Parent ${n}` }));
}

export function pipeline() {
    const n = exec.scenario.iterationInTest;
    const f = frontOffice[n % frontOffice.length];
    const p = { headers: headers(f.cookie, STAFF_IP) };
    req('GET', '/api/v1/admissions/enquiries', `/api/v1/admissions/enquiries${n % 2 ? '?status=new' : '?search=98'}`, p);
    req('GET', '/api/v1/admissions/stats', '/api/v1/admissions/stats', p);
    if (n % 5 === 0) req('GET', '/api/v1/reports/admissions-funnel', '/api/v1/reports/admissions-funnel', p);
}

export const handleSummary = summary('admission-launch');
