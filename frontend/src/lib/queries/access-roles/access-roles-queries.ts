import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';

const unwrap = async <T>(p: Promise<{ data: { data: T } }>): Promise<T> => (await p).data.data;

export type BaseRole = 'school_admin' | 'teacher';

export interface MyPermissions {
  institutionId: string | null;
  role: string | null;
  /** True when the user holds custom staff roles; their permissions then decide. */
  custom: boolean;
  roles: Array<{ key: string; name: string }>;
  permissions: string[];
  /** May use the staff area (/app). */
  staff: boolean;
  /** Platform admin (global role). */
  platform: boolean;
}

export interface CatalogModule {
  key: string;
  label: string;
  actions: Array<{ permission: string; action: string; description: string }>;
}

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  baseRole: BaseRole;
  permissions: string[];
}

export interface AccessCatalog {
  modules: CatalogModule[];
  templates: RoleTemplate[];
  builtIn: Array<{ role: string; permissions: string[] }>;
}

export interface AccessRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  template: string | null;
  baseRole: BaseRole;
  archivedAt: string | null;
  permissions: string[];
  members: number;
}

export interface StaffMember {
  membershipId: string;
  userId: string;
  name: string | null;
  email: string;
  role: string;
  customRoles: Array<{ id: string; key: string; name: string }>;
}

const KEY = ['access-roles'] as const;

/** What the signed-in user may do in the selected school. */
export const useMyPermissions = (options: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: ['me', 'permissions'],
    queryFn: () => unwrap<MyPermissions>(api.get('/auth/me/permissions')),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });

export const useAccessCatalog = () =>
  useQuery({ queryKey: [...KEY, 'catalog'], queryFn: () => unwrap<AccessCatalog>(api.get('/access-roles/catalog')), staleTime: Infinity });

export const useAccessRoles = () =>
  useQuery({ queryKey: [...KEY, 'list'], queryFn: () => unwrap<AccessRole[]>(api.get('/access-roles')) });

export const useStaffMembers = () =>
  useQuery({ queryKey: [...KEY, 'members'], queryFn: () => unwrap<StaffMember[]>(api.get('/access-roles/members')) });

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: KEY });
}

export function useCreateAccessRole() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (body: { name: string; description?: string; template?: string; baseRole?: BaseRole; permissions?: string[] }) =>
      unwrap<AccessRole>(api.post('/access-roles', body)),
    onSuccess: done,
  });
}

export function useUpdateAccessRole() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; description?: string | null; baseRole?: BaseRole; permissions?: string[] }) =>
      unwrap<AccessRole>(api.patch(`/access-roles/${id}`, body)),
    onSuccess: done,
  });
}

export function useArchiveAccessRole() {
  const done = useInvalidate();
  return useMutation({ mutationFn: (id: string) => unwrap<AccessRole>(api.post(`/access-roles/${id}/archive`)), onSuccess: done });
}

export function useSetMemberRoles() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ membershipId, roleIds }: { membershipId: string; roleIds: string[] }) =>
      unwrap<StaffMember>(api.put(`/access-roles/members/${membershipId}`, { roleIds })),
    onSuccess: done,
  });
}

/** The API's error text: `{ error: { message } }` from AppErrors, `{ error: '…' }` elsewhere. */
export function roleError(err: unknown): string {
  const data = (err as { response?: { data?: { error?: { message?: string; details?: Array<{ message: string }> } | string } } })?.response?.data;
  if (typeof data?.error === 'string') return data.error;
  return data?.error?.details?.[0]?.message ?? data?.error?.message ?? 'Something went wrong';
}
