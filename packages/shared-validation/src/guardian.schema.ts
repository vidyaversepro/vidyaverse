import { z } from 'zod';

/** F4: a student's guardians (parent-portal and WhatsApp contacts). */
export const guardianRoleSchema = z.enum([
  'mother', 'father', 'grandparent_paternal', 'grandparent_maternal', 'uncle', 'aunt',
  'legal_guardian', 'hostel_warden', 'step_parent', 'sibling_adult', 'other',
]);

/** Indian mobile number: 10 digits, optionally with +91, 91 or 0 in front. */
const indianMobile = z.string().trim().refine(
  (v) => /^(?:\+?91|0)?[6-9]\d{9}$/.test(v.replace(/[\s-]/g, '')),
  'Enter a 10-digit Indian mobile number',
);

export const guardianAddSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).optional(),
  phone: indianMobile,
  role: guardianRoleSchema.default('other'),
  isPrimary: z.boolean().optional(),
});

export const guardianUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().max(100).nullable().optional(),
  role: guardianRoleSchema.optional(),
});

export const guardianLinkUpdateSchema = z.object({
  isPrimary: z.literal(true).optional(),
  notifyAttendance: z.boolean().optional(),
  notifyFees: z.boolean().optional(),
  notifyHomework: z.boolean().optional(),
  notifyExams: z.boolean().optional(),
  notifyTransport: z.boolean().optional(),
});

export type GuardianAddInput = z.infer<typeof guardianAddSchema>;
export type GuardianUpdateInput = z.infer<typeof guardianUpdateSchema>;
export type GuardianLinkUpdateInput = z.infer<typeof guardianLinkUpdateSchema>;
