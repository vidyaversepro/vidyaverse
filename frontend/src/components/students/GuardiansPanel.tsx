import { useState } from 'react';
import { Phone, Star, Trash2, UserPlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useMyPermissions } from '@/lib/queries/access-roles/access-roles-queries';
import {
    GUARDIAN_ROLE_LABELS, type GuardianRole, guardianError,
    useAddGuardian, useMakeGuardianPrimary, useRemoveGuardian, useStudentGuardians,
} from '@/lib/queries/guardians/guardian-queries';

const selectCls = 'w-full h-10 bg-background border border-input rounded-md px-3 text-sm focus:ring-2 focus:ring-ring outline-none';

/**
 * F4: the people who can sign in to the parent portal for this student and get
 * the school's WhatsApp messages. Numbers on the student record (primary mobile,
 * guardian phone) appear here by themselves; others can be added by hand.
 */
export function GuardiansPanel({ studentId }: { studentId: string }) {
    const { toast } = useToast();
    const { data: guardians, isLoading } = useStudentGuardians(studentId);
    const canManage = !!useMyPermissions().data?.permissions.includes('students.manage');
    const add = useAddGuardian(studentId);
    const makePrimary = useMakeGuardianPrimary(studentId);
    const remove = useRemoveGuardian(studentId);
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState({ firstName: '', phone: '', role: 'mother' as GuardianRole });

    const submit = async () => {
        try {
            await add.mutateAsync({ firstName: form.firstName.trim(), phone: form.phone.trim(), role: form.role });
            toast({ title: 'Guardian added' });
            setForm({ firstName: '', phone: '', role: 'mother' });
            setAdding(false);
        } catch (err) {
            toast({ variant: 'destructive', title: guardianError(err, 'Could not add the guardian') });
        }
    };

    return (
        <section className="mt-8 rounded-lg border border-border p-4 md:p-5 space-y-4" aria-labelledby="guardians-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h4 id="guardians-heading" className="font-semibold text-foreground">Guardians</h4>
                    <p className="text-sm text-muted-foreground">
                        They can sign in to the parent portal with a code sent to this number. Numbers saved on the student appear here by themselves.
                    </p>
                </div>
                {canManage && !adding && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
                        <UserPlus className="mr-1.5 h-4 w-4" /> Add guardian
                    </Button>
                )}
            </div>

            {isLoading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
            ) : !guardians?.length ? (
                <p className="text-sm text-muted-foreground">
                    No guardians yet. Save a primary mobile number on the Contact tab, or add one here.
                </p>
            ) : (
                <ul className="divide-y divide-border">
                    {guardians.map((g) => (
                        <li key={g.linkId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                            <div className="min-w-0 flex-1">
                                <p className="font-medium text-foreground">
                                    {[g.firstName, g.lastName].filter(Boolean).join(' ')}
                                    <span className="ml-2 text-sm font-normal text-muted-foreground">{GUARDIAN_ROLE_LABELS[g.role] ?? g.role}</span>
                                </p>
                                <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                                    <Phone className="h-3.5 w-3.5" aria-hidden /> {g.phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                                {g.isPrimary && <Badge>Primary</Badge>}
                                {g.fromStudentRecord && <Badge variant="secondary">From student record</Badge>}
                                <Badge variant="outline">{g.hasLogin ? 'Uses parent portal' : 'Not signed in yet'}</Badge>
                            </div>
                            {canManage && (
                                <div className="flex items-center gap-1">
                                    {!g.isPrimary && (
                                        <Button type="button" variant="ghost" size="sm" disabled={makePrimary.isPending}
                                            onClick={() => makePrimary.mutate(g.linkId, { onError: (e) => toast({ variant: 'destructive', title: guardianError(e, 'Could not change the primary guardian') }) })}>
                                            <Star className="mr-1 h-4 w-4" /> Make primary
                                        </Button>
                                    )}
                                    {!g.fromStudentRecord && (
                                        <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${g.firstName}`} disabled={remove.isPending}
                                            onClick={() => remove.mutate(g.linkId, { onError: (e) => toast({ variant: 'destructive', title: guardianError(e, 'Could not remove the guardian') }) })}>
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    )}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            {guardians?.some((g) => g.fromStudentRecord) && (
                <p className="text-xs text-muted-foreground">
                    To change or remove a guardian from the student record, edit the number on the Contact or Family tab.
                </p>
            )}

            {adding && (
                <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }}>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Name</span>
                        <Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} placeholder="e.g. Sunita Sharma" />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Mobile number</span>
                        <Input value={form.phone} inputMode="tel" onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="10 digit number" />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Relation</span>
                        <select className={selectCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as GuardianRole })}>
                            {Object.entries(GUARDIAN_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>
                    <div className="flex gap-2">
                        <Button type="button" onClick={() => void submit()} disabled={add.isPending || !form.firstName.trim() || !form.phone.trim()}>
                            {add.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Add
                        </Button>
                        <Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
                    </div>
                </div>
            )}
        </section>
    );
}
