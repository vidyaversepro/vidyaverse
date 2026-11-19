import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';

/** F4: a student's guardians (parent-portal and WhatsApp contacts). */
export interface StudentGuardian {
    linkId: string;
    guardianId: string;
    firstName: string;
    lastName: string | null;
    role: GuardianRole;
    phone: string;
    isPrimary: boolean;
    /** Comes from the student's own phone numbers; follows the record. */
    fromStudentRecord: boolean;
    /** Has signed in to the parent portal at least once. */
    hasLogin: boolean;
    notify: { attendance: boolean; fees: boolean; homework: boolean; exams: boolean; transport: boolean };
}

export type GuardianRole =
    | 'mother' | 'father' | 'grandparent_paternal' | 'grandparent_maternal' | 'uncle' | 'aunt'
    | 'legal_guardian' | 'hostel_warden' | 'step_parent' | 'sibling_adult' | 'other';

export const GUARDIAN_ROLE_LABELS: Record<GuardianRole, string> = {
    mother: 'Mother', father: 'Father', grandparent_paternal: 'Grandparent (father’s side)',
    grandparent_maternal: 'Grandparent (mother’s side)', uncle: 'Uncle', aunt: 'Aunt',
    legal_guardian: 'Legal guardian', hostel_warden: 'Hostel warden', step_parent: 'Step-parent',
    sibling_adult: 'Adult sibling', other: 'Other',
};

const key = (studentId: string) => ['guardians', studentId];

export const useStudentGuardians = (studentId?: string) =>
    useQuery({
        queryKey: key(studentId ?? ''),
        queryFn: async () => (await api.get<{ data: StudentGuardian[] }>(`/guardians/student/${studentId}`)).data.data,
        enabled: !!studentId,
    });

export const useAddGuardian = (studentId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (input: { firstName: string; lastName?: string; phone: string; role: GuardianRole }) =>
            (await api.post<{ data: StudentGuardian }>(`/guardians/student/${studentId}`, input)).data.data,
        onSuccess: () => qc.invalidateQueries({ queryKey: key(studentId) }),
    });
};

export const useMakeGuardianPrimary = (studentId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (linkId: string) => (await api.patch(`/guardians/links/${linkId}`, { isPrimary: true })).data,
        onSuccess: () => qc.invalidateQueries({ queryKey: key(studentId) }),
    });
};

export const useRemoveGuardian = (studentId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (linkId: string) => (await api.delete(`/guardians/links/${linkId}`)).data,
        onSuccess: () => qc.invalidateQueries({ queryKey: key(studentId) }),
    });
};

/** The server's error message, for toasts. */
export const guardianError = (err: unknown, fallback: string) =>
    (err as { response?: { data?: { error?: { message?: string; details?: Array<{ message?: string }> } } } })
        ?.response?.data?.error?.details?.[0]?.message
    ?? (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
    ?? fallback;
