/**
 * Readiness: can this instance serve real requests right now?
 *
 * `/health` only proves the process answers (Docker restarts the container on
 * it, so it must not depend on the database: a database blip would otherwise
 * restart every replica at once). `/health/ready` checks the dependencies every
 * request needs, so the uptime monitor alerts when the app is up but useless.
 *
 * The body says only which check failed and how long each took, never an
 * error message or a host name: the route is public.
 */
export interface DependencyCheck {
    name: string;
    run: () => Promise<unknown>;
}

export interface CheckResult {
    ok: boolean;
    ms: number;
}

export interface ReadinessReport {
    status: 'ok' | 'fail';
    checks: Record<string, CheckResult>;
}

export const CHECK_TIMEOUT_MS = 2000;

async function timed(check: DependencyCheck, timeoutMs: number): Promise<CheckResult> {
    const started = performance.now();
    let timer: NodeJS.Timeout | undefined;
    try {
        await Promise.race([
            check.run(),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
            }),
        ]);
        return { ok: true, ms: Math.round(performance.now() - started) };
    } catch {
        return { ok: false, ms: Math.round(performance.now() - started) };
    } finally {
        clearTimeout(timer);
    }
}

/** Runs every check in parallel; one failure makes the whole report fail. */
export async function checkReadiness(
    checks: DependencyCheck[],
    timeoutMs = CHECK_TIMEOUT_MS,
): Promise<ReadinessReport> {
    const results = await Promise.all(checks.map((c) => timed(c, timeoutMs)));
    const report: ReadinessReport = { status: 'ok', checks: {} };
    checks.forEach((c, i) => {
        report.checks[c.name] = results[i];
        if (!results[i].ok) report.status = 'fail';
    });
    return report;
}
