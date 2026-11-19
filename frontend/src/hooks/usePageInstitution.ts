import { useSearchParams } from 'react-router-dom';
import { useActiveInstitution } from '@/stores/activeInstitution';
import { useMyPermissions } from '@/lib/queries/access-roles/access-roles-queries';

/**
 * The institution a page should operate on. Single source of truth so every
 * printable page behaves like the ID Cards page:
 *   1. the globally-selected institution (InstitutionSwitcher / x-institution-id), then
 *   2. a `?institutionId=` URL param fallback (legacy deep-links), then
 *   3. the user's own school, as /auth/me/permissions resolves it (school staff
 *      have no switcher; pages that need an id still get one).
 *
 * Returns `undefined` when neither is set — for single-institution users that's
 * fine: the API resolves their tenant server-side from membership.
 */
export function usePageInstitution(): string | undefined {
    const active = useActiveInstitution((s) => s.institutionId);
    const [searchParams] = useSearchParams();
    const { data: perms } = useMyPermissions();
    return active || searchParams.get('institutionId') || perms?.institutionId || undefined;
}
