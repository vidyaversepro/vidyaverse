import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2, ArrowRight, Mail, KeyRound, Eye, EyeOff, ShieldCheck, Smartphone } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { signIn, authClient, AUTH_BASE } from '@/lib/auth.client';
import { AuthShell } from './components/AuthShell';
import { ParentPhoneSignIn } from './components/ParentPhoneSignIn';

// Schema for Login
const loginSchema = z.object({
    email: z.string().email('Please enter a valid email address'),
    password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;

// Between the password and the code, better-auth fires its session signal and
// PublicRoute briefly unmounts this page, which would reset React state back to
// the password form. Remember the pending step for as long as the server-side
// challenge lives (better-auth's two_factor cookie: 10 minutes).
const PENDING_2FA_KEY = 'vv-2fa-pending';
const PENDING_2FA_TTL_MS = 10 * 60 * 1000;

function isTwoFactorPending(): boolean {
    try {
        const at = Number(sessionStorage.getItem(PENDING_2FA_KEY));
        return at > 0 && Date.now() - at < PENDING_2FA_TTL_MS;
    } catch {
        return false;
    }
}

function setTwoFactorPending(pending: boolean): void {
    try {
        if (pending) sessionStorage.setItem(PENDING_2FA_KEY, String(Date.now()));
        else sessionStorage.removeItem(PENDING_2FA_KEY);
    } catch {
        // storage unavailable (private mode): the in-memory stage still works
    }
}

export default function LoginPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { toast } = useToast();
    const [isLoading, setIsLoading] = useState(false);
    const [showPw, setShowPw] = useState(false);
    // Accounts with two-factor sign-in get a second step after the password.
    // F4: parents use a phone code instead (`/login?parent=1` opens it directly).
    const [stage, setStage] = useState<'password' | 'code' | 'phone'>(() =>
        isTwoFactorPending() ? 'code' : searchParams.get('parent') === '1' ? 'phone' : 'password');
    const [useBackupCode, setUseBackupCode] = useState(false);
    const [code, setCode] = useState('');
    const [trustDevice, setTrustDevice] = useState(false);
    // OIDC federated flow: Better Auth redirects here with the full authorize query
    // (client_id, response_type, redirect_uri, scope, state, code_challenge…). After
    // sign-in we must loop the browser back to the authorize endpoint to resume.
    const isOidcFlow = searchParams.has('client_id') && searchParams.has('response_type');
    const isFederated = isOidcFlow || searchParams.get('federated') === '1';
    const returnTo = searchParams.get('return_to') || searchParams.get('redirect');

    const {
        register,
        handleSubmit,
        formState: { errors },
    } = useForm<LoginFormData>({
        resolver: zodResolver(loginSchema),
    });

    const continueAfterSignIn = () => {
        setTwoFactorPending(false);
        toast({
            title: 'Welcome back!',
            description: `Logged in successfully`,
        });
        if (isOidcFlow) {
            // Resume the OIDC flow: re-hit authorize (now authenticated)
            // with the original query → Better Auth proceeds to consent.
            window.location.href = `${AUTH_BASE}/api/auth/oauth2/authorize?${searchParams.toString()}`;
        } else if (returnTo) {
            window.location.href = returnTo;
        } else {
            navigate('/home'); // staff area or student area, by membership
        }
    };

    const onSubmit = async (data: LoginFormData) => {
        setIsLoading(true);
        try {
            await signIn.email({
                email: data.email,
                password: data.password,
                fetchOptions: {
                    onSuccess: (ctx: { data?: { twoFactorRedirect?: boolean } }) => {
                        // Password accepted, but no session yet: ask for the code.
                        if (ctx.data?.twoFactorRedirect) {
                            setTwoFactorPending(true);
                            setStage('code');
                            return;
                        }
                        continueAfterSignIn();
                    },
                    onError: (ctx: any) => {
                        toast({
                            variant: 'destructive',
                            title: 'Login failed',
                            description: ctx.error.message || 'Invalid credentials',
                        });
                    }
                }
            });
        } finally {
            setIsLoading(false);
        }
    };

    const onSubmitCode = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = code.replace(/\s+/g, '');
        if (!trimmed) return;
        setIsLoading(true);
        try {
            const { error } = useBackupCode
                ? await authClient.twoFactor.verifyBackupCode({ code: trimmed, trustDevice })
                : await authClient.twoFactor.verifyTotp({ code: trimmed, trustDevice });
            if (error) {
                toast({
                    variant: 'destructive',
                    title: 'That code did not work',
                    description: useBackupCode
                        ? 'Check the backup code. Each one works only once.'
                        : 'Enter the current 6-digit code from your authenticator app.',
                });
                setCode('');
                return;
            }
            continueAfterSignIn();
        } finally {
            setIsLoading(false);
        }
    };

    if (stage === 'phone') {
        return <ParentPhoneSignIn onBack={() => setStage('password')} />;
    }

    if (stage === 'code') {
        return (
            <AuthShell
                heading={<span className="gradient-text-indic-soft">Two-step verification</span>}
                sub={
                    useBackupCode
                        ? 'Enter one of the backup codes you saved when you set up two-step sign-in.'
                        : 'Open your authenticator app and enter the 6-digit code for Vidyaverse Pro.'
                }
            >
                <form key="code-step" onSubmit={onSubmitCode} className="space-y-[15px]">
                    <div className="space-y-1.5">
                        <Label htmlFor="code">{useBackupCode ? 'Backup code' : 'Verification code'}</Label>
                        <div className="relative">
                            <ShieldCheck className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                id="code"
                                autoFocus
                                autoComplete="one-time-code"
                                inputMode={useBackupCode ? 'text' : 'numeric'}
                                maxLength={useBackupCode ? 32 : 6}
                                placeholder={useBackupCode ? 'xxxxx-xxxxx' : '123456'}
                                value={code}
                                onChange={(e) => setCode(useBackupCode ? e.target.value : e.target.value.replace(/\D/g, ''))}
                                className="h-12 rounded-[13px] pl-[42px] tracking-[0.3em] font-mono"
                            />
                        </div>
                    </div>

                    <label className="flex items-center gap-2 text-sm text-muted-foreground select-none">
                        <input
                            type="checkbox"
                            checked={trustDevice}
                            onChange={(e) => setTrustDevice(e.target.checked)}
                            className="h-4 w-4 rounded border-input"
                        />
                        Trust this device for 30 days
                    </label>

                    <Button type="submit" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" disabled={isLoading || !code}>
                        {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                        Verify and sign in
                    </Button>

                    <button
                        type="button"
                        onClick={() => { setUseBackupCode(!useBackupCode); setCode(''); }}
                        className="w-full text-xs font-bold text-primary"
                    >
                        {useBackupCode ? 'Use the authenticator app instead' : 'Lost your phone? Use a backup code'}
                    </button>
                    <button
                        type="button"
                        onClick={() => { setTwoFactorPending(false); setStage('password'); setCode(''); }}
                        className="w-full text-xs text-muted-foreground"
                    >
                        Back to sign in
                    </button>
                </form>
            </AuthShell>
        );
    }

    return (
        <AuthShell
            heading={
                <span className="gradient-text-indic-soft">
                    {isFederated ? 'Sign in to continue' : 'Welcome back'}
                </span>
            }
            sub={
                isFederated
                    ? 'An application is requesting access to your Vidyaverse account.'
                    : 'Sign in to your Vidyaverse account.'
            }
            footer={
                <>
                    New to Vidyaverse?{' '}
                    <Link to="/register" className="text-primary font-bold">
                        Create an account
                    </Link>
                </>
            }
        >
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-[15px]">
                <div className="space-y-1.5">
                    <Label htmlFor="email">Email</Label>
                    <div className="relative">
                        <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                            id="email"
                            type="email"
                            placeholder="you@example.com"
                            {...register('email')}
                            className={`h-12 rounded-[13px] pl-[42px] ${errors.email ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                        />
                    </div>
                    {errors.email && (
                        <p className="text-xs text-destructive">{errors.email.message}</p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                        <Label htmlFor="password">Password</Label>
                        <Link to="/forgot-password" className="text-xs font-bold text-primary">
                            Forgot?
                        </Link>
                    </div>
                    <div className="relative">
                        <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                            id="password"
                            type={showPw ? 'text' : 'password'}
                            placeholder="••••••••"
                            {...register('password')}
                            className={`h-12 rounded-[13px] pl-[42px] pr-10 ${errors.password ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                        />
                        <button
                            type="button"
                            onClick={() => setShowPw(!showPw)}
                            aria-label={showPw ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                        >
                            {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                    </div>
                    {errors.password && (
                        <p className="text-xs text-destructive">{errors.password.message}</p>
                    )}
                </div>

                <Button type="submit" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold mt-1.5" disabled={isLoading}>
                    {isLoading ? (
                        <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Signing in...
                        </>
                    ) : (
                        <>
                            Sign in
                            <ArrowRight className="ml-2 h-4 w-4" />
                        </>
                    )}
                </Button>
            </form>
            {!isFederated && (
                <Button type="button" variant="outline" onClick={() => setStage('phone')}
                    className="w-full h-[46px] rounded-[14px] text-[14px] font-semibold mt-3">
                    <Smartphone className="mr-2 h-4 w-4" />
                    Parent? Sign in with your phone
                </Button>
            )}
        </AuthShell>
    );
}
