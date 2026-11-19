// Shared helpers for the H8 load tests. See docs/ops/LOAD-TESTS.md.
import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';

export const BASE = __ENV.BASE_URL || 'http://host.docker.internal:3002';
export const ORIGIN = __ENV.ORIGIN || 'http://localhost:5173';
/** Traffic multiple of "normal peak" (the roadmap target is 10×). */
export const MULT = Number(__ENV.MULT || 10);
export const HOLD = __ENV.HOLD || '3m';

// Students without a bus or hostel get 404 from /me/transport and /me/hostel: an answer, not a failure.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }, 404));

const FIXTURES = '../.data/fixtures.json';
const load = (key) => new SharedArray(key, () => JSON.parse(open(FIXTURES))[key]);
export const students = load('students');
export const teachers = load('teachers');
export const accountants = load('accountants');
export const frontOffice = load('frontOffice');
export const unpaidInvoices = load('unpaidInvoices');
export const institutionId = new SharedArray('inst', () => [JSON.parse(open(FIXTURES)).institutionId])[0];

/** Each family on its own address; the school's staff share one NAT address, as in real schools. */
export const studentIp = (i) => `10.1.${(i >> 8) & 255}.${i & 255}`;
export const STAFF_IP = '10.9.0.1';
export const freshIp = (n) => `10.200.${(n >> 8) & 255}.${n & 255}`;

/** Normal-peak rate (per second) × MULT, ramped up over 30 s and held. */
export function rate(name, perSecondAtNormalPeak, exec, maxVUs = 200) {
    const target = Math.max(1, Math.round(perSecondAtNormalPeak * MULT * 60));
    return {
        [name]: {
            executor: 'ramping-arrival-rate',
            exec,
            startRate: 0,
            timeUnit: '1m',
            preAllocatedVUs: Math.min(maxVUs, 20),
            maxVUs,
            stages: [{ target, duration: '30s' }, { target, duration: HOLD }],
        },
    };
}

export function headers(cookie, ip, extra = {}) {
    return { Cookie: cookie, 'X-Forwarded-For': ip, 'x-institution-id': institutionId, ...extra };
}

/** A GET or POST tagged with its route pattern, so results come out per route. */
export function req(method, route, url, params, body) {
    const tags = { name: `${method} ${route}`, kind: method === 'GET' ? 'read' : 'write' };
    const res = http.request(method, `${BASE}${url}`, body ?? null, { ...params, tags: { ...tags, ...(params.tags || {}) } });
    check(res, { [`${method} ${route} ok`]: (r) => r.status < 400 || r.status === 404 }, tags);
    return res;
}

/** Several GETs fired together, like the SPA's parallel queries. */
export function batch(list, params) {
    const responses = http.batch(list.map(([route, url]) => ({
        method: 'GET',
        url: `${BASE}${url}`,
        params: { ...params, tags: { name: `GET ${route}`, kind: 'read' } },
    })));
    responses.forEach((r, i) => check(r, { [`GET ${list[i][0]} ok`]: (x) => x.status < 400 || x.status === 404 }, { kind: 'read' }));
    return responses;
}

/** Per-route P95 thresholds: reads 400 ms, writes 1 s (docs/ops/OBSERVABILITY.md §2). */
export function thresholds(reads, writes) {
    const t = {
        'http_req_failed{kind:read}': ['rate<0.01'],
        'http_req_failed{kind:write}': ['rate<0.01'],
        'http_req_duration{kind:read}': ['p(95)<400'],
        checks: ['rate>0.99'],
    };
    for (const r of reads) t[`http_req_duration{name:GET ${r}}`] = ['p(95)<400'];
    for (const w of writes) t[`http_req_duration{name:${w}}`] = ['p(95)<1000'];
    return t;
}

export const summaryTrendStats = ['med', 'p(95)', 'p(99)', 'max', 'count'];

/** Compact per-route table on stdout plus the full JSON for the docs. */
export function summary(scenario) {
    return (data) => {
        const rows = [];
        for (const [key, m] of Object.entries(data.metrics)) {
            const match = key.match(/^http_req_duration\{name:(.+)\}$/);
            if (!match) continue;
            const v = m.values;
            const ok = Object.values(m.thresholds || {}).every((x) => x.ok);
            rows.push([match[1], v.count, v.med, v['p(95)'], v['p(99)'], v.max, ok ? 'pass' : 'FAIL']);
        }
        rows.sort((a, b) => b[3] - a[3]);
        const fmt = (n) => (typeof n === 'number' ? n.toFixed(0).padStart(7) : String(n).padStart(7));
        const lines = [
            `\n${scenario} at ${MULT}× normal peak (hold ${HOLD})`,
            `${'route'.padEnd(58)}${'count'.padStart(7)}${'p50'.padStart(7)}${'p95'.padStart(7)}${'p99'.padStart(7)}${'max'.padStart(7)}  P95 target`,
            ...rows.map((r) => `${r[0].padEnd(58)}${fmt(r[1])}${fmt(r[2])}${fmt(r[3])}${fmt(r[4])}${fmt(r[5])}  ${r[6]}`),
        ];
        const m = data.metrics;
        const pct = (x) => (x ? (x.values.rate * 100).toFixed(2) : '0.00');
        lines.push(
            `requests ${m.http_reqs.values.count} (${m.http_reqs.values.rate.toFixed(1)}/s), ` +
            `failed ${pct(m.http_req_failed)} %, checks ${pct(m.checks)} %, ` +
            `dropped iterations ${m.dropped_iterations ? m.dropped_iterations.values.count : 0}\n`,
        );
        return {
            stdout: lines.join('\n'),
            [`../.data/results/${scenario}-${MULT}x.json`]: JSON.stringify(data, null, 1),
        };
    };
}
