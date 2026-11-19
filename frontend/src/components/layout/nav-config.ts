import {
    LayoutDashboard,
    Users,
    GraduationCap,
    CreditCard,
    FileText,
    Camera,
    Award,
    Briefcase,
    ClipboardList,
    BarChart3,
    Library,
    FileCheck,
    Settings,
    BookOpen,
    Heart,
    Activity,
    Contact,
    MessageCircle,
    UserPlus,
    Bus,
    Wallet,
    Landmark,
    CalendarClock,
    BookMarked,
    Sparkles,
    KeyRound,
    Building2,
    Package,
    HeartPulse,
    UserCheck,
    GraduationCap as GradCap,
    ClipboardList as ClipboardListIcon,
    Megaphone,
    CalendarRange,
    BarChart3 as BarChart,
    Building,
    Fingerprint,
    Percent,
    Video,
    Smartphone,
    FileQuestion,
    ShieldCheck,
} from 'lucide-react';

/**
 * `permission` (F3): shown only to staff holding it (see useMyPermissions).
 * 'platform' = platform admins only. Items without one are shown to all staff.
 */
export type SidebarItem = { label: string; icon: typeof LayoutDashboard; href: string; module?: string; permission?: string };
export type NavGroup = { title: string; items: SidebarItem[] };

// Grouping is presentation-only: every item, href, icon and module key below
// is unchanged from the previous flat `adminSidebarItems` array — this file
// only adds a `title` grouping layer for the sidebar/bottom-sheet, it doesn't
// add, remove or re-route anything.
export const adminNavGroups: NavGroup[] = [
    {
        title: 'Overview',
        items: [
            { label: 'Dashboard', icon: LayoutDashboard, href: '/app/dashboard' },
            { label: 'Institutions', icon: GraduationCap, href: '/app/institutions', permission: 'settings.view' },
            { label: 'Users', icon: Users, href: '/app/users', permission: 'staff.view' },
            { label: 'Students', icon: Users, href: '/app/students', permission: 'students.view' },
        ],
    },
    {
        title: 'Document Studio',
        items: [
            { label: 'Visiting Cards', icon: Contact, href: '/app/visiting-cards', module: 'visiting_card', permission: 'documents.view' },
            { label: 'ID Cards', icon: CreditCard, href: '/app/id-cards', module: 'id_card', permission: 'documents.view' },
            { label: 'Group Photos', icon: Camera, href: '/app/group-photos', module: 'group_photo', permission: 'documents.view' },
            { label: 'Certificates', icon: Award, href: '/app/certificates', module: 'certificate', permission: 'documents.view' },
            { label: 'Portfolios', icon: Briefcase, href: '/app/portfolios', module: 'portfolio', permission: 'documents.view' },
            { label: 'Exam Schedules', icon: ClipboardList, href: '/app/hall-tickets/exam-schedules', module: 'examination', permission: 'exams.view' },
            { label: 'Hall Tickets', icon: ClipboardList, href: '/app/hall-tickets', module: 'hall_ticket', permission: 'exams.view' },
            { label: 'Marksheets', icon: BarChart3, href: '/app/marksheets', module: 'marksheet', permission: 'marks.view' },
            { label: 'Library Cards', icon: Library, href: '/app/library-cards', module: 'library_card', permission: 'library.view' },
            { label: 'Transfer Certs', icon: FileCheck, href: '/app/transfer-certificates', module: 'transfer_certificate', permission: 'tc.view' },
            { label: 'Templates', icon: FileText, href: '/app/templates', permission: 'documents.view' },
        ],
    },
    {
        title: 'Engage',
        items: [
            { label: 'Communications', icon: MessageCircle, href: '/app/communications', module: 'whatsapp_messaging', permission: 'messaging.view' },
            { label: 'Admissions', icon: UserPlus, href: '/app/admissions', module: 'admissions_crm', permission: 'admissions.view' },
            { label: 'Notices & Calendar', icon: Megaphone, href: '/app/notices', module: 'notices_events', permission: 'notices.view' },
            { label: 'Live Classes', icon: Video, href: '/app/live-classes', module: 'live_classes', permission: 'live_classes.view' },
            { label: 'Saathi Network', icon: Heart, href: '/app/saathi', module: 'social' },
        ],
    },
    {
        title: 'Academics',
        items: [
            { label: 'Timetable', icon: CalendarClock, href: '/app/timetable', module: 'timetable', permission: 'timetable.view' },
            { label: 'Library', icon: BookMarked, href: '/app/library', module: 'library', permission: 'library.view' },
            { label: 'AI Tutor', icon: Sparkles, href: '/app/ai-tutor', module: 'ai_tutor', permission: 'curriculum.view' },
            { label: 'Gradebook (CCE)', icon: GradCap, href: '/app/gradebook', module: 'gradebook_cce', permission: 'marks.view' },
            { label: 'Assignments', icon: ClipboardListIcon, href: '/app/assignments', module: 'assignments', permission: 'assignments.view' },
            { label: 'Online Tests', icon: FileQuestion, href: '/app/online-tests', module: 'assessments_online', permission: 'online_tests.view' },
            { label: 'Visionarium', icon: BookOpen, href: '/app/visionarium', module: 'visionarium', permission: 'magazine.view' },
        ],
    },
    {
        title: 'Operate',
        items: [
            { label: 'Transport', icon: Bus, href: '/app/transport', module: 'transport', permission: 'transport.view' },
            { label: 'HR & Payroll', icon: Wallet, href: '/app/hr', module: 'hr_payroll', permission: 'hr.view' },
            { label: 'Finance', icon: Landmark, href: '/app/finance', module: 'finance_accounting', permission: 'finance.view' },
            { label: 'Hostel & Mess', icon: Building2, href: '/app/hostel', module: 'hostel', permission: 'hostel.view' },
            { label: 'Inventory', icon: Package, href: '/app/inventory', module: 'inventory', permission: 'inventory.view' },
            { label: 'Health', icon: HeartPulse, href: '/app/health', module: 'health', permission: 'health.view' },
            { label: 'Visitor', icon: UserCheck, href: '/app/visitor', module: 'visitor', permission: 'visitor.view' },
            { label: 'Biometric', icon: Fingerprint, href: '/app/biometric', module: 'attendance_biometric', permission: 'biometric.view' },
            { label: 'Concessions & EMI', icon: Percent, href: '/app/fees-advanced', module: 'fees_advanced', permission: 'fees.view' },
        ],
    },
    {
        title: 'Insights',
        items: [
            { label: 'Reports & BI', icon: BarChart, href: '/app/reports', module: 'reports_bi', permission: 'reports.view' },
            { label: 'Alumni', icon: GradCap, href: '/app/alumni', module: 'alumni', permission: 'alumni.view' },
            { label: 'Placement', icon: Building, href: '/app/placement', module: 'placement', permission: 'placement.view' },
            { label: 'Jobs', icon: Activity, href: '/app/jobs', permission: 'settings.view' },
        ],
    },
    {
        title: 'System',
        items: [
            { label: 'Mobile App', icon: Smartphone, href: '/app/mobile-app', module: 'mobile_app', permission: 'settings.view' },
            { label: 'Academic Year', icon: CalendarRange, href: '/app/academic-sessions', permission: 'sessions.view' },
            { label: 'Staff Roles', icon: ShieldCheck, href: '/app/staff-roles', permission: 'roles.view' },
            { label: 'OAuth Clients', icon: KeyRound, href: '/app/oauth-clients', permission: 'platform' },
            { label: 'Settings', icon: Settings, href: '/app/settings', permission: 'settings.view' },
        ],
    },
];

export const adminSidebarItems: SidebarItem[] = adminNavGroups.flatMap((g) => g.items);

export const studentSidebarItems: SidebarItem[] = [
    { label: 'Dashboard', icon: LayoutDashboard, href: '/student/dashboard' },
    { label: 'Saathi Feed', icon: Heart, href: '/student/feed' },
    { label: 'Connections', icon: Users, href: '/student/connections' },
    { label: 'Visionarium', icon: BookOpen, href: '/student/visionarium' },
    { label: 'Settings', icon: Settings, href: '/student/settings' },
];
