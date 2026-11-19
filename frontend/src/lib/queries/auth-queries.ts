import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { InstitutionRole } from '@vidyaverse/shared-validation';

interface InstitutionRoleResponse {
  success: true;
  data: { role: InstitutionRole | null };
}

/**
 * The user's role in the institution. Off until one is selected, unless
 * `withoutSelection` is set: a single-school user never selects one, and the
 * API resolves their school from membership.
 */
export function useMyInstitutionRole(institutionId?: string, opts: { withoutSelection?: boolean } = {}) {
  return useQuery({
    queryKey: ['my-institution-role', institutionId ?? null],
    queryFn: () =>
      api
        .get<InstitutionRoleResponse>('/auth/me/institution-role')
        .then((r) => r.data.data.role),
    enabled: !!institutionId || !!opts.withoutSelection,
    staleTime: 5 * 60 * 1000, // roles change rarely; 5 min is fine
  });
}
