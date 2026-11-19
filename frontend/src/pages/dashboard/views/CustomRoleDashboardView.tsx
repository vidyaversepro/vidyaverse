import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/PageHeader';
import { Pill, TONE } from '@/components/shared/Pill';
import { adminNavGroups } from '@/components/layout/nav-config';

interface Props {
  roles: Array<{ key: string; name: string }>;
  permissions: string[];
}

/** Home page for staff holding custom roles (F3): the pages their roles open. */
export default function CustomRoleDashboardView({ roles, permissions }: Props) {
  const held = new Set(permissions);
  const groups = adminNavGroups
    .map((g) => ({
      title: g.title,
      items: g.items.filter((i) => i.href !== '/app/dashboard' && i.permission && i.permission !== 'platform' && held.has(i.permission)),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader breadcrumb={[{ label: 'Home' }]} title="Welcome" description="These are the parts of the school system your role covers." />
      <div className="flex flex-wrap gap-2">
        {roles.map((r) => <Pill key={r.key} label={r.name} tone={TONE.peacock} />)}
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">Your role does not open any pages yet. Ask your school admin.</p>
      ) : (
        groups.map((g) => (
          <section key={g.title} className="space-y-2">
            <h2 className="text-sm font-semibold text-muted-foreground">{g.title}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((i) => (
                <Link key={i.href} to={i.href} className="group">
                  <Card className="rounded-2xl transition-colors group-hover:bg-muted/60">
                    <CardContent className="flex items-center gap-3 p-4">
                      <i.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
                      <span className="flex-1 font-medium">{i.label}</span>
                      <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
