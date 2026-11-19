/**
 * F1: every write that sets an academic year (or creates an invoice or CCE
 * assessment) also sets `academicSessionId`, in the same statement, so the
 * ~80 call sites that write `academicYear` strings need no change. Rows this
 * misses (raw SQL, an updateMany without an institution, nested writes) are
 * linked by the daily job (modules/academic-sessions/linker.ts).
 *
 * The lookups use the unextended client and only read or insert into
 * academic_sessions, so they are safe inside a caller's transaction.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { clearSessionCache, institutionYear, sessionIdForDate, sessionIdForYear, type SessionDb } from '../modules/academic-sessions/resolve.js';
import { logger } from '../utils/logger.js';

const YEAR_MODELS = new Set(['Student', 'ExamSchedule', 'CalculationEngine', 'FeeStructure', 'FeeConcession', 'FeeInstallmentPlan']);
const LINKED_MODELS = new Set([...YEAR_MODELS, 'FeeInvoice', 'CceAssessment', 'Institution']);

type Data = Record<string, unknown>;
const delegate = (base: PrismaClient, model: string) =>
    (base as unknown as Record<string, { findFirst(a: unknown): Promise<Record<string, unknown> | null> }>)[model[0].toLowerCase() + model.slice(1)];

/** Institution id named by create data, scalar or `institution: { connect: { id } }`. */
function institutionOf(data: Data): string | undefined {
    if (typeof data.institutionId === 'string') return data.institutionId;
    const rel = data.institution as { connect?: { id?: unknown } } | undefined;
    return typeof rel?.connect?.id === 'string' ? rel.connect.id : undefined;
}

/**
 * A student created without a year is in the school's current year. (The column
 * default is a fixed "2025-2026", which filed admissions, CSV imports and
 * enrollments under last year once a school moved on.)
 */
async function defaultStudentYear(base: PrismaClient, model: string, data: Data) {
    if (model !== 'Student' || data.academicYear !== undefined) return;
    const institutionId = institutionOf(data);
    if (!institutionId) return;
    const year = await institutionYear(base as unknown as SessionDb, institutionId);
    if (year) data.academicYear = year;
}

/** Puts the link on the data in whichever form (scalar or relation) the data uses. */
function setLink(data: Data, sessionId: string | null) {
    if (!sessionId || data.academicSessionId !== undefined || data.academicSession !== undefined) return;
    const checked = data.institutionId === undefined && data.institution !== undefined;
    if (checked) data.academicSession = { connect: { id: sessionId } };
    else data.academicSessionId = sessionId;
}

async function sessionFor(base: PrismaClient, model: string, data: Data, institutionId: string | undefined): Promise<string | null> {
    if (!institutionId) return null;
    const db = base as unknown as SessionDb;
    if (YEAR_MODELS.has(model)) {
        return typeof data.academicYear === 'string' ? sessionIdForYear(db, institutionId, data.academicYear) : null;
    }
    if (model === 'FeeInvoice') {
        const structureId = typeof data.feeStructureId === 'string' ? data.feeStructureId
            : (data.feeStructure as { connect?: { id?: string } } | undefined)?.connect?.id;
        if (structureId) {
            const fs = await base.feeStructure.findUnique({ where: { id: structureId }, select: { academicSessionId: true } });
            if (fs?.academicSessionId) return fs.academicSessionId;
        }
        return data.dueDate ? sessionIdForDate(db, institutionId, data.dueDate as Date | string) : null;
    }
    if (model === 'CceAssessment') {
        return sessionIdForDate(db, institutionId, (data.conductedOn as Date | string | undefined) ?? new Date());
    }
    return null;
}

/** Does this update change what the row's session should be? */
function updateTouches(model: string, data: Data): boolean {
    if (YEAR_MODELS.has(model) || model === 'Institution') return typeof data.academicYear === 'string';
    if (model === 'FeeInvoice') return 'feeStructureId' in data || 'dueDate' in data;
    return false; // a CCE assessment keeps the session it was created in
}

export function academicSessionLink(base: PrismaClient) {
    return Prisma.defineExtension({
        name: 'academic-session-link',
        query: {
            $allModels: {
                async $allOperations({ model, operation, args, query }) {
                    if (!model || !LINKED_MODELS.has(model)) return query(args);
                    try {
                        await link(base, model, operation, args as Record<string, unknown>);
                    } catch (err) {
                        // Never fail the caller's write over the link; the daily job retries.
                        logger.warn({ err, model, operation }, '[academic-sessions] could not link row');
                    }
                    return query(args);
                },
            },
        },
    });
}

async function link(base: PrismaClient, model: string, operation: string, args: Record<string, unknown>) {
    if (model === 'Institution') {
        // A school moving to a new year gets that session (created if needed, under
        // the school's own spelling). Marking it current is left to the sessions
        // service and the linker: an UPDATE here could wait on the caller's
        // transaction, which may be the one setting the current session.
        if (operation === 'update' && typeof (args.data as Data | undefined)?.academicYear === 'string') {
            const id = (args.where as { id?: string } | undefined)?.id;
            clearSessionCache(); // the school's year (institutionYear) is changing
            if (id) await sessionIdForYear(base as unknown as SessionDb, id, (args.data as Data).academicYear as string, { keepSpelling: true });
        }
        return;
    }
    switch (operation) {
        case 'create': {
            const data = args.data as Data;
            await defaultStudentYear(base, model, data);
            setLink(data, await sessionFor(base, model, data, institutionOf(data)));
            return;
        }
        case 'createMany':
        case 'createManyAndReturn': {
            const rows = (Array.isArray(args.data) ? args.data : [args.data]) as Data[];
            for (const row of rows) {
                await defaultStudentYear(base, model, row);
                setLink(row, await sessionFor(base, model, row, institutionOf(row)));
            }
            return;
        }
        case 'upsert': {
            const create = args.create as Data;
            await defaultStudentYear(base, model, create);
            setLink(create, await sessionFor(base, model, create, institutionOf(create)));
            const update = args.update as Data;
            if (update && updateTouches(model, update)) {
                const sid = await sessionFor(base, model, { ...create, ...update }, institutionOf(create));
                if (sid) update.academicSessionId = sid;
            }
            return;
        }
        case 'update': {
            const data = args.data as Data;
            if (!data || !updateTouches(model, data) || data.academicSessionId !== undefined) return;
            const select = model === 'FeeInvoice'
                ? { institutionId: true, feeStructureId: true, dueDate: true }
                : { institutionId: true };
            const row = await delegate(base, model).findFirst({ where: args.where, select });
            const sid = await sessionFor(base, model, { ...(row ?? {}), ...data }, row?.institutionId as string | undefined);
            if (sid) data.academicSessionId = sid;
            return;
        }
        case 'updateMany': {
            const data = args.data as Data;
            const institutionId = (args.where as Data | undefined)?.institutionId;
            if (!data || !updateTouches(model, data) || data.academicSessionId !== undefined || typeof institutionId !== 'string') return;
            const sid = await sessionFor(base, model, data, institutionId);
            if (sid) data.academicSessionId = sid;
            return;
        }
        default:
    }
}
