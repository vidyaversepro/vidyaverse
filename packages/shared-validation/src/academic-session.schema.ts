import { z } from 'zod';

/** A calendar date, YYYY-MM-DD. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const weekday = z.number().int().min(0).max(6); // 0 = Sunday

export const academicSessionStatusSchema = z.enum(['draft', 'active', 'closed', 'archived']);
export const academicTermKindSchema = z.enum(['term', 'semester', 'trimester', 'quarter']);
export const academicCalendarDayKindSchema = z.enum(['holiday', 'special_working', 'exam', 'event']);

const datesInOrder = <T extends { startDate?: string; endDate?: string }>(v: T) =>
    !v.startDate || !v.endDate || v.endDate > v.startDate;

export const academicSessionCreateSchema = z.object({
    /** Defaults to "2026-2027" from the start date. */
    name: z.string().trim().min(4).max(20).optional(),
    startDate: day,
    endDate: day,
    weeklyOffDays: z.array(weekday).max(6).default([0]),
    /** draft sessions are set up ahead of time; active ones take marks and fees. */
    status: z.enum(['draft', 'active']).default('draft'),
}).refine(datesInOrder, { message: 'endDate must be after startDate', path: ['endDate'] });

export const academicSessionUpdateSchema = z.object({
    name: z.string().trim().min(4).max(20).optional(),
    startDate: day.optional(),
    endDate: day.optional(),
    weeklyOffDays: z.array(weekday).max(6).optional(),
}).refine(datesInOrder, { message: 'endDate must be after startDate', path: ['endDate'] });

export const academicSessionReopenSchema = z.object({
    reason: z.string().trim().min(10, 'Say why the session is being reopened (10+ characters)').max(500),
});

export const academicTermsSchema = z.object({
    terms: z.array(z.object({
        name: z.string().trim().min(1).max(50),
        kind: academicTermKindSchema.default('term'),
        startDate: day,
        endDate: day,
    })).max(12),
});

export const academicCalendarDaysSchema = z.object({
    days: z.array(z.object({
        date: day,
        kind: academicCalendarDayKindSchema,
        title: z.string().trim().min(1).max(120),
    })).min(1).max(400),
});

export const academicCalendarQuerySchema = z.object({
    from: day.optional(),
    to: day.optional(),
    kind: academicCalendarDayKindSchema.optional(),
});

export const workingDaysQuerySchema = z.object({
    from: day.optional(),
    to: day.optional(),
});

export type AcademicSessionCreate = z.infer<typeof academicSessionCreateSchema>;
export type AcademicSessionUpdate = z.infer<typeof academicSessionUpdateSchema>;
export type AcademicTermsInput = z.infer<typeof academicTermsSchema>;
export type AcademicCalendarDaysInput = z.infer<typeof academicCalendarDaysSchema>;
