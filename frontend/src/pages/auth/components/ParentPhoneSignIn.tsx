import { useEffect, useState } from 'react';
import { Loader2, ArrowRight, Smartphone, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { authClient } from '@/lib/auth.client';
import { AuthShell } from './AuthShell';

const RESEND_AFTER_SECONDS = 30;

type ApiError = { status?: number; code?: string; message?: string } | null | undefined;

/** Plain words for what the server said. Never says whether a number is known. */
function errorText(error: ApiError, step: 'send' | 'verify'): string {
    if (error?.status === 429) return 'Too many tries. Please wait a few minutes and try again.';
    if (error?.code === 'PHONE_LOGIN_UNAVAILABLE') return 'Phone sign-in is not available yet. Please ask your school.';
    if (error?.code === 'PHONE_LOGIN_NOT_ALLOWED') return 'This number belongs to a staff account. Please sign in with email and password.';
    if (step === 'send') return error?.code === 'INVALID_PHONE_NUMBER' ? 'Enter your 10-digit mobile number.' : 'Could not send the code. Please try again.';
    if (error?.status === 403) return 'Too many wrong codes. Ask for a new code.';
    return 'That code did not work. Check it, or ask for a new one.';
}

/**
 * F4: parents sign in with a code sent on WhatsApp to the number the school has
 * for them. The account is made on the first sign-in; there is no password.
 * After the code is accepted the session signal takes them to /home → /parent.
 */
export function ParentPhoneSignIn({ onBack }: { onBack: () => void }) {
    const { toast } = useToast();
    const [stage, setStage] = useState<'number' | 'code'>('number');
    const [digits, setDigits] = useState('');
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [wait, setWait] = useState(0);
    const phoneNumber = `+91${digits}`;
    const validNumber = /^[6-9]\d{9}$/.test(digits);

    useEffect(() => {
        if (wait <= 0) return;
        const t = setTimeout(() => setWait(wait - 1), 1000);
        return () => clearTimeout(t);
    }, [wait]);

    const sendCode = async () => {
        if (!validNumber) return;
        setBusy(true);
        try {
            const { error } = await authClient.$fetch('/phone-number/send-otp', { method: 'POST', body: { phoneNumber } });
            if (error) {
                toast({ variant: 'destructive', title: errorText(error as ApiError, 'send') });
                return;
            }
            setStage('code');
            setCode('');
            setWait(RESEND_AFTER_SECONDS);
        } finally {
            setBusy(false);
        }
    };

    const verify = async (e: React.FormEvent) => {
        e.preventDefault();
        if (code.length !== 6) return;
        setBusy(true);
        try {
            const { error } = await authClient.$fetch('/phone-number/verify', { method: 'POST', body: { phoneNumber, code } });
            if (error) {
                toast({ variant: 'destructive', title: errorText(error as ApiError, 'verify') });
                setCode('');
            }
            // On success better-auth refreshes the session and the page moves on by itself.
        } finally {
            setBusy(false);
        }
    };

    if (stage === 'code') {
        return (
            <AuthShell
                heading={<span className="gradient-text-indic-soft">Enter the code</span>}
                sub={<>If this number is registered with your child's school, a 6-digit code is on its way on WhatsApp to <strong className="text-foreground">+91 {digits.slice(0, 5)} {digits.slice(5)}</strong>.</>}
            >
                <form key="parent-code" onSubmit={verify} className="space-y-[15px]">
                    <div className="space-y-1.5">
                        <Label htmlFor="parent-code">Code</Label>
                        <div className="relative">
                            <ShieldCheck className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                id="parent-code"
                                autoFocus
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
                    <Button type="submit" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" disabled={busy || code.length !== 6}>
                        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                        Sign in
                    </Button>
                    <button type="button" onClick={() => void sendCode()} disabled={busy || wait > 0}
                        className="w-full text-xs font-bold text-primary disabled:text-muted-foreground">
                        {wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}
                    </button>
                    <button type="button" onClick={() => { setStage('number'); setCode(''); }} className="w-full text-xs text-muted-foreground">
                        Change the number
                    </button>
                </form>
            </AuthShell>
        );
    }

    return (
        <AuthShell
            heading={<span className="gradient-text-indic-soft">Parent sign-in</span>}
            sub="Use the mobile number your child's school has for you. We will send a code on WhatsApp."
        >
            <form key="parent-number" onSubmit={(e) => { e.preventDefault(); void sendCode(); }} className="space-y-[15px]">
                <div className="space-y-1.5">
                    <Label htmlFor="parent-phone">Mobile number</Label>
                    <div className="relative">
                        <Smartphone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <span className="absolute left-[42px] top-1/2 -translate-y-1/2 text-sm text-muted-foreground">+91</span>
                        <Input
                            id="parent-phone"
                            autoFocus
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel-national"
                            placeholder="98765 43210"
                            value={digits}
                            onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10})/, '').slice(0, 10))}
                            className="h-12 rounded-[13px] pl-[76px]"
                        />
                    </div>
                    {digits.length === 10 && !validNumber && <p className="text-xs text-destructive">Enter a mobile number starting with 6, 7, 8 or 9.</p>}
                </div>
                <Button type="submit" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" disabled={busy || !validNumber}>
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Send code
                    {!busy && <ArrowRight className="ml-2 h-4 w-4" />}
                </Button>
                <button type="button" onClick={onBack} className="w-full text-xs text-muted-foreground">
                    Staff or student? Sign in with email
                </button>
            </form>
        </AuthShell>
    );
}
