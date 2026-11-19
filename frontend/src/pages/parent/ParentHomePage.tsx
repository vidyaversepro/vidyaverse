import { useNavigate } from 'react-router-dom';
import { LogOut, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSession, signOut } from '@/lib/auth.client';

/**
 * F4: where a parent lands after phone sign-in. Phase 5 replaces this with the
 * portal (child switcher, attendance, homework, fees, notices).
 */
export default function ParentHomePage() {
    const navigate = useNavigate();
    const { data: session } = useSession();
    const user = session?.user as { name?: string; phoneNumber?: string | null } | undefined;
    const phone = user?.phoneNumber ?? '';

    const leave = () => signOut({ fetchOptions: { onSuccess: () => navigate('/login?parent=1') } });

    return (
        <main className="min-h-screen bg-background flex items-center justify-center px-4 py-10">
            <section className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm space-y-5">
                <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <Smartphone className="h-5 w-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                        <h1 className="text-lg font-semibold text-foreground truncate">Namaste{user?.name && user.name !== phone ? `, ${user.name}` : ''}</h1>
                        {phone && <p className="text-sm text-muted-foreground">Signed in with {phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}</p>}
                    </div>
                </div>
                <p className="text-sm text-muted-foreground">
                    Your child's attendance, homework, results, fees and school notices will appear here soon.
                    Until then, the school keeps sending updates on WhatsApp.
                </p>
                <Button variant="outline" className="w-full" onClick={() => void leave()}>
                    <LogOut className="mr-2 h-4 w-4" /> Sign out
                </Button>
            </section>
        </main>
    );
}
