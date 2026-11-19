import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { Loader2, KeyRound, ShieldCheck, Copy, Download, CheckCircle2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { authClient, useSession, AUTH_BASE } from '@/lib/auth.client';
import { AuthShell } from '@/pages/auth/components/AuthShell';

/**
 * Two-step sign-in enrolment. Admin accounts are sent here by the API
 * (403 MFA_ENROLLMENT_REQUIRED, see lib/api.ts) or by the OIDC authorize gate,
 * and cannot use the rest of the app until they finish. Anyone else may opt in.
 */

type Step = 'password' | 'scan' | 'done';

/** Only same-app paths, or the OIDC authorize endpoint on our own API host. */
function safeDestination(next: string | null, returnTo: string | null, fallback: string): string {
    if (returnTo && AUTH_BASE && returnTo.startsWith(`${AUTH_BASE}/api/auth/oauth2/authorize?`)) return returnTo;
    if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/security/')) return next;
    return fallback;
}

export default function TwoFactorSetupPage() {
    const [searchParams] = useSearchParams();
    const { toast } = useToast();
    const { data: session } = useSession();
    const user = session?.user as { email?: string; globalRole?: string; twoFactorEnabled?: boolean } | undefined;

    const [step, setStep] = useState<Step>('password');
    const [password, setPassword] = useState('');
    const [totpURI, setTotpURI] = useState('');
    const [qrDataUrl, setQrDataUrl] = useState('');
    const [backupCodes, setBackupCodes] = useState<string[]>([]);
    const [savedCodes, setSavedCodes] = useState(false);
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);

    const isAdmin = user?.globalRole === 'super_admin' || user?.globalRole === 'admin';
    const destination = safeDestination(
        searchParams.get('next'),
        searchParams.get('return_to'),
        '/home', // staff area or student area, by membership
    );
    const manualKey = useMemo(() => {
        try {
            return new URL(totpURI).searchParams.get('secret') ?? '';
        } catch {
            return '';
        }
    }, [totpURI]);

    useEffect(() => {
        if (user?.twoFactorEnabled && step === 'password') setStep('done');
    }, [user?.twoFactorEnabled, step]);

    useEffect(() => {
        if (!totpURI) return;
        QRCode.toDataURL(totpURI, { margin: 1, width: 220 }).then(setQrDataUrl).catch(() => setQrDataUrl(''));
    }, [totpURI]);

    const startEnrolment = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            const { data, error } = await authClient.twoFactor.enable({ password });
            if (error || !data) {
                toast({ variant: 'destructive', title: 'Could not start set-up', description: error?.message || 'Check your password and try again.' });
                return;
            }
            setPassword('');
            setTotpURI(data.totpURI);
            setBackupCodes(data.backupCodes);
            setStep('scan');
        } finally {
            setBusy(false);
        }
    };

    const confirmCode = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            const { error } = await authClient.twoFactor.verifyTotp({ code: code.trim() });
            if (error) {
                toast({ variant: 'destructive', title: 'That code did not work', description: 'Enter the current 6-digit code shown in your authenticator app.' });
                setCode('');
                return;
            }
            setTotpURI('');
            setStep('done');
            toast({ title: 'Two-step sign-in is on', description: 'You will be asked for a code each time you sign in.' });
        } finally {
            setBusy(false);
        }
    };

    const copyCodes = async () => {
        await navigator.clipboard.writeText(backupCodes.join('\n'));
        toast({ title: 'Backup codes copied' });
    };

    const downloadCodes = () => {
        const text = `Vidyaverse Pro backup codes for ${user?.email ?? 'your account'}\nEach code works once.\n\n${backupCodes.join('\n')}\n`;
        const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'vidyaverse-backup-codes.txt';
        a.click();
        URL.revokeObjectURL(url);
    };

    if (step === 'done') {
        return (
            <AuthShell
                statusIcon={<CheckCircle2 className="w-[30px] h-[30px]" />}
                statusTone="var(--tone-green-fg)"
                statusBg="var(--tone-green-bg)"
                heading={<span className="gradient-text-indic-soft">Two-step sign-in is on</span>}
                sub="Your account is protected with a code from your authenticator app."
            >
                {/* Full navigation: the session changed, and the destination may be the API's authorize endpoint. */}
                <Button className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" onClick={() => window.location.assign(destination)}>
                    Continue
                </Button>
            </AuthShell>
        );
    }

    if (step === 'scan') {
        return (
            <AuthShell
                heading={<span className="gradient-text-indic-soft">Scan with your authenticator</span>}
                sub="Use Google Authenticator, Microsoft Authenticator or any TOTP app, then enter the code it shows."
            >
                <div className="space-y-5">
                    <div className="flex flex-col items-center gap-3">
                        {qrDataUrl ? (
                            <img src={qrDataUrl} alt="QR code for your authenticator app" className="h-[220px] w-[220px] rounded-xl border bg-white p-2" />
                        ) : (
                            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                        )}
                        <div className="text-center">
                            <p className="text-xs text-muted-foreground">Can't scan? Enter this key in the app:</p>
                            <code className="mt-1 block break-all rounded-md bg-muted px-3 py-2 font-mono text-sm tracking-wider">{manualKey}</code>
                        </div>
                    </div>

                    <div className="rounded-xl border p-4 space-y-3">
                        <div>
                            <p className="text-sm font-bold">Backup codes</p>
                            <p className="text-xs text-muted-foreground">
                                If you lose your phone, each of these signs you in once. Keep them somewhere safe — they are not shown again.
                            </p>
                        </div>
                        <ul className="grid grid-cols-2 gap-1.5 font-mono text-sm">
                            {backupCodes.map((c) => <li key={c} className="rounded bg-muted px-2 py-1 text-center">{c}</li>)}
                        </ul>
                        <div className="flex gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={copyCodes}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy</Button>
                            <Button type="button" variant="outline" size="sm" onClick={downloadCodes}><Download className="mr-1.5 h-3.5 w-3.5" />Download</Button>
                        </div>
                        <label className="flex items-center gap-2 text-sm select-none">
                            <input type="checkbox" checked={savedCodes} onChange={(e) => setSavedCodes(e.target.checked)} className="h-4 w-4 rounded border-input" />
                            I have saved my backup codes
                        </label>
                    </div>

                    <form onSubmit={confirmCode} className="space-y-3">
                        <div className="space-y-1.5">
                            <Label htmlFor="totp">6-digit code</Label>
                            <div className="relative">
                                <ShieldCheck className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                                <Input
                                    id="totp"
                                    autoComplete="one-time-code"
                                    inputMode="numeric"
                                    maxLength={6}
                                    placeholder="123456"
                                    value={code}
                                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                                    className="h-12 rounded-[13px] pl-[42px] tracking-[0.3em] font-mono"
                                />
                            </div>
                        </div>
                        <Button type="submit" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" disabled={busy || code.length !== 6 || !savedCodes}>
                            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                            Turn on two-step sign-in
                        </Button>
                    </form>
                </div>
            </AuthShell>
        );
    }

    return (
        <AuthShell
            heading={<span className="gradient-text-indic-soft">Set up two-step sign-in</span>}
            sub={
                isAdmin || searchParams.has('next') || searchParams.has('return_to')
                    ? 'Administrator accounts need a code from an authenticator app as well as a password. It takes about a minute.'
                    : 'Add a code from an authenticator app to your password, so a stolen password alone cannot open your account.'
            }
        >
            <form onSubmit={startEnrolment} className="space-y-[15px]">
                <div className="space-y-1.5">
                    <Label htmlFor="password">Confirm your password</Label>
                    <div className="relative">
                        <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                            id="password"
                            type="password"
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="h-12 rounded-[13px] pl-[42px]"
                        />
                    </div>
                </div>
                <Button type="submit" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" disabled={busy || !password}>
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Continue
                </Button>
            </form>
        </AuthShell>
    );
}
