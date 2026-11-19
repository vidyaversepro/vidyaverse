// Fee-deadline day: families check what they owe and pay; payments arrive by gateway
// webhook; the accounts office watches collections.
// Normal peak (2,000 students, 40 % paying on the last day, a quarter of them in the
// busiest hour): 0.06 payments/s, 0.3 dues checks/s, accounts office 0.05 views/s.
// Needs the backend started with RAZORPAY_WEBHOOK_SECRET = the WEBHOOK_SECRET below.
import crypto from 'k6/crypto';
import exec from 'k6/execution';
import { students, accountants, unpaidInvoices, studentIp, STAFF_IP, freshIp, headers, req, batch, rate, thresholds, summary, summaryTrendStats } from './lib.js';

const WEBHOOK_SECRET = __ENV.WEBHOOK_SECRET || 'load-test-webhook-secret';

export const options = {
    scenarios: {
        ...rate('dues_checks', 0.3, 'duesCheck'),
        ...rate('payments', 0.06, 'payment', 50),
        ...rate('accounts_office', 0.05, 'accountsOffice', 50),
    },
    thresholds: thresholds(
        ['/api/auth/get-session', '/api/v1/auth/me/student', '/api/v1/payments/student/:studentId',
            '/api/v1/payments/summary', '/api/v1/payments/invoices', '/api/v1/fees-advanced/defaulters'],
        ['POST /api/v1/payments/webhooks/razorpay'],
    ),
    summaryTrendStats,
};

export function duesCheck() {
    const i = exec.scenario.iterationInTest % students.length;
    const s = students[i];
    const p = { headers: headers(s.cookie, studentIp(i)) };
    batch([
        ['/api/auth/get-session', '/api/auth/get-session'],
        ['/api/v1/auth/me/student', '/api/v1/auth/me/student'],
        ['/api/v1/payments/student/:studentId', `/api/v1/payments/student/${s.studentId}`],
    ], p);
}

export function payment() {
    const n = exec.scenario.iterationInTest;
    if (n >= unpaidInvoices.length) return;
    const inv = unpaidInvoices[n];
    const body = JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: `pay_load_${Date.now()}_${n}`, order_id: `order_load_${n}`, amount: inv.amount, method: 'upi', notes: { invoice_id: inv.id } } } },
    });
    const res = req('POST', '/api/v1/payments/webhooks/razorpay', '/api/v1/payments/webhooks/razorpay', {
        headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': crypto.hmac('sha256', WEBHOOK_SECRET, body, 'hex'), 'X-Forwarded-For': freshIp(n % 60000) },
    }, body);
    if (res.status === 200 && !String(res.body).includes('"ok"')) console.warn(`webhook ${n}: ${res.body}`);
}

export function accountsOffice() {
    const a = accountants[exec.scenario.iterationInTest % accountants.length];
    const p = { headers: headers(a.cookie, STAFF_IP) };
    req('GET', '/api/v1/payments/summary', '/api/v1/payments/summary', p);
    req('GET', '/api/v1/payments/invoices', '/api/v1/payments/invoices?status=unpaid', p);
    req('GET', '/api/v1/fees-advanced/defaulters', '/api/v1/fees-advanced/defaulters', p);
}

export const handleSummary = summary('fee-deadline');
