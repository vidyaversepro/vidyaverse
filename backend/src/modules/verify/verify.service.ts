/**
 * Public verification of a document's signed QR (P1-12; signing in
 * lib/document-signing.ts).
 *
 * A valid signature only proves Vidyaverse issued the reference. What the
 * verifier sees comes from the database, so a printout whose name, marks or
 * dates were edited does not match what is shown here; a cancelled TC or a
 * revoked ID card reports as such even though its QR still scans.
 *
 * Disclosure is limited to what the document itself already prints. The
 * holder's photo is returned only for hall tickets and ID cards, where the
 * person checking (an exam-centre invigilator, a gatekeeper) needs to compare
 * it with the person standing in front of them.
 */
import { prisma } from '../../config/database.js';
import { verifyDocumentToken, type DocumentType } from '../../lib/document-signing.js';

export type VerifyOutcome =
    | { valid: true; document: VerifiedDocument }
    | { valid: false; reason: 'not_genuine' | 'not_found' | 'not_issued' | 'revoked' | 'expired' | 'suspended'; message: string; document?: VerifiedDocument };

export interface VerifiedDocument {
    type: DocumentType;
    number: string | null;
    title: string;
    holder: { name: string; photoUrl?: string | null };
    institution: { name: string };
    issuedOn: Date | null;
    status: string;
    details: Record<string, string | number | null>;
}

const MESSAGES: Record<Exclude<VerifyOutcome, { valid: true }>['reason'], string> = {
    not_genuine: 'This QR code was not issued by Vidyaverse. The document may be forged.',
    not_found: 'This document no longer exists in the issuing institution\'s records.',
    not_issued: 'This document was prepared but never issued.',
    revoked: 'This document has been cancelled by the issuing institution.',
    expired: 'This document has expired.',
    suspended: 'This document is currently suspended.',
};

function fail(reason: Exclude<VerifyOutcome, { valid: true }>['reason'], document?: VerifiedDocument): VerifyOutcome {
    return { valid: false, reason, message: MESSAGES[reason], ...(document ? { document } : {}) };
}

const student = { select: { name: true } } as const;
const studentWithPhoto = { select: { name: true, photoUrl: true } } as const;
const institution = { select: { name: true } } as const;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Returns the outcome plus the owning institution id (for scoping the photo's
 * signed URL), which the route does not pass on to the caller.
 */
export async function verifyDocument(token: string): Promise<{ outcome: VerifyOutcome; institutionId?: string }> {
    const ref = verifyDocumentToken(token);
    if (!ref) return { outcome: fail('not_genuine') };
    const id = ref.recordId;
    const now = new Date();

    switch (ref.type) {
        case 'certificate': {
            const c = await prisma.certificate.findUnique({ where: { id }, select: { institutionId: true, certificateNumber: true, title: true, certificateType: true, issueDate: true, status: true, student, institution } });
            if (!c) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = { type: ref.type, number: c.certificateNumber, title: c.title, holder: { name: c.student.name }, institution: c.institution, issuedOn: c.issueDate, status: c.status, details: { kind: c.certificateType } };
            return { institutionId: c.institutionId, outcome: c.status === 'draft' ? fail('not_issued') : { valid: true, document: doc } };
        }
        case 'transfer_certificate': {
            const t = await prisma.transferCertificate.findUnique({ where: { id }, select: { institutionId: true, tcSerialNumber: true, admissionDate: true, leavingDate: true, lastClassStudied: true, conductRemarks: true, issuedAt: true, duplicateIssued: true, status: true, student, institution } });
            if (!t) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = {
                type: ref.type, number: t.tcSerialNumber, title: t.duplicateIssued ? 'Transfer Certificate (duplicate)' : 'Transfer Certificate',
                holder: { name: t.student.name }, institution: t.institution, issuedOn: t.issuedAt, status: t.status,
                details: { lastClassStudied: t.lastClassStudied, admissionDate: t.admissionDate.toISOString().slice(0, 10), leavingDate: t.leavingDate.toISOString().slice(0, 10), conduct: t.conductRemarks },
            };
            if (t.status === 'cancelled') return { institutionId: t.institutionId, outcome: fail('revoked', doc) };
            if (t.status !== 'issued') return { institutionId: t.institutionId, outcome: fail('not_issued') };
            return { institutionId: t.institutionId, outcome: { valid: true, document: doc } };
        }
        case 'marksheet': {
            const m = await prisma.marksheet.findUnique({ where: { id }, select: { institutionId: true, totalPercentage: true, cgpa: true, grade: true, status: true, publishedAt: true, createdAt: true, examSchedule: { select: { examName: true, academicYear: true } }, student, institution } });
            if (!m) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = {
                type: ref.type, number: null, title: `Marksheet — ${m.examSchedule.examName}`, holder: { name: m.student.name }, institution: m.institution,
                issuedOn: m.publishedAt ?? m.createdAt, status: m.status,
                details: { exam: m.examSchedule.examName, academicYear: m.examSchedule.academicYear, percentage: num(m.totalPercentage), cgpa: num(m.cgpa), grade: m.grade },
            };
            return { institutionId: m.institutionId, outcome: m.status === 'draft' ? fail('not_issued') : { valid: true, document: doc } };
        }
        case 'hall_ticket': {
            const h = await prisma.hallTicket.findUnique({ where: { id }, select: { institutionId: true, hallTicketNumber: true, rollNumberForExam: true, examCenter: true, seatNumber: true, status: true, createdAt: true, examSchedule: { select: { examName: true, startDate: true, endDate: true } }, student: studentWithPhoto, institution } });
            if (!h) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = {
                type: ref.type, number: h.hallTicketNumber, title: `Hall Ticket — ${h.examSchedule.examName}`, holder: { name: h.student.name, photoUrl: h.student.photoUrl },
                institution: h.institution, issuedOn: h.createdAt, status: h.status,
                details: { exam: h.examSchedule.examName, rollNumber: h.rollNumberForExam, centre: h.examCenter, seat: h.seatNumber, from: h.examSchedule.startDate.toISOString().slice(0, 10), to: h.examSchedule.endDate.toISOString().slice(0, 10) },
            };
            return { institutionId: h.institutionId, outcome: { valid: true, document: doc } };
        }
        case 'id_card': {
            const c = await prisma.idCard.findUnique({ where: { id }, select: { institutionId: true, cardNumber: true, validUntil: true, issuedAt: true, createdAt: true, status: true, student: studentWithPhoto, institution } });
            if (!c) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = {
                type: ref.type, number: c.cardNumber, title: 'Student ID Card', holder: { name: c.student.name, photoUrl: c.student.photoUrl },
                institution: c.institution, issuedOn: c.issuedAt ?? c.createdAt, status: c.status,
                details: { validUntil: c.validUntil ? c.validUntil.toISOString().slice(0, 10) : null },
            };
            if (c.status === 'cancelled') return { institutionId: c.institutionId, outcome: fail('revoked', doc) };
            if (c.validUntil && c.validUntil < now) return { institutionId: c.institutionId, outcome: fail('expired', doc) };
            return { institutionId: c.institutionId, outcome: { valid: true, document: doc } };
        }
        case 'library_card': {
            const l = await prisma.libraryCard.findUnique({ where: { id }, select: { institutionId: true, libraryCardNumber: true, issueDate: true, expiryDate: true, status: true, student, institution } });
            if (!l) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = {
                type: ref.type, number: l.libraryCardNumber, title: 'Library Card', holder: { name: l.student.name }, institution: l.institution,
                issuedOn: l.issueDate, status: l.status, details: { validUntil: l.expiryDate.toISOString().slice(0, 10) },
            };
            if (l.status === 'cancelled') return { institutionId: l.institutionId, outcome: fail('revoked', doc) };
            if (l.status === 'suspended') return { institutionId: l.institutionId, outcome: fail('suspended', doc) };
            if (l.status === 'expired' || l.expiryDate < now) return { institutionId: l.institutionId, outcome: fail('expired', doc) };
            return { institutionId: l.institutionId, outcome: { valid: true, document: doc } };
        }
        case 'visiting_card': {
            const v = await prisma.visitingCard.findUnique({ where: { id }, select: { institutionId: true, cardNumber: true, designation: true, issuedAt: true, createdAt: true, status: true, student: { select: { name: true } }, user: { select: { name: true } }, institution } });
            if (!v) return { outcome: fail('not_found') };
            const doc: VerifiedDocument = {
                type: ref.type, number: v.cardNumber, title: 'Visiting Card', holder: { name: v.student?.name ?? v.user?.name ?? '' }, institution: v.institution,
                issuedOn: v.issuedAt ?? v.createdAt, status: v.status, details: { designation: v.designation ?? (v.student ? 'Student' : null) },
            };
            if (v.status === 'cancelled') return { institutionId: v.institutionId, outcome: fail('revoked', doc) };
            if (v.status === 'draft') return { institutionId: v.institutionId, outcome: fail('not_issued') };
            return { institutionId: v.institutionId, outcome: { valid: true, document: doc } };
        }
    }
}
