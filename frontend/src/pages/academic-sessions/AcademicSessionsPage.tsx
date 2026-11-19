import { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Plus, Lock, Unlock, Star, Archive, Play, Trash2, CalendarDays, Layers } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { PageHeader } from '@/components/shared/PageHeader';
import { NeutralPill, Pill, TONE } from '@/components/shared/Pill';
import { useSession } from '@/lib/auth.client';
import { usePageInstitution } from '@/hooks/usePageInstitution';
import { useMyInstitutionRole } from '@/lib/queries/auth-queries';
import {
  sessionError, useAcademicSessions, useAcademicSession, useCalendarDays, useWorkingDays,
  useCreateSession, useUpdateSession, useSessionAction, useReplaceTerms, useAddCalendarDays, useDeleteCalendarDay,
  type AcademicSession, type CalendarDayKind, type TermKind, type SessionStatus,
} from '@/lib/queries/academic-sessions/academic-sessions-queries';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const STATUS_TONE: Record<SessionStatus, string> = { draft: TONE.temple, active: TONE.green, closed: TONE.red, archived: TONE.indigo };
const DAY_KIND_LABEL: Record<CalendarDayKind, string> = { holiday: 'Holiday', special_working: 'Working day', exam: 'Exam', event: 'Event' };
const DAY_KIND_TONE: Record<CalendarDayKind, string> = { holiday: TONE.red, special_working: TONE.green, exam: TONE.saffron, event: TONE.peacock };

const day = (iso: string) => iso.slice(0, 10);
const plural = (n: number, word: string) => `${n.toLocaleString('en-IN')} ${word}${n === 1 ? '' : 's'}`;
const pretty = (iso: string) => new Date(`${day(iso)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** April to March starting next April, the default for a new session. */
function nextSessionDates(sessions: AcademicSession[]) {
  const latest = sessions.reduce((y, s) => Math.max(y, new Date(s.startDate).getUTCFullYear()), new Date().getUTCFullYear() - 1);
  return { startDate: `${latest + 1}-04-01`, endDate: `${latest + 2}-03-31` };
}

function WeekdayPicker({ value, onChange, disabled }: { value: number[]; onChange: (v: number[]) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weekly off days">
      {WEEKDAYS.map((label, i) => {
        const on = value.includes(i);
        return (
          <button
            key={label}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((d) => d !== i) : [...value, i].sort())}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${on ? 'bg-foreground text-background border-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export default function AcademicSessionsPage() {
  const { data: authSession } = useSession();
  const globalRole = (authSession?.user as { globalRole?: string })?.globalRole;
  const institutionId = usePageInstitution();
  const { data: role } = useMyInstitutionRole(institutionId, { withoutSelection: globalRole !== 'super_admin' });
  const canEdit = globalRole === 'super_admin' || role === 'main_admin' || role === 'school_admin';

  const { data: sessions, isLoading } = useAcademicSessions();
  const [selectedId, setSelectedId] = useState<string>();
  useEffect(() => {
    if (!selectedId && sessions?.length) setSelectedId((sessions.find((s) => s.isCurrent) ?? sessions[0]).id);
  }, [sessions, selectedId]);

  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState({ name: '', startDate: '', endDate: '', weeklyOffDays: [0], status: 'draft' as 'draft' | 'active' });
  const create = useCreateSession();
  const openCreate = () => {
    setDraft({ name: '', ...nextSessionDates(sessions ?? []), weeklyOffDays: [0], status: 'draft' });
    setCreateOpen(true);
  };
  const submitCreate = () => create.mutate(
    { ...draft, name: draft.name.trim() || undefined },
    {
      onSuccess: (res) => {
        toast.success('Session created');
        setCreateOpen(false);
        setSelectedId((res as { data: { data: AcademicSession } }).data.data.id);
      },
      onError: (e) => toast.error(sessionError(e)),
    },
  );

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <PageHeader
        breadcrumb={[{ label: 'System' }, { label: 'Academic Year' }]}
        title="Academic Year"
        description="Sessions, terms, holidays and working days. Closing a session locks its marks, attendance and invoices."
        action={canEdit ? <Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" /> New session</Button> : undefined}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <Card className="rounded-2xl">
          <CardContent className="p-3 sm:p-4">
            <h3 className="mb-3 flex items-center gap-2 font-semibold"><CalendarRange className="h-4 w-4" /> Sessions</h3>
            {isLoading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : !sessions?.length ? (
              <p className="text-sm text-muted-foreground">No sessions yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(s.id)}
                      aria-current={s.id === selectedId}
                      className={`w-full rounded-xl border p-3 text-left transition-colors ${s.id === selectedId ? 'border-foreground/40 bg-muted' : 'bg-card hover:bg-muted/60'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{s.name}</span>
                        <div className="flex items-center gap-1">
                          {s.isCurrent && <Pill label="current" tone={TONE.peacock} />}
                          <Pill label={s.status} tone={STATUS_TONE[s.status]} />
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{pretty(s.startDate)} – {pretty(s.endDate)}</p>
                      {s._count && <p className="mt-0.5 text-xs text-muted-foreground">{plural(s._count.students, 'student')} · {plural(s._count.terms, 'term')}</p>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {selectedId ? <SessionDetail id={selectedId} canEdit={canEdit} /> : null}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New academic session</DialogTitle>
            <DialogDescription>Set it up as a draft now and make it current when the year starts.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block text-sm">Name <span className="text-muted-foreground">(optional, e.g. 2027-28)</span>
              <Input className="mt-1" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="From the start year" />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block text-sm">Starts<Input className="mt-1" type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} /></label>
              <label className="block text-sm">Ends<Input className="mt-1" type="date" value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></label>
            </div>
            <div className="text-sm"><p className="mb-1.5">Weekly off</p><WeekdayPicker value={draft.weeklyOffDays} onChange={(v) => setDraft({ ...draft, weeklyOffDays: v })} /></div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.status === 'active'} onChange={(e) => setDraft({ ...draft, status: e.target.checked ? 'active' : 'draft' })} />
              Open it now (teachers can enter marks and attendance)
            </label>
            <Button className="w-full" disabled={create.isPending || !draft.startDate || !draft.endDate} onClick={submitCreate}>Create session</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SessionDetail({ id, canEdit }: { id: string; canEdit: boolean }) {
  const { data: s } = useAcademicSession(id);
  const { data: calendar } = useCalendarDays(id);
  const { data: working } = useWorkingDays(id);
  const update = useUpdateSession();
  const action = useSessionAction();
  const replaceTerms = useReplaceTerms();
  const addDays = useAddCalendarDays();
  const deleteDay = useDeleteCalendarDay();

  const [offDays, setOffDays] = useState<number[]>([]);
  const [terms, setTerms] = useState<Array<{ name: string; kind: TermKind; startDate: string; endDate: string }>>([]);
  const [newDay, setNewDay] = useState({ date: '', kind: 'holiday' as CalendarDayKind, title: '' });
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!s) return;
    setOffDays(s.weeklyOffDays);
    setTerms((s.terms ?? []).map((t) => ({ name: t.name, kind: t.kind, startDate: day(t.startDate), endDate: day(t.endDate) })));
  }, [s]);

  const locked = s?.status === 'closed' || s?.status === 'archived';
  const editable = canEdit && !locked;
  const offChanged = useMemo(() => !!s && offDays.join() !== s.weeklyOffDays.join(), [s, offDays]);

  if (!s) return <Card className="rounded-2xl"><CardContent className="p-5 text-sm text-muted-foreground">Loading…</CardContent></Card>;

  const run = (a: 'activate' | 'current' | 'close' | 'archive', done: string) =>
    action.mutate({ id, action: a }, { onSuccess: () => toast.success(done), onError: (e) => toast.error(sessionError(e)) });

  return (
    <div className="space-y-4 min-w-0">
      <Card className="rounded-2xl">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{s.name}</h2>
                {s.isCurrent && <Pill label="current" tone={TONE.peacock} />}
                <Pill label={s.status} tone={STATUS_TONE[s.status]} />
              </div>
              <p className="text-sm text-muted-foreground">{pretty(s.startDate)} – {pretty(s.endDate)}</p>
              {locked && <p className="mt-1 flex items-start gap-1.5 text-sm" style={{ color: TONE.red }}><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Locked: marks, attendance and invoices are read-only. Payments still come in.</p>}
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                {s.status === 'draft' && <Button size="sm" variant="outline" onClick={() => run('activate', 'Session opened')}><Play className="mr-1.5 h-3.5 w-3.5" /> Open</Button>}
                {s.status === 'active' && !s.isCurrent && <Button size="sm" onClick={() => run('current', `${s.name} is now the current year`)}><Star className="mr-1.5 h-3.5 w-3.5" /> Make current</Button>}
                {s.status === 'active' && !s.isCurrent && <Button size="sm" variant="outline" onClick={() => run('close', 'Session closed')}><Lock className="mr-1.5 h-3.5 w-3.5" /> Close</Button>}
                {s.status === 'closed' && <Button size="sm" variant="outline" onClick={() => { setReason(''); setReopenOpen(true); }}><Unlock className="mr-1.5 h-3.5 w-3.5" /> Reopen</Button>}
                {s.status === 'closed' && <Button size="sm" variant="ghost" onClick={() => run('archive', 'Session archived')}><Archive className="mr-1.5 h-3.5 w-3.5" /> Archive</Button>}
              </div>
            )}
          </div>

          {working && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                ['School days', working.workingDays],
                ['Weekly offs', working.weeklyOffs],
                ['Holidays', working.holidays],
                ['Extra working days', working.specialWorkingDays],
              ].map(([label, n]) => (
                <div key={label as string} className="rounded-xl border bg-card p-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-xl font-semibold tabular-nums">{n}</dd>
                </div>
              ))}
            </dl>
          )}

          <div>
            <p className="mb-1.5 text-sm font-medium">Weekly off</p>
            <div className="flex flex-wrap items-center gap-2">
              <WeekdayPicker value={offDays} onChange={setOffDays} disabled={!editable} />
              {editable && offChanged && (
                <Button size="sm" onClick={() => update.mutate({ id, weeklyOffDays: offDays }, { onSuccess: () => toast.success('Saved'), onError: (e) => toast.error(sessionError(e)) })}>Save</Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-2xl">
        <CardContent className="p-4 sm:p-5 space-y-3">
          <h3 className="flex items-center gap-2 font-semibold"><Layers className="h-4 w-4" /> Terms</h3>
          {!terms.length && <p className="text-sm text-muted-foreground">No terms yet.</p>}
          {terms.map((t, i) => (
            <div key={i} className="grid grid-cols-2 xl:grid-cols-[minmax(0,1fr)_8rem_9.5rem_9.5rem_auto] gap-2 items-center rounded-xl border p-2 xl:border-0 xl:p-0">
              <Input aria-label="Term name" className="col-span-2 xl:col-span-1" value={t.name} disabled={!editable} onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select aria-label="Term kind" disabled={!editable} className="rounded-md border bg-background px-3 py-2 text-sm" value={t.kind} onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, kind: e.target.value as TermKind } : x)))}>
                <option value="term">Term</option><option value="semester">Semester</option><option value="trimester">Trimester</option><option value="quarter">Quarter</option>
              </select>
              <Input aria-label="Term starts" type="date" disabled={!editable} value={t.startDate} onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, startDate: e.target.value } : x)))} />
              <Input aria-label="Term ends" type="date" disabled={!editable} value={t.endDate} onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, endDate: e.target.value } : x)))} />
              {editable && <Button size="sm" variant="ghost" aria-label={`Remove ${t.name || 'term'}`} onClick={() => setTerms(terms.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
            </div>
          ))}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setTerms([...terms, { name: `Term ${terms.length + 1}`, kind: 'term', startDate: day(s.startDate), endDate: day(s.endDate) }])}>
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Add term
              </Button>
              <Button size="sm" disabled={replaceTerms.isPending} onClick={() => replaceTerms.mutate({ id, terms }, { onSuccess: () => toast.success('Terms saved'), onError: (e) => toast.error(sessionError(e)) })}>
                Save terms
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-2xl">
        <CardContent className="p-4 sm:p-5 space-y-3">
          <h3 className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4" /> Calendar</h3>
          {editable && (
            <div className="grid grid-cols-2 xl:grid-cols-[9.5rem_9rem_minmax(0,1fr)_auto] gap-2">
              <Input aria-label="Date" type="date" min={day(s.startDate)} max={day(s.endDate)} value={newDay.date} onChange={(e) => setNewDay({ ...newDay, date: e.target.value })} />
              <select aria-label="Kind of day" className="rounded-md border bg-background px-3 py-2 text-sm" value={newDay.kind} onChange={(e) => setNewDay({ ...newDay, kind: e.target.value as CalendarDayKind })}>
                {(Object.keys(DAY_KIND_LABEL) as CalendarDayKind[]).map((k) => <option key={k} value={k}>{DAY_KIND_LABEL[k]}</option>)}
              </select>
              <Input aria-label="Title" className="col-span-2 xl:col-span-1" placeholder="e.g. Diwali" value={newDay.title} onChange={(e) => setNewDay({ ...newDay, title: e.target.value })} />
              <Button
                disabled={!newDay.date || !newDay.title.trim() || addDays.isPending}
                onClick={() => addDays.mutate({ id, days: [newDay] }, {
                  onSuccess: () => { toast.success('Added'); setNewDay({ ...newDay, date: '', title: '' }); },
                  onError: (e) => toast.error(sessionError(e)),
                })}
              >Add</Button>
            </div>
          )}
          {!calendar?.length ? (
            <p className="text-sm text-muted-foreground">No holidays or events yet.</p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {calendar.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-24 shrink-0 text-sm tabular-nums text-muted-foreground">{pretty(d.date)}</span>
                    <span className="truncate text-sm">{d.title}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Pill label={DAY_KIND_LABEL[d.kind]} tone={DAY_KIND_TONE[d.kind]} />
                    {editable && (
                      <Button size="sm" variant="ghost" aria-label={`Remove ${d.title}`} onClick={() => deleteDay.mutate({ id, dayId: d.id }, { onError: (e) => toast.error(sessionError(e)) })}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!editable && !canEdit && <NeutralPill label="View only" />}
        </CardContent>
      </Card>

      <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reopen {s.name}?</DialogTitle>
            <DialogDescription>Marks, attendance and invoices become editable again. The reason is kept in the audit log.</DialogDescription>
          </DialogHeader>
          <textarea
            aria-label="Reason"
            className="flex w-full rounded-md border bg-background px-3 py-2 text-sm min-h-[90px]"
            placeholder="e.g. Correcting Term 2 science marks for Class 9"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            disabled={reason.trim().length < 10 || action.isPending}
            onClick={() => action.mutate({ id, action: 'reopen', reason: reason.trim() }, {
              onSuccess: () => { toast.success('Session reopened'); setReopenOpen(false); },
              onError: (e) => toast.error(sessionError(e)),
            })}
          >Reopen session</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
