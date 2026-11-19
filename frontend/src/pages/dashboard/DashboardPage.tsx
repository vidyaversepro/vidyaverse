import { useSession } from '@/lib/auth.client';
import { usePageInstitution } from '@/hooks/usePageInstitution';
import { useMyInstitutionRole } from '@/lib/queries/auth-queries';
import { PageLoader } from '@/lib/lazy-page';
import { lazy, Suspense } from 'react';
import { useMyPermissions } from '@/lib/queries/access-roles/access-roles-queries';

const SuperAdminDashboardView = lazy(
  () => import('./views/SuperAdminDashboardView'),
);
const MainAdminDashboardView = lazy(
  () => import('./views/MainAdminDashboardView'),
);
const SchoolAdminDashboardView = lazy(
  () => import('./views/SchoolAdminDashboardView'),
);
const TeacherDashboardView = lazy(
  () => import('./views/TeacherDashboardView'),
);
const CustomRoleDashboardView = lazy(
  () => import('./views/CustomRoleDashboardView'),
);

export default function DashboardPage() {
  const { data: session } = useSession();
  const globalRole = (session?.user as { globalRole?: string })?.globalRole;
  const institutionId = usePageInstitution();

  // Only fetch institutionRole when the user is an institution-scoped admin.
  // super_admin never needs it — skip the request entirely for them.
  const { data: institutionRole, isLoading } = useMyInstitutionRole(
    globalRole !== 'super_admin' ? institutionId : undefined,
  );

  const { data: perms, isLoading: permsLoading } = useMyPermissions({ enabled: globalRole !== 'super_admin' });

  // super_admin: platform-wide view, no institution role needed
  if (globalRole === 'super_admin') {
    return (
      <Suspense fallback={<PageLoader />}>
        <SuperAdminDashboardView />
      </Suspense>
    );
  }

  // institution-scoped admin: wait for role resolution
  if (isLoading || permsLoading) return <PageLoader />;

  // F3: staff with custom roles get a home page of what they may open; the
  // built-in dashboards call APIs their role does not include.
  if (perms?.custom) {
    return (
      <Suspense fallback={<PageLoader />}>
        <CustomRoleDashboardView roles={perms.roles} permissions={perms.permissions} />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
      {institutionRole === 'teacher' ? (
        <TeacherDashboardView />
      ) : institutionRole === 'school_admin' ? (
        <SchoolAdminDashboardView />
      ) : (
        <MainAdminDashboardView />
      )}
    </Suspense>
  );
}
