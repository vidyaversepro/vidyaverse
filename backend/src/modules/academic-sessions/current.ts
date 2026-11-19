/**
 * The year string new rows get when the caller names none: the current
 * session's name, else the school's academicYear, else the April-to-March year
 * we are in now. Replaces the fixed "2025-2026" / "2023-2024" defaults.
 */
import { prisma } from '../../config/database.js';
import { sessionName } from './years.js';

export async function currentAcademicYear(institutionId: string, now = new Date()): Promise<string> {
    const current = await prisma.academicSession.findFirst({ where: { institutionId, isCurrent: true }, select: { name: true } });
    if (current) return current.name;
    const inst = await prisma.institution.findUnique({ where: { id: institutionId }, select: { academicYear: true } });
    if (inst?.academicYear?.trim()) return inst.academicYear.trim();
    const y = now.getUTCFullYear();
    return sessionName(now.getUTCMonth() >= 3 ? y : y - 1);
}
