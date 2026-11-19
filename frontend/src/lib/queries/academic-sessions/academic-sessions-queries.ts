import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';

const unwrap = async <T>(p: Promise<{ data: { data: T } }>): Promise<T> => (await p).data.data;

export type SessionStatus = 'draft' | 'active' | 'closed' | 'archived';
export type TermKind = 'term' | 'semester' | 'trimester' | 'quarter';
export type CalendarDayKind = 'holiday' | 'special_working' | 'exam' | 'event';

export interface AcademicTerm {
  id: string;
  name: string;
  kind: TermKind;
  sequence: number;
  startDate: string;
  endDate: string;
}

export interface AcademicSession {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: SessionStatus;
  isCurrent: boolean;
  weeklyOffDays: number[];
  closedAt: string | null;
  terms?: AcademicTerm[];
  _count?: { terms: number; calendarDays: number; students: number };
}

export interface CalendarDay {
  id: string;
  date: string;
  kind: CalendarDayKind;
  title: string;
}

export interface WorkingDays {
  from: string;
  to: string;
  days: number;
  workingDays: number;
  weeklyOffs: number;
  holidays: number;
  specialWorkingDays: number;
}

/** The API's error text: `{ error: { message } }` from AppErrors, `{ error: '…' }` elsewhere. */
export function sessionError(err: unknown): string {
  const data = (err as { response?: { data?: { error?: { message?: string; details?: Array<{ message: string }> } | string } } })?.response?.data;
  if (typeof data?.error === 'string') return data.error;
  return data?.error?.details?.[0]?.message ?? data?.error?.message ?? 'Something went wrong';
}

const KEY = ['academic-sessions'] as const;

export const useAcademicSessions = () =>
  useQuery({ queryKey: KEY, queryFn: () => unwrap<AcademicSession[]>(api.get('/academic-sessions')) });

export const useAcademicSession = (id: string | undefined) =>
  useQuery({
    queryKey: [...KEY, id],
    enabled: !!id,
    queryFn: () => unwrap<AcademicSession>(api.get(`/academic-sessions/${id}`)),
  });

export const useCalendarDays = (id: string | undefined) =>
  useQuery({
    queryKey: [...KEY, id, 'calendar'],
    enabled: !!id,
    queryFn: () => unwrap<CalendarDay[]>(api.get(`/academic-sessions/${id}/calendar`)),
  });

export const useWorkingDays = (id: string | undefined) =>
  useQuery({
    queryKey: [...KEY, id, 'working-days'],
    enabled: !!id,
    queryFn: () => unwrap<WorkingDays>(api.get(`/academic-sessions/${id}/working-days`)),
  });

/** Every write refreshes the whole session tree; the lists are small. */
function useSessionMutation<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
}

export const useCreateSession = () =>
  useSessionMutation((body: { name?: string; startDate: string; endDate: string; weeklyOffDays: number[]; status: 'draft' | 'active' }) =>
    api.post('/academic-sessions', body));

export const useUpdateSession = () =>
  useSessionMutation(({ id, ...body }: { id: string; name?: string; startDate?: string; endDate?: string; weeklyOffDays?: number[] }) =>
    api.patch(`/academic-sessions/${id}`, body));

export const useSessionAction = () =>
  useSessionMutation(({ id, action, reason }: { id: string; action: 'activate' | 'current' | 'close' | 'reopen' | 'archive'; reason?: string }) =>
    api.post(`/academic-sessions/${id}/${action}`, reason ? { reason } : {}));

export const useReplaceTerms = () =>
  useSessionMutation(({ id, terms }: { id: string; terms: Array<{ name: string; kind: TermKind; startDate: string; endDate: string }> }) =>
    api.put(`/academic-sessions/${id}/terms`, { terms }));

export const useAddCalendarDays = () =>
  useSessionMutation(({ id, days }: { id: string; days: Array<{ date: string; kind: CalendarDayKind; title: string }> }) =>
    api.post(`/academic-sessions/${id}/calendar`, { days }));

export const useDeleteCalendarDay = () =>
  useSessionMutation(({ id, dayId }: { id: string; dayId: string }) => api.delete(`/academic-sessions/${id}/calendar/${dayId}`));
