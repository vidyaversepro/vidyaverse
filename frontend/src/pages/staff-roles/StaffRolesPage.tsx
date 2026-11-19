import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Plus, Archive, Users, Lock, Save } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { PageHeader } from '@/components/shared/PageHeader';
import { useSession } from '@/lib/auth.client';
import { NeutralPill, Pill, TONE } from '@/components/shared/Pill';
import {
  roleError, useMyPermissions, useAccessCatalog, useAccessRoles, useStaffMembers,
  useCreateAccessRole, useUpdateAccessRole, useArchiveAccessRole, useSetMemberRoles,
  type AccessCatalog, type AccessRole, type BaseRole, type StaffMember,
} from '@/lib/queries/access-roles/access-roles-queries';

const BUILT_IN_LABEL: Record<string, string> = { main_admin: 'Main admin', school_admin: 'School admin', teacher: 'Teacher' };
const BASE_LABEL: Record<BaseRole, string> = { school_admin: 'Whole school', teacher: 'Own classes only' };
const BASE_HELP: Record<BaseRole, string> = {
  school_admin: 'Inside the modules below, sees every class and student.',
  teacher: 'Inside the modules below, sees only the classes and sections they are assigned to.',
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Checkbox grid of every permission, grouped by module. */
function PermissionGrid({ catalog, value, onChange, held, disabled }: {
  catalog: AccessCatalog; value: Set<string>; onChange: (v: Set<string>) => void; held: Set<string>; disabled?: boolean;
}) {
  const toggle = (p: string, on: boolean) => {
    const next = new Set(value);
    if (on) next.add(p); else next.delete(p);
    onChange(next);
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {catalog.modules.map((m) => {
        const count = m.actions.filter((a) => value.has(a.permission)).length;
        return (
          <fieldset key={m.key} className="rounded-xl border p-3">
            <legend className="px-1 text-sm font-semibold">
              {m.label} {count > 0 && <span className="font-normal text-muted-foreground">· {count}/{m.actions.length}</span>}
            </legend>
            <div className="mt-1 flex flex-col gap-2">
              {m.actions.map((a) => {
                const id = `perm-${a.permission}`;
                // You can only give what you hold (the API refuses the rest).
                const locked = disabled || (!held.has(a.permission) && !value.has(a.permission));
                return (
                  <label key={a.permission} htmlFor={id} className={`flex items-start gap-2 text-sm ${locked ? 'opacity-60' : 'cursor-pointer'}`}>
                    <Checkbox id={id} className="mt-0.5" checked={value.has(a.permission)} disabled={locked} onCheckedChange={(c) => toggle(a.permission, c === true)} />
                    <span className="min-w-0">
                      <span className="font-medium capitalize">{a.action}</span>
                      <span className="block text-xs text-muted-foreground">{a.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

function BaseRolePicker({ value, onChange, disabled }: { value: BaseRole; onChange: (v: BaseRole) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1">
      <label className="text-sm font-medium" htmlFor="base-role">Reach inside those modules</label>
      <select id="base-role" disabled={disabled} className="w-full rounded-md border bg-background px-3 py-2 text-sm sm:w-auto" value={value} onChange={(e) => onChange(e.target.value as BaseRole)}>
        {(Object.keys(BASE_LABEL) as BaseRole[]).map((b) => <option key={b} value={b}>{BASE_LABEL[b]}</option>)}
      </select>
      <p className="text-xs text-muted-foreground">{BASE_HELP[value]}</p>
    </div>
  );
}

function RoleDetail({ role, catalog, held, canManage }: { role: AccessRole; catalog: AccessCatalog; held: Set<string>; canManage: boolean }) {
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? '');
  const [baseRole, setBaseRole] = useState<BaseRole>(role.baseRole);
  const [perms, setPerms] = useState(new Set(role.permissions));
  useEffect(() => {
    setName(role.name); setDescription(role.description ?? ''); setBaseRole(role.baseRole); setPerms(new Set(role.permissions));
  }, [role]);
  const update = useUpdateAccessRole();
  const archive = useArchiveAccessRole();
  const editable = canManage && !role.archivedAt;
  const dirty = name !== role.name || description !== (role.description ?? '') || baseRole !== role.baseRole
    || perms.size !== role.permissions.length || role.permissions.some((p) => !perms.has(p));

  const save = () => update.mutate(
    { id: role.id, name: name.trim(), description: description.trim() || null, baseRole, permissions: [...perms] },
    { onSuccess: () => toast.success('Role saved'), onError: (e) => toast.error(roleError(e)) },
  );

  return (
    <Card className="rounded-2xl">
      <CardContent className="space-y-4 p-3 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <Input aria-label="Role name" value={name} disabled={!editable} onChange={(e) => setName(e.target.value)} className="text-base font-semibold" />
            <Input aria-label="Description" placeholder="What this person does" value={description} disabled={!editable} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            {editable && (
              <Button onClick={save} disabled={!dirty || perms.size === 0 || update.isPending}><Save className="mr-2 h-4 w-4" /> Save</Button>
            )}
            {editable && (
              <Button
                variant="outline"
                disabled={archive.isPending}
                onClick={() => archive.mutate(role.id, { onSuccess: () => toast.success('Role archived'), onError: (e) => toast.error(roleError(e)) })}
              >
                <Archive className="mr-2 h-4 w-4" /> Archive
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <NeutralPill label={plural(role.members, 'person')} />
          <NeutralPill label={plural(perms.size, 'permission')} />
          {role.archivedAt && <Pill label="archived" tone={TONE.indigo} />}
        </div>
        <BaseRolePicker value={baseRole} onChange={setBaseRole} disabled={!editable} />
        <PermissionGrid catalog={catalog} value={perms} onChange={setPerms} held={held} disabled={!editable} />
      </CardContent>
    </Card>
  );
}

function BuiltInDetail({ role, catalog }: { role: string; catalog: AccessCatalog }) {
  const perms = new Set(catalog.builtIn.find((b) => b.role === role)?.permissions ?? []);
  return (
    <Card className="rounded-2xl">
      <CardContent className="space-y-4 p-3 sm:p-5">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold"><Lock className="h-4 w-4 shrink-0" /> {BUILT_IN_LABEL[role]} (built in)</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Built-in roles work exactly as before. This is what they can do, for comparison. To narrow someone's access, give them a custom role.
          </p>
        </div>
        <PermissionGrid catalog={catalog} value={perms} onChange={() => undefined} held={perms} disabled />
      </CardContent>
    </Card>
  );
}

function NewRoleDialog({ open, onOpenChange, catalog, held, onCreated }: {
  open: boolean; onOpenChange: (v: boolean) => void; catalog: AccessCatalog; held: Set<string>; onCreated: (id: string) => void;
}) {
  const [template, setTemplate] = useState('');
  const [name, setName] = useState('');
  const [baseRole, setBaseRole] = useState<BaseRole>('teacher');
  const create = useCreateAccessRole();
  const tpl = catalog.templates.find((t) => t.key === template);
  const missing = tpl ? tpl.permissions.filter((p) => !held.has(p)) : [];
  useEffect(() => {
    if (open) { setTemplate(''); setName(''); setBaseRole('teacher'); }
  }, [open]);
  const pick = (key: string) => {
    setTemplate(key);
    const t = catalog.templates.find((x) => x.key === key);
    if (t) { setName(t.name); setBaseRole(t.baseRole); }
  };
  // A blank role starts with one view permission the creator holds; they tick the rest after.
  const blankStart = ['students.view', 'notices.view', 'classes.view'].find((p) => held.has(p)) ?? [...held][0];
  const submit = () => create.mutate(
    tpl
      ? { template: tpl.key, name: name.trim(), baseRole, permissions: tpl.permissions.filter((p) => held.has(p)) }
      : { name: name.trim(), baseRole, permissions: blankStart ? [blankStart] : [] },
    {
      onSuccess: (r) => { toast.success('Role created'); onOpenChange(false); onCreated(r.id); },
      onError: (e) => toast.error(roleError(e)),
    },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New staff role</DialogTitle>
          <DialogDescription>Start from a template and adjust it, or start blank.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[{ key: '', name: 'Blank role', description: 'Tick the permissions yourself.' }, ...catalog.templates].map((t) => (
              <button
                key={t.key || 'blank'}
                type="button"
                aria-pressed={template === t.key}
                onClick={() => pick(t.key)}
                className={`rounded-xl border p-3 text-left text-sm transition-colors ${template === t.key ? 'border-foreground/40 bg-muted' : 'hover:bg-muted/60'}`}
              >
                <span className="font-medium">{t.name}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{t.description}</span>
              </button>
            ))}
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="new-role-name">Name</label>
            <Input id="new-role-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Librarian" />
          </div>
          <BaseRolePicker value={baseRole} onChange={setBaseRole} />
          {missing.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Left out, because you do not hold them yourself: {missing.join(', ')}.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={submit} disabled={name.trim().length < 2 || create.isPending}>Create role</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MemberRolesDialog({ member, roles, onClose }: { member: StaffMember | null; roles: AccessRole[]; onClose: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => { setPicked(new Set(member?.customRoles.map((r) => r.id) ?? [])); }, [member]);
  const setRoles = useSetMemberRoles();
  const live = roles.filter((r) => !r.archivedAt);
  const save = () => member && setRoles.mutate(
    { membershipId: member.membershipId, roleIds: [...picked] },
    { onSuccess: () => { toast.success('Roles updated'); onClose(); }, onError: (e) => toast.error(roleError(e)) },
  );
  return (
    <Dialog open={!!member} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Roles for {member?.name || member?.email}</DialogTitle>
          <DialogDescription>
            Their permissions add up across the roles you tick. With none ticked they are a plain teacher.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {live.length === 0 && <p className="text-sm text-muted-foreground">No roles yet. Create one on the Roles tab.</p>}
          {live.map((r) => (
            <label key={r.id} htmlFor={`assign-${r.id}`} className="flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm">
              <Checkbox
                id={`assign-${r.id}`} className="mt-0.5" checked={picked.has(r.id)}
                onCheckedChange={(c) => { const n = new Set(picked); if (c === true) n.add(r.id); else n.delete(r.id); setPicked(n); }}
              />
              <span className="min-w-0">
                <span className="font-medium">{r.name}</span>
                <span className="block text-xs text-muted-foreground">{BASE_LABEL[r.baseRole]} · {plural(r.permissions.length, 'permission')}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={setRoles.isPending}>Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StaffTab({ roles, canManage, myUserId }: { roles: AccessRole[]; canManage: boolean; myUserId?: string }) {
  const { data: members, isLoading } = useStaffMembers();
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [query, setQuery] = useState('');
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const q = query.trim().toLowerCase();
  const shown = (members ?? []).filter((m) => !q
    || `${m.name ?? ''} ${m.email} ${m.customRoles.map((r) => r.name).join(' ')} ${BUILT_IN_LABEL[m.role] ?? m.role}`.toLowerCase().includes(q));
  return (
    <Card className="rounded-2xl">
      <CardContent className="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b p-3 sm:px-5">
          <Input
            aria-label="Search staff" placeholder="Search by name, email or role" value={query}
            onChange={(e) => setQuery(e.target.value)} className="w-full sm:max-w-sm"
          />
          <span className="text-xs text-muted-foreground">{shown.length} of {plural(members?.length ?? 0, 'staff member')}</span>
        </div>
        <ul className="divide-y">
          {shown.map((m) => {
            const changeable = canManage && m.role !== 'main_admin' && m.userId !== myUserId;
            return (
              <li key={m.membershipId} className="flex flex-wrap items-center justify-between gap-3 p-3 sm:px-5">
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.name || m.email}</p>
                  <p className="truncate text-xs text-muted-foreground">{m.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {m.customRoles.length
                    ? m.customRoles.map((r) => <Pill key={r.id} label={r.name} tone={TONE.peacock} />)
                    : <NeutralPill label={BUILT_IN_LABEL[m.role] ?? m.role} />}
                  {changeable && <Button size="sm" variant="outline" onClick={() => setEditing(m)}>Change</Button>}
                </div>
              </li>
            );
          })}
          {!shown.length && <li className="p-5 text-sm text-muted-foreground">{members?.length ? 'No one matches.' : 'No staff yet.'}</li>}
        </ul>
      </CardContent>
      <MemberRolesDialog member={editing} roles={roles} onClose={() => setEditing(null)} />
    </Card>
  );
}

export default function StaffRolesPage() {
  const { data: me } = useMyPermissions();
  const { data: catalog } = useAccessCatalog();
  const { data: roles, isLoading } = useAccessRoles();
  const held = useMemo(() => new Set(me?.permissions ?? []), [me]);
  const canManage = held.has('roles.manage');
  const [selected, setSelected] = useState<string>();
  const [createOpen, setCreateOpen] = useState(false);
  const { data: authSession } = useSession();
  const myUserId = authSession?.user?.id;

  useEffect(() => {
    if (!selected && roles) setSelected(roles[0]?.id ?? 'builtin:school_admin');
  }, [roles, selected]);
  const current = roles?.find((r) => r.id === selected);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader
        breadcrumb={[{ label: 'System' }, { label: 'Staff Roles' }]}
        title="Staff Roles"
        description="Give staff only what their job needs: a librarian sees the library, an accountant the fees. Built-in roles are unchanged."
        action={canManage && catalog ? <Button onClick={() => setCreateOpen(true)}><Plus className="mr-2 h-4 w-4" /> New role</Button> : undefined}
      />

      <Tabs defaultValue="roles">
        <TabsList>
          <TabsTrigger value="roles"><ShieldCheck className="mr-2 h-4 w-4" /> Roles</TabsTrigger>
          <TabsTrigger value="staff"><Users className="mr-2 h-4 w-4" /> Staff</TabsTrigger>
        </TabsList>

        <TabsContent value="roles" className="mt-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            <Card className="h-fit rounded-2xl">
              <CardContent className="space-y-4 p-3 sm:p-4">
                <section>
                  <h3 className="mb-2 text-sm font-semibold">Custom roles</h3>
                  {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !roles?.length ? (
                    <p className="text-sm text-muted-foreground">None yet.{canManage ? ' Start from a template with New role.' : ''}</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {roles.map((r) => (
                        <li key={r.id}>
                          <button
                            type="button" onClick={() => setSelected(r.id)} aria-current={r.id === selected}
                            className={`w-full rounded-xl border p-3 text-left transition-colors ${r.id === selected ? 'border-foreground/40 bg-muted' : 'bg-card hover:bg-muted/60'}`}
                          >
                            <span className="block font-medium">{r.name}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {plural(r.members, 'person')} · {plural(r.permissions.length, 'permission')}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section>
                  <h3 className="mb-2 text-sm font-semibold">Built in</h3>
                  <ul className="flex flex-col gap-2">
                    {Object.keys(BUILT_IN_LABEL).map((b) => (
                      <li key={b}>
                        <button
                          type="button" onClick={() => setSelected(`builtin:${b}`)} aria-current={selected === `builtin:${b}`}
                          className={`flex w-full items-center gap-2 rounded-xl border p-3 text-left text-sm transition-colors ${selected === `builtin:${b}` ? 'border-foreground/40 bg-muted' : 'bg-card hover:bg-muted/60'}`}
                        >
                          <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> {BUILT_IN_LABEL[b]}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              </CardContent>
            </Card>
            {catalog && current && <RoleDetail role={current} catalog={catalog} held={held} canManage={canManage} />}
            {catalog && selected?.startsWith('builtin:') && <BuiltInDetail role={selected.slice(8)} catalog={catalog} />}
          </div>
        </TabsContent>

        <TabsContent value="staff" className="mt-4">
          <StaffTab roles={roles ?? []} canManage={canManage} myUserId={myUserId} />
        </TabsContent>
      </Tabs>

      {catalog && (
        <NewRoleDialog open={createOpen} onOpenChange={setCreateOpen} catalog={catalog} held={held} onCreated={setSelected} />
      )}
    </div>
  );
}
