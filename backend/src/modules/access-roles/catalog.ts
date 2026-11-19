/**
 * F3: the permission catalogue, the route → permission map and the role templates.
 *
 * Permissions are `module.action` strings. Every API route maps to exactly one
 * permission, to OPEN (any member of the school: their own profile, chat, the
 * Saathi feed) or to PLATFORM (guarded by a global role such as super_admin,
 * never by a school role). The map is fail-closed: a route it does not know is
 * refused to members with a custom role (tests/integration/permission-map.test.ts
 * fails when a new route is not mapped).
 *
 * Members without a custom role are not affected: the route role lists decide,
 * exactly as before F3.
 */

export const OPEN = 'open' as const;
export const PLATFORM = 'platform' as const;
export type RoutePermission = string | typeof OPEN | typeof PLATFORM;

interface ModuleDef {
    label: string;
    /** action → what it allows. */
    actions: Record<string, string>;
}

const VIEW = 'See records';
const MANAGE = 'Add, change and remove records';

export const MODULES: Record<string, ModuleDef> = {
    students: {
        label: 'Students',
        actions: {
            view: 'See student profiles and lists',
            manage: 'Add and edit students, photos and admission forms',
            import: 'Bulk add students from CSV or photo ZIP files',
            export: 'Download student data',
            delete: 'Remove students',
            aadhaar: 'See full Aadhaar numbers',
        },
    },
    admissions: { label: 'Admissions', actions: { view: 'See enquiries', manage: 'Add, follow up and convert enquiries' } },
    classes: { label: 'Classes and sections', actions: { view: 'See classes, sections, streams and branches', manage: 'Create and change them' } },
    curriculum: { label: 'Curriculum', actions: { view: "See the school's curriculum scope", manage: 'Change it' } },
    sessions: { label: 'Academic year', actions: { view: 'See sessions, terms and the calendar', manage: 'Create, close and reopen sessions; edit terms and holidays' } },
    timetable: { label: 'Timetable', actions: { view: 'See timetables', manage: 'Edit periods, slots and substitutions' } },
    attendance: { label: 'Attendance', actions: { view: 'See attendance and reports', mark: 'Take and correct attendance' } },
    marks: {
        label: 'Marks',
        actions: {
            view: 'See marks, gradebooks and marksheets',
            enter: 'Enter and correct marks',
            publish: 'Generate marksheets and ranks',
            manage: 'Set up grading engines',
        },
    },
    exams: { label: 'Exams and hall tickets', actions: { view: 'See exam schedules and hall tickets', manage: 'Schedule exams, generate and issue hall tickets' } },
    assignments: { label: 'Assignments', actions: { view: 'See assignments and submissions', manage: 'Set, publish and grade assignments' } },
    online_tests: { label: 'Online tests', actions: { view: 'See tests, questions and attempts', manage: 'Write questions and run tests' } },
    live_classes: { label: 'Live classes', actions: { view: 'See live classes', manage: 'Schedule and run live classes' } },
    fees: {
        label: 'Fees',
        actions: {
            view: 'See fee structures, invoices, dues and defaulters',
            manage: 'Set up fee structures, invoices and instalment plans',
            collect: 'Record payments, send payment links and reminders',
            waive: 'Grant and end fee concessions',
        },
    },
    finance: { label: 'Accounts', actions: { view: 'See accounts, entries and statements', manage: 'Post entries, income and expenses' } },
    hr: {
        label: 'HR and payroll',
        actions: {
            view: 'See staff records, leave and payslips',
            manage: 'Edit staff records and review leave',
            payroll: 'Set salaries and run payroll',
        },
    },
    staff: { label: 'Staff accounts', actions: { view: 'See staff accounts', manage: 'Add and edit staff accounts' } },
    roles: { label: 'Staff roles', actions: { view: 'See staff roles and who holds them', manage: 'Create roles and assign them to staff' } },
    library: { label: 'Library', actions: { view: 'See library cards and loans', manage: 'Issue cards, lend and take back books' } },
    transport: { label: 'Transport', actions: { view: 'See routes, stops and trips', manage: 'Edit routes, assign students, run trips' } },
    hostel: { label: 'Hostel and mess', actions: { view: 'See rooms, allotments and mess bills', manage: 'Allot rooms, bill and record mess payments' } },
    inventory: { label: 'Inventory', actions: { view: 'See stock', manage: 'Add items and record stock movements' } },
    health: { label: 'Health', actions: { view: 'See health records, visits and vaccinations', manage: 'Record visits and vaccinations' } },
    visitor: { label: 'Visitors', actions: { view: 'See the visitor log and gate passes', manage: 'Check visitors in and out, issue gate passes' } },
    biometric: { label: 'Biometric attendance', actions: { view: 'See devices, punches and staff attendance', manage: 'Add devices and correct punches' } },
    documents: {
        label: 'Document studio',
        actions: {
            view: 'See ID cards, certificates, visiting cards, group photos, portfolios and templates',
            manage: 'Create, print and change them',
        },
    },
    tc: { label: 'Transfer certificates', actions: { view: 'See transfer certificates', issue: 'Generate, issue and cancel them' } },
    notices: { label: 'Notices and events', actions: { view: 'See notices and events', manage: 'Post, pin and archive them' } },
    messaging: { label: 'Messaging', actions: { view: 'See sent messages and inbound conversations', send: 'Send messages and review inbound claims' } },
    approvals: { label: 'Approvals', actions: { view: 'See approval requests and workflows', manage: 'Raise, decide and set up approvals' } },
    reports: { label: 'Reports', actions: { view: 'See reports and analytics', manage: 'Save and remove report definitions' } },
    alumni: { label: 'Alumni', actions: { view: VIEW, manage: MANAGE } },
    placement: { label: 'Placement', actions: { view: 'See drives and applications', manage: 'Run placement drives' } },
    magazine: { label: 'Visionarium', actions: { view: 'See articles, issues and test series', manage: 'Publish articles, issues and test series' } },
    settings: {
        label: 'School settings',
        actions: {
            view: 'See school settings, integrations and background jobs',
            manage: 'Change branding, integrations and the mobile app',
        },
    },
};

export const ALL_PERMISSIONS: string[] = Object.entries(MODULES).flatMap(([m, def]) => Object.keys(def.actions).map((a) => `${m}.${a}`));
const KNOWN = new Set(ALL_PERMISSIONS);
export const isPermission = (p: string) => KNOWN.has(p);

// ─── Route map ──────────────────────────────────────────────────────────────

type Rule = [method: string, path: RegExp, permission: RoutePermission];
const ANY = '*';
const WRITE = 'WRITE'; // any method but GET

/**
 * Specific rules, first match wins. Paths are the route pattern without the
 * /api/v1 (or /api) prefix, e.g. `/fees-advanced/concessions/:id/expire`.
 */
const RULES: Rule[] = [
    // Open to every member: their own account, the social features, the app shell.
    [ANY, /^\/auth(\/|$)/, OPEN],
    [ANY, /^\/me\/children(\/|$)/, OPEN], // F4 parent portal: guardian link checked per route
    [ANY, /^\/(social|chat|calls)(\/|$)/, OPEN],
    [ANY, /^\/entitlements\/(me|capabilities)(\/|$)/, OPEN],
    [ANY, /^\/academic\/my-/, OPEN],
    ['GET', /^\/academic-sessions\/current$/, OPEN],
    ['GET', /^\/institution\/:id$/, OPEN], // name and branding for the app shell
    ['GET', /^\/(health|system\/health|test-ping|docs)(\/|$)/, OPEN],
    [ANY, /^\/(uploads|verify)(\/|$)/, OPEN],
    [ANY, /\/webhooks\//, OPEN], // signed by the provider, no session
    ['GET', /^\/(certificates|transfer-certificates|visiting-cards)\/verify\//, OPEN],
    ['GET', /^\/portfolios\/public\//, OPEN],
    [ANY, /^\/student\/onboard\/:token/, OPEN], // token links sent to parents

    // Guarded by a global (platform) role, not a school role.
    [ANY, /^\/(admin|ops|oauth|taxonomy|curriculum)(\/|$)/, PLATFORM],
    [ANY, /^\/entitlements\/admin(\/|$)/, PLATFORM],
    [ANY, /^\/jobs\/monthly-reset\//, PLATFORM],
    [ANY, /^\/institution(\/check-uniqueness)?$/, PLATFORM],
    ['DELETE', /^\/institution\/:id$/, PLATFORM],

    // Students
    ['GET', /^\/student\/export$/, 'students.export'],
    ['GET', /^\/student\/:id\/aadhaar$/, 'students.aadhaar'],
    [WRITE, /^\/student\/(bulk|bulk-csv|bulk-photo-zip)$/, 'students.import'],
    ['GET', /^\/student\/import-job\//, 'students.import'],
    ['DELETE', /^\/student\/:id$/, 'students.delete'],
    [WRITE, /^\/student\/bulk-delete$/, 'students.delete'],
    ['GET', /^\/student\/:id\/audit$/, 'students.view'],

    // Attendance: the section report is a read sent as POST.
    [WRITE, /^\/attendance\/reports\//, 'attendance.view'],
    [WRITE, /^\/attendance(\/|$)/, 'attendance.mark'],

    // Marks
    [WRITE, /^\/gradebook\/assessments(\/:id\/marks)?$/, 'marks.enter'],
    [WRITE, /^\/marksheets\/marks(\/bulk)?$/, 'marks.enter'],
    [WRITE, /^\/marksheets\/(generate|ranks)/, 'marks.publish'],
    [WRITE, /^\/marksheets\/engines$/, 'marks.manage'],
    ['GET', /^\/(gradebook|marksheets)(\/|$)/, 'marks.view'],

    // Fees
    [WRITE, /^\/payments\/invoices\/:id\/(payment-link|remind)$/, 'fees.collect'],
    [WRITE, /^\/fees-advanced\/installments\/:id\/pay$/, 'fees.collect'],
    [WRITE, /^\/fees-advanced\/concessions/, 'fees.waive'],
    ['GET', /^\/(payments|fees-advanced)(\/|$)/, 'fees.view'],
    [WRITE, /^\/(payments|fees-advanced)(\/|$)/, 'fees.manage'],

    // HR and payroll
    [WRITE, /^\/hr\/(staff\/:id\/salary-structure|staff\/:id\/payslips|payroll\/run|payslips\/:id\/status)$/, 'hr.payroll'],

    // Staff accounts and settings
    ['GET', /^\/institution\/:id\/authorities$/, 'settings.view'],
    [WRITE, /^\/institution\/:id/, 'settings.manage'],
    ['GET', /^\/(integrations|jobs|mobile-app)(\/|$)/, 'settings.view'],
    [WRITE, /^\/(integrations|mobile-app)(\/|$)/, 'settings.manage'],
    ['GET', /^\/academic\/institutions\/:id\/curriculum-scope$/, 'curriculum.view'],
    [WRITE, /^\/academic\/institutions\/:id\/curriculum-scope$/, 'curriculum.manage'],

    // Transfer certificates: everything that is not a read issues or cancels one.
    [WRITE, /^\/transfer-certificates(\/|$)/, 'tc.issue'],

    // Messaging and approvals
    [WRITE, /^\/(messaging|inbound)(\/|$)/, 'messaging.send'],

    // Reports: analytics report runs are reads sent as POST.
    [WRITE, /^\/analytics\/reports$/, 'reports.view'],

    // Things a student or applicant does, open to any staff holding the module.
    [WRITE, /^\/assignments\/:id\/submit$/, 'assignments.view'],
    [WRITE, /^\/online-tests\/(tests\/:id\/start|attempts\/:attemptId\/submit)$/, 'online_tests.view'],
    [WRITE, /^\/placement\/drives\/:id\/apply$/, 'placement.view'],
    [WRITE, /^\/alumni\/events\/:id\/rsvp$/, 'alumni.view'],

    // Staff roles (this module)
    ['GET', /^\/access-roles(\/|$)/, 'roles.view'],
    [WRITE, /^\/access-roles(\/|$)/, 'roles.manage'],
];

/** First path segment → module, for routes no rule above names. GET = view, others = manage. */
const SEGMENTS: Record<string, string> = {
    student: 'students', guardians: 'students',
    admissions: 'admissions',
    class: 'classes', section: 'classes', stream: 'classes', branch: 'classes',
    'academic-sessions': 'sessions',
    timetable: 'timetable',
    attendance: 'attendance',
    'hall-tickets': 'exams',
    assignments: 'assignments',
    'online-tests': 'online_tests',
    'live-classes': 'live_classes',
    finance: 'finance',
    hr: 'hr',
    user: 'staff',
    'library-cards': 'library',
    transport: 'transport',
    hostel: 'hostel',
    inventory: 'inventory',
    'health-module': 'health',
    visitor: 'visitor',
    biometric: 'biometric',
    'id-cards': 'documents', certificates: 'documents', 'visiting-cards': 'documents',
    'group-photos': 'documents', portfolios: 'documents', templates: 'documents',
    'transfer-certificates': 'tc',
    notices: 'notices',
    messaging: 'messaging', inbound: 'messaging',
    approvals: 'approvals',
    reports: 'reports', analytics: 'reports',
    alumni: 'alumni',
    placement: 'placement',
    visionarium: 'magazine',
};

/** Modules whose write action is not called `manage`. */
const WRITE_ACTION: Record<string, string> = { attendance: 'mark', tc: 'issue', messaging: 'send' };

export const routePath = (url: string) => url.replace(/^\/api(\/v1)?(?=\/)/, '');

/** The permission a route needs, or null when the map does not know it (fail-closed). */
export function permissionForRoute(method: string, url: string): RoutePermission | null {
    const path = routePath(url);
    const m = method.toUpperCase();
    for (const [rm, re, perm] of RULES) {
        if (rm !== ANY && !(rm === WRITE ? m !== 'GET' : rm === m)) continue;
        if (re.test(path)) return perm;
    }
    const mod = SEGMENTS[path.split('/')[1] ?? ''];
    if (!mod) return null;
    const perm = `${mod}.${m === 'GET' ? 'view' : (WRITE_ACTION[mod] ?? 'manage')}`;
    return KNOWN.has(perm) ? perm : null;
}

// ─── Templates ──────────────────────────────────────────────────────────────

export interface RoleTemplate {
    key: string;
    name: string;
    description: string;
    baseRole: 'school_admin' | 'teacher';
    permissions: string[];
}

const all = (mod: string) => Object.keys(MODULES[mod].actions).map((a) => `${mod}.${a}`);
const views = (...mods: string[]) => mods.map((m) => `${m}.view`);
const except = (perms: string[], ...drop: string[]) => perms.filter((p) => !drop.includes(p));

/** What a teacher can do today, as permissions (shown in the app and used by requirePermission). */
const TEACHING = [
    ...views('students', 'classes', 'curriculum', 'sessions', 'timetable', 'exams', 'notices', 'magazine'),
    'attendance.view', 'attendance.mark', 'marks.view', 'marks.enter',
    ...all('assignments'), ...all('online_tests'), ...all('live_classes'),
];

export const TEMPLATES: RoleTemplate[] = [
    {
        key: 'principal', name: 'Principal', baseRole: 'school_admin',
        description: 'Runs the school: every module, and may give staff their roles.',
        permissions: [...ALL_PERMISSIONS],
    },
    {
        key: 'vice_principal', name: 'Vice-principal', baseRole: 'school_admin',
        description: 'Everything the principal does except fee waivers, accounts entries, payroll, settings and staff roles.',
        permissions: except(ALL_PERMISSIONS, 'fees.waive', 'finance.manage', 'hr.payroll', 'settings.manage', 'roles.manage', 'students.aadhaar'),
    },
    {
        key: 'class_teacher', name: 'Class teacher', baseRole: 'teacher',
        description: 'Teaches, and looks after their own class: attendance, marks, assignments.',
        permissions: [...TEACHING, 'messaging.view', 'documents.view'],
    },
    {
        key: 'subject_teacher', name: 'Subject teacher', baseRole: 'teacher',
        description: 'Teaches their subjects in their assigned sections.',
        permissions: [...TEACHING],
    },
    {
        key: 'hod', name: 'Head of department', baseRole: 'teacher',
        description: 'A teacher who also sees staff records and the timetable for planning.',
        permissions: [...TEACHING, 'staff.view', 'hr.view', 'timetable.manage', 'reports.view'],
    },
    {
        key: 'accountant', name: 'Accountant', baseRole: 'school_admin',
        description: 'Fees, concessions and the accounts.',
        permissions: [...all('fees'), ...all('finance'), 'students.view', 'classes.view', 'sessions.view', 'reports.view'],
    },
    {
        key: 'librarian', name: 'Librarian', baseRole: 'school_admin',
        description: 'Library cards and loans. Sees students, classes and card designs so they can issue cards.',
        // Issuing cards needs the class and student lists and the card templates
        // (documents.view). Not hr.view: it would also open payslips; staff cards
        // need it added by hand.
        permissions: [...all('library'), ...views('students', 'classes', 'documents')],
    },
    {
        key: 'transport_manager', name: 'Transport manager', baseRole: 'school_admin',
        description: 'Routes, stops, student transport and trips.',
        permissions: [...all('transport'), 'students.view', 'classes.view'],
    },
    {
        key: 'warden', name: 'Warden', baseRole: 'school_admin',
        description: 'Hostel rooms, allotments and the mess.',
        permissions: [...all('hostel'), 'students.view', 'classes.view', 'visitor.view', 'health.view'],
    },
    {
        key: 'receptionist', name: 'Receptionist', baseRole: 'school_admin',
        description: 'The front desk: visitors, gate passes and admission enquiries.',
        permissions: [...all('visitor'), ...all('admissions'), 'notices.view', 'students.view'],
    },
    {
        key: 'exam_controller', name: 'Exam controller', baseRole: 'school_admin',
        description: 'Exam schedules, hall tickets, marks and marksheets.',
        permissions: [...all('exams'), ...all('marks'), ...views('students', 'classes', 'sessions', 'timetable', 'reports')],
    },
    {
        key: 'registrar', name: 'Registrar', baseRole: 'school_admin',
        description: 'Student records, admissions, certificates and transfer certificates.',
        permissions: [
            ...except(all('students'), 'students.aadhaar'), ...all('admissions'), ...all('documents'), ...all('tc'),
            ...views('classes', 'sessions', 'reports'),
        ],
    },
    {
        key: 'dean', name: 'Dean (academics)', baseRole: 'school_admin',
        description: 'Curriculum, classes, the timetable and the academic year; sees marks and exams.',
        permissions: [
            ...all('curriculum'), ...all('classes'), ...all('timetable'), ...all('sessions'),
            ...views('students', 'marks', 'exams', 'attendance', 'staff', 'reports'),
        ],
    },
    {
        key: 'counsellor', name: 'Counsellor', baseRole: 'teacher',
        description: 'Sees the students they counsel: profile, attendance and marks.',
        permissions: views('students', 'classes', 'attendance', 'marks', 'notices', 'health'),
    },
    {
        key: 'nurse', name: 'Nurse', baseRole: 'school_admin',
        description: 'Health records, sick-room visits and vaccinations.',
        permissions: [...all('health'), 'students.view', 'classes.view'],
    },
];

/**
 * The four built-in roles as permissions. Used only to show what they can do and
 * by requirePermission; their route access is still decided by the route role
 * lists, unchanged. Staff roles stay the main admin's (like /user/assign-role).
 */
export function builtInPermissions(role: string): string[] {
    switch (role) {
        case 'main_admin': return [...ALL_PERMISSIONS];
        case 'school_admin': return except(ALL_PERMISSIONS, 'roles.manage');
        case 'teacher': return [...TEACHING];
        default: return [];
    }
}
