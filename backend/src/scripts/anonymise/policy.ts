/**
 * What the staging anonymiser does to every text and JSON column (H5).
 *
 * Fail-closed: a column that is neither scrubbed nor listed as kept stops the
 * anonymiser, and tests/unit/anonymise-policy.test.ts fails, so a new column
 * cannot reach staging unreviewed. Foreign keys and primary keys are not
 * listed; other columns named `...Id` (gateway and message ids) are kept
 * unless scrubbed here.
 *
 * Strategies:
 *   person / firstName / lastName  fake Indian name, stable per row
 *   email                          user-<hash>@staging.invalid
 *   phone                          unique fake 10-digit mobile
 *   address                        fake street address
 *   redact                         "[redacted]" where there was a value
 *   clear                          NULL, or empty ('' / {} / []) when required
 *   random                         new random token (unique, unusable)
 *   password                       the staging password (credential logins)
 */
import { fullDatamodel } from '../../lib/schema-meta.js';

export type Strategy = 'person' | 'firstName' | 'lastName' | 'email' | 'phone' | 'address' | 'redact' | 'clear' | 'random' | 'password';

interface ModelPolicy {
    scrub?: Record<string, Strategy>;
    keep?: string[];
}

/** Emptied completely: sessions, keys, secrets, and queues that would message real people. */
export const TRUNCATE = [
    'Session', 'Verification', 'Jwks', 'TwoFactor', 'OauthAccessToken', 'OauthConsent',
    'Outbox', 'DigestQueue', 'EmailSuppression',
];

export const POLICY: Record<string, ModelPolicy> = {
    Institution: {
        scrub: {
            address: 'address', contactEmail: 'email', contactPhone: 'phone', signatureUrl: 'clear',
            // Staging must never send WhatsApp or take payments as the real school.
            whatsappPhoneNumberId: 'clear', whatsappWabaId: 'clear', razorpayAccountId: 'clear',
        },
        keep: ['name', 'code', 'academicYear', 'logoUrl', 'darkLogoUrl', 'signatureTitle', 'sealUrl', 'enabledFields', 'customFields', 'enabledServices', 'featureOverrides', 'moduleConfig'],
    },
    InstitutionCurriculumScope: { keep: ['createdBy'] },
    ChatConversation: { scrub: { name: 'redact' } },
    ChatMessage: { scrub: { content: 'redact', metadata: 'clear' } },
    CallSession: { scrub: { participants: 'clear' }, keep: ['livekitRoomName', 'type'] },
    InstitutionAuthority: { scrub: { name: 'person', email: 'email', phone: 'phone', signatureUrl: 'clear' }, keep: ['designation'] },
    Branch: { scrub: { address: 'address', contactEmail: 'email', contactPhone: 'phone' }, keep: ['name', 'code'] },
    User: {
        scrub: {
            email: 'email', name: 'person', phone: 'phone', image: 'clear', passwordHash: 'clear',
            emailVerificationToken: 'clear', passwordResetToken: 'clear', twoFactorSecret: 'clear',
            lastLoginIp: 'clear', alternateEmails: 'clear', externalSubjects: 'clear',
        },
        // Teaching medium ("hi", "en"): a preference code, not personal data.
        keep: ['preferredMedium'],
    },
    // Curriculum stream codes ("CBSE_SCI_PCM") shared with the taxonomy.
    LearnerGoal: { keep: ['combinationCode'] },
    AdminInvitation: { scrub: { email: 'email', token: 'random' } },
    UserInstitutionRole: { keep: ['assignedClasses', 'assignedSections'] },
    Class: { keep: ['name'] },
    Stream: { keep: ['name', 'description', 'combinationCode'] },
    Section: { keep: ['name'] },
    AdmissionSlot: { scrub: { token: 'random' } },
    Student: {
        scrub: {
            name: 'person', fatherName: 'person', motherName: 'person', guardianName: 'person', consentGivenBy: 'person',
            guardianPhone: 'phone', contact: 'phone', parentEmail: 'email', address: 'address', previousSchool: 'redact',
            aadharNumber: 'clear', aadhaarCiphertext: 'clear', aadhaarHash: 'clear', aadhaarLast4: 'clear',
            caste: 'clear', religion: 'clear', bloodGroup: 'clear', medicalNotes: 'redact',
            photoUrl: 'clear', thumbUrl: 'clear', photoHash: 'clear', photoMetadata: 'clear',
            studentSignatureUrl: 'clear', parentSignatureUrl: 'clear', customData: 'clear',
        },
        keep: ['admissionNumber', 'academicYear', 'guardianRelation', 'city', 'state', 'pincode', 'transportMode', 'rollNumber'],
    },
    Template: { keep: ['name', 'content', 'cssStyles', 'thumbnailUrl', 'description'] },
    IdCard: {
        scrub: { qrCodeData: 'clear', cardFrontUrl: 'clear', cardBackUrl: 'clear', pdfUrl: 'clear', pdfObjectPath: 'clear', cardFrontObjectPath: 'clear', cardBackObjectPath: 'clear' },
        keep: ['cardNumber', 'barcodeData'],
    },
    VisitingCard: {
        scrub: { email: 'email', phone: 'phone', website: 'clear', linkedinUrl: 'clear', frontPdfUrl: 'clear', backPdfUrl: 'clear', thumbnailUrl: 'clear', qrCodeData: 'clear' },
        keep: ['cardNumber', 'designation', 'department'],
    },
    GroupPhoto: {
        scrub: { photographer: 'person', photoUrl: 'clear', thumbnailUrl: 'clear', rawGroupPhotoUrl: 'clear', processedGroupPhotoUrl: 'clear', perceptualHash: 'clear', metadata: 'clear' },
        keep: ['name', 'eventName', 'description', 'photoSessionName', 'location', 'status'],
    },
    GroupPhotoExtraction: {
        scrub: { boundingBox: 'clear', faceHash: 'clear', manualLabel: 'person', individualPhotoUrl: 'clear', enhancedPhotoUrl: 'clear', framedPhotoUrl: 'clear', yearbookFormatUrl: 'clear' },
    },
    Certificate: {
        scrub: { achievementDetails: 'redact', verificationQrCode: 'clear', verificationUrl: 'clear', digitalSignatureUrl: 'clear', pdfUrl: 'clear' },
        keep: ['certificateNumber', 'title', 'description', 'awardedForPeriod'],
    },
    ExamSchedule: { keep: ['examName', 'academicYear', 'instructions'] },
    ExamSubject: { keep: ['subjectName', 'subjectCode', 'venue'] },
    HallTicket: { scrub: { qrCodeData: 'clear', pdfUrl: 'clear' }, keep: ['hallTicketNumber', 'rollNumberForExam', 'examCenter', 'seatNumber', 'barcodeData'] },
    CalculationEngine: { keep: ['academicYear', 'cgpaFormula', 'percentageFormula', 'percentileFormula', 'gradeScale', 'graceMarksRules'] },
    Subject: { keep: ['subjectName', 'subjectCode'] },
    Mark: { keep: ['grade', 'enteredBy', 'approvedBy'] },
    Marksheet: { scrub: { pdfUrl: 'clear', digitalSignatureUrl: 'clear' }, keep: ['grade'] },
    LibraryCard: { scrub: { qrCodeData: 'clear', pdfUrl: 'clear' }, keep: ['libraryCardNumber', 'barcodeData'] },
    TransferCertificate: {
        scrub: { reasonForLeaving: 'redact', characterRemarks: 'redact', principalSignatureUrl: 'clear', sealUrl: 'clear', pdfUrl: 'clear' },
        keep: ['tcSerialNumber', 'lastClassStudied', 'issuedBy'],
    },
    Approval: { scrub: { reviewNotes: 'redact' } },
    AttendanceLog: { scrub: { notes: 'redact' }, keep: ['scannerLocation'] },
    JobExecution: { scrub: { errorMessage: 'redact', errorStack: 'redact', resultData: 'clear' }, keep: ['initiatedBy'] },
    AuditLog: { scrub: { changes: 'clear', ipAddress: 'clear', userAgent: 'clear' }, keep: ['action', 'entityType'] },
    ImageCache: { scrub: { perceptualHash: 'clear', issues: 'clear' } },
    SystemConfig: { scrub: { configValue: 'redact' }, keep: ['configKey', 'description'] },
    Portfolio: { scrub: { bio: 'redact' }, keep: ['title', 'slug', 'themeConfig', 'customDomain'] },
    PortfolioSection: { scrub: { content: 'clear' }, keep: ['title'] },
    Notification: { scrub: { message: 'redact', metadata: 'clear' }, keep: ['title', 'actionUrl'] },
    NotificationTemplate: { keep: ['name', 'subject', 'content', 'variables'] },
    NotificationLog: { scrub: { recipient: 'redact', recipientName: 'person', content: 'redact', errorMessage: 'redact', metadata: 'clear' }, keep: ['subject', 'priority'] },
    ApprovalWorkflow: { keep: ['name', 'type', 'description', 'steps'] },
    ApprovalRequest: { scrub: { description: 'redact', metadata: 'clear' }, keep: ['type', 'title', 'entityType'] },
    ApprovalStep: { scrub: { comments: 'redact' }, keep: ['name', 'approverRole', 'conditions'] },
    AttendanceSession: { scrub: { notes: 'redact' }, keep: ['startTime', 'endTime', 'location'] },
    AttendanceRecord: { scrub: { remarks: 'redact' }, keep: ['arrivalTime', 'checkInMethod'] },
    StudentOnboardingToken: { scrub: { token: 'random', usedByIp: 'clear' } },
    VisionariumIssue: { keep: ['issueCode', 'coverImageUrl', 'titleEnglish', 'titleHindi'] },
    VisionariumArticle: { keep: ['title', 'slug', 'body', 'summary'] },
    VisionariumTestSeries: { keep: ['title', 'description', 'metadata'] },
    VisionariumTestAttempt: { scrub: { responseData: 'clear' } },
    VisionariumSubmission: { scrub: { body: 'redact', contentUrl: 'clear' }, keep: ['title'] },
    SocialRelationship: { keep: ['sinceAcademicYear'] },
    SocialSaathiLink: { scrub: { message: 'redact' } },
    SocialPost: { scrub: { title: 'redact', body: 'redact', mediaUrl: 'clear' } },
    SocialComment: { scrub: { body: 'redact' } },
    TwoFactor: { scrub: { secret: 'clear', backupCodes: 'clear' } },
    Session: { scrub: { token: 'random', ipAddress: 'clear', userAgent: 'clear' } },
    Account: { scrub: { accessToken: 'clear', refreshToken: 'clear', idToken: 'clear', password: 'password' }, keep: ['scope', 'accountId', 'providerId'] },
    Verification: { scrub: { identifier: 'random', value: 'random' } },
    OauthApplication: { scrub: { clientSecret: 'random' }, keep: ['name', 'icon', 'metadata', 'redirectUrls', 'type'] },
    OauthAccessToken: { scrub: { accessToken: 'random', refreshToken: 'random' }, keep: ['scopes'] },
    OauthConsent: { keep: ['scopes'] },
    Jwks: { scrub: { publicKey: 'clear', privateKey: 'clear' } },
    IdCardBatch: { scrub: { pdfUrl: 'clear' }, keep: ['failedStudentIds', 'status'] },
    Guardian: { scrub: { firstName: 'firstName', lastName: 'lastName', whatsappNumber: 'phone' }, keep: ['preferredLanguage', 'preferredDialect'] },
    MessageTemplate: { keep: ['code', 'metaTemplateName', 'language', 'dialect', 'bodyText', 'placeholders', 'buttonConfig'] },
    Outbox: { scrub: { variables: 'clear', lastError: 'redact' }, keep: ['templateCode', 'idempotencyKey'] },
    Message: { scrub: { failureReason: 'redact' }, keep: ['templateCode', 'status'] },
    DigestQueue: { scrub: { eventPayload: 'clear' }, keep: ['eventType'] },
    FeeStructure: { keep: ['academicYear', 'name'] },
    // F1: session and term names ("2026-27", "Term 1") and holiday titles are not personal.
    AcademicSession: { keep: ['name'] },
    AcademicTerm: { keep: ['name'] },
    AcademicCalendarDay: { keep: ['title'] },
    // F3: staff role definitions ("Librarian", "fees.view") describe jobs, not people.
    AccessRole: { keep: ['key', 'name', 'description', 'template'] },
    AccessRolePermission: { keep: ['permission'] },
    FeeInvoice: { scrub: { notes: 'redact', paymentLinkUrl: 'clear' }, keep: ['invoiceNumber'] },
    FeePayment: { scrub: { receiptUrl: 'clear' } },
    InboundMedia: {
        scrub: { objectPath: 'clear', transcript: 'redact', extractedText: 'redact', metadata: 'clear', errorMessage: 'redact' },
        keep: ['mimeType', 'intentDetected', 'actionTaken'],
    },
    Conversation: { scrub: { context: 'clear' }, keep: ['lastIntent'] },
    ConversationMessage: { scrub: { text: 'redact' }, keep: ['intent'] },
    FeePaymentClaim: { scrub: { objectPath: 'clear', rejectionReason: 'redact' }, keep: ['reviewedBy'] },
    TimetablePeriod: { keep: ['name', 'startTime', 'endTime'] },
    TimetableSlot: { keep: ['subjectName', 'room'] },
    Substitution: { scrub: { reason: 'redact' } },
    LedgerAccount: { keep: ['code', 'name'] },
    JournalEntry: { scrub: { narration: 'redact' }, keep: ['voucherNumber', 'referenceType'] },
    StaffMember: { scrub: { firstName: 'firstName', lastName: 'lastName', email: 'email', phone: 'phone' }, keep: ['employeeCode', 'designation', 'department'] },
    // Amounts are kept so payroll can be tested; the people they belong to are not.
    SalaryStructure: { keep: ['otherAllowances', 'otherDeductions'] },
    Payslip: { scrub: { pdfUrl: 'clear' }, keep: ['breakdown'] },
    LeaveRequest: { scrub: { reason: 'redact' } },
    TransportRoute: { scrub: { driverName: 'person', driverPhone: 'phone' }, keep: ['name', 'code', 'description', 'vehicleNumber'] },
    TransportStop: { keep: ['name', 'pickupTime', 'dropTime'] },
    Enquiry: { scrub: { studentName: 'person', guardianName: 'person', phone: 'phone', email: 'email', notes: 'redact' }, keep: ['enquiryNumber', 'classInterested'] },
    EnquiryActivity: { scrub: { description: 'redact' } },
    HostelBlock: { scrub: { wardenName: 'person', wardenPhone: 'phone' }, keep: ['name', 'code'] },
    HostelRoom: { keep: ['roomNumber', 'roomType'] },
    HostelAllotment: { keep: ['bedNumber'] },
    MessBill: { keep: ['billMonth'] },
    InventoryCategory: { keep: ['name'] },
    InventoryItem: { keep: ['name', 'sku', 'unit', 'location'] },
    StockTransaction: { scrub: { reason: 'redact' }, keep: ['performedBy'] },
    HealthRecord: { scrub: { bloodGroup: 'clear', allergies: 'redact', conditions: 'redact' } },
    ClinicVisit: { scrub: { symptoms: 'redact', diagnosis: 'redact', treatment: 'redact', attendedBy: 'person' } },
    VaccinationRecord: { scrub: { notes: 'redact' }, keep: ['vaccineName'] },
    VisitorLog: { scrub: { visitorName: 'person', phone: 'phone', purpose: 'redact', whomToMeet: 'person' }, keep: ['badgeNumber'] },
    GatePass: { scrub: { reason: 'redact', approvedBy: 'person' } },
    CceAssessment: { keep: ['subjectName', 'name'] },
    CceMark: { scrub: { remarks: 'redact' }, keep: ['grade'] },
    Assignment: { scrub: { attachmentUrl: 'clear' }, keep: ['subjectName', 'title', 'description', 'assignedBy'] },
    AssignmentSubmission: { scrub: { content: 'redact', attachmentUrl: 'clear', feedback: 'redact' } },
    Notice: { keep: ['title', 'body'] },
    CalendarEvent: { keep: ['title', 'description'] },
    SavedReport: { keep: ['name', 'reportType', 'config', 'createdBy'] },
    Alumni: { scrub: { name: 'person', email: 'email', phone: 'phone', currentOrganization: 'redact', location: 'redact', linkedinUrl: 'clear' }, keep: ['designation'] },
    AlumniEvent: { keep: ['title', 'description', 'venue'] },
    PlacementDrive: { keep: ['companyName', 'role', 'eligibilityCriteria'] },
    PlacementApplication: { scrub: { notes: 'redact' } },
    BiometricDevice: { keep: ['name', 'deviceCode', 'location'] },
    FeeConcession: { keep: ['name', 'academicYear'] },
    FeeInstallmentPlan: { keep: ['academicYear'] },
    LiveClass: { scrub: { joinUrl: 'clear', recordingUrl: 'clear' }, keep: ['subjectName', 'title'] },
    QuestionBankItem: { keep: ['subject', 'topic', 'classLevel', 'questionText', 'options', 'correctOption', 'explanation'] },
    OnlineTest: { keep: ['title', 'description', 'subject', 'questionIds'] },
    OnlineTestAttempt: { scrub: { answers: 'clear' } },
    EmailSuppression: { scrub: { email: 'email', reason: 'redact', detail: 'redact' }, keep: ['source'] },
};

/** Date columns that identify a person: the day and month are replaced, the year kept. */
export const BIRTH_DATES: Array<[model: string, field: string]> = [['Student', 'dob']];

export interface Column {
    model: string;
    field: string;
    table: string;
    column: string;
    type: string;
    isList: boolean;
    isRequired: boolean;
}

/** Every text/JSON column the policy must account for: not a primary or foreign key. */
export function textColumns(): Column[] {
    const out: Column[] = [];
    for (const m of fullDatamodel().models) {
        const foreignKeys = new Set(m.fields.flatMap((f) => f.relationFromFields ?? []));
        for (const f of m.fields) {
            if (f.kind !== 'scalar' || f.isId || foreignKeys.has(f.name)) continue;
            if (f.type !== 'String' && f.type !== 'Json') continue;
            out.push({
                model: m.name, field: f.name, table: m.dbName ?? m.name, column: f.dbName ?? f.name,
                type: f.type, isList: f.isList, isRequired: f.isRequired,
            });
        }
    }
    return out;
}

export function strategyFor(model: string, field: string): Strategy | 'keep' | undefined {
    const policy = POLICY[model];
    const scrub = policy?.scrub?.[field];
    if (scrub) return scrub;
    if (policy?.keep?.includes(field)) return 'keep';
    // Ids of things outside this table (gateway, message, provider ids).
    if (/Id$/.test(field)) return 'keep';
    return undefined;
}

/** Columns the policy does not cover. The anonymiser refuses to run while any exist. */
export function unclassifiedColumns(): string[] {
    return textColumns().filter((c) => strategyFor(c.model, c.field) === undefined).map((c) => `${c.model}.${c.field}`);
}

/** Policy entries naming a model or column that no longer exists (a stale policy). */
export function staleEntries(): string[] {
    const columns = new Set(textColumns().map((c) => `${c.model}.${c.field}`));
    const out: string[] = [];
    for (const [model, policy] of Object.entries(POLICY)) {
        for (const field of [...Object.keys(policy.scrub ?? {}), ...(policy.keep ?? [])]) {
            if (!columns.has(`${model}.${field}`)) out.push(`${model}.${field}`);
        }
    }
    const models = new Set(fullDatamodel().models.map((m) => m.name));
    for (const model of TRUNCATE) if (!models.has(model)) out.push(`${model} (truncate)`);
    return out;
}
