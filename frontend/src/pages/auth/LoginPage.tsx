import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2, ArrowRight, Mail, KeyRound, Eye, EyeOff } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { signIn, authClient, AUTH_BASE } from '@/lib/auth.client';
import { AuthShell } from './components/AuthShell';

// Schema for Login
const loginSchema = z.object({
    email: z.string().email('Please enter a valid email address'),
    password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;

export default function LoginPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { toast } = useToast();
    const [isLoading, setIsLoading] = useState(false);
    const [showPw, setShowPw] = useState(false);
    // OIDC federated flow: Better Auth redirects here with the full authorize query
    // (client_id, response_type, redirect_uri, scope, state, code_challenge…). After
    // sign-in we must loop the browser back to the authorize endpoint to resume.
    const isOidcFlow = searchParams.has('client_id') && searchParams.has('response_type');
    const isFederated = isOidcFlow || searchParams.get('federated') === '1';
    const returnTo = searchParams.get('return_to') || searchParams.get('redirect');

    const {
        register,
        handleSubmit,
        getValues,
        formState: { errors },
    } = useForm<LoginFormData>({
        resolver: zodResolver(loginSchema),
    });

    // "Continue with Google" is built in only when the API has Google credentials
    // (VITE_GOOGLE_SIGNIN=true at build time); otherwise the button would lead nowhere.
    const googleEnabled = import.meta.env.VITE_GOOGLE_SIGNIN === 'true';
    // Email sign-in code (better-auth emailOTP, backend/src/lib/auth.ts).
    const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
    const [code, setCode] = useState('');
    const [codeBusy, setCodeBusy] = useState(false);

    // Where to go once signed in, the same for every method: back into the OIDC flow that sent
    // the person here, else the page they came from, else the feed.
    const afterSignIn = () => {
        toast({ title: 'Welcome back!', description: 'Logged in successfully' });
        if (isOidcFlow) {
            // Resume the OIDC flow: re-hit authorize (now authenticated)
            // with the original query → Better Auth proceeds to consent.
            window.location.href = `${AUTH_BASE}/api/auth/oauth2/authorize?${searchParams.toString()}`;
        } else if (returnTo) {
            window.location.href = returnTo;
        } else {
            navigate('/student/feed');
        }
    };

    const absoluteReturn = () => {
        if (isOidcFlow) return `${AUTH_BASE}/api/auth/oauth2/authorize?${searchParams.toString()}`;
        if (returnTo) return new URL(returnTo, window.location.origin).toString();
        return `${window.location.origin}/student/feed`;
    };

    const handleGoogle = async () => {
        setIsLoading(true);
        const res = await signIn.social({ provider: 'google', callbackURL: absoluteReturn(), errorCallbackURL: `${window.location.origin}/login` });
        if (res?.error) {
            setIsLoading(false);
            toast({ variant: 'destructive', title: 'Google sign-in failed', description: 'Please try again.' });
        }
    };

    const sendCode = async () => {
        const address = (getValues('email') || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
            toast({ variant: 'destructive', title: 'Enter your email first', description: 'Type your email address above, then ask for a code.' });
            return;
        }
        setCodeBusy(true);
        const res = await authClient.emailOtp.sendVerificationOtp({ email: address, type: 'sign-in' });
        setCodeBusy(false);
        if (res.error) {
            toast({
                variant: 'destructive',
                title: 'Code not sent',
                description: res.error.status === 429 ? 'Too many codes asked for. Please wait a few minutes.' : 'We could not send a code just now. Please try again.',
            });
            return;
        }
        setCode('');
        setCodeSentTo(address);
    };

    const verifyCode = async () => {
        const otp = code.replace(/\D/g, '');
        if (!codeSentTo || otp.length !== 6) {
            toast({ variant: 'destructive', title: 'Enter the 6-digit code', description: 'It is in the email we just sent.' });
            return;
        }
        setCodeBusy(true);
        const res = await authClient.signIn.emailOtp({ email: codeSentTo, otp });
        setCodeBusy(false);
        if (res.error) {
            toast({
                variant: 'destructive',
                title: 'Sign-in failed',
                description: res.error.status === 429 ? 'Too many tries. Please wait a minute.' : 'That code is wrong or has expired. Check the latest email, or ask for a new code.',
            });
            return;
        }
        afterSignIn();
    };

    const onSubmit = async (data: LoginFormData) => {
        setIsLoading(true);
        try {
            await signIn.email({
                email: data.email,
                password: data.password,
                fetchOptions: {
                    onSuccess: afterSignIn,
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

                <div className="flex items-center gap-3 text-xs text-muted-foreground pt-1">
                    <span className="h-px flex-1 bg-border" />
                    or
                    <span className="h-px flex-1 bg-border" />
                </div>

                {googleEnabled && (
                    <Button type="button" variant="outline" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" onClick={handleGoogle} disabled={isLoading}>
                        <svg viewBox="0 0 24 24" className="mr-2 h-5 w-5" aria-hidden="true">
                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                        </svg>
                        Continue with Google
                    </Button>
                )}

                {codeSentTo ? (
                    <div className="space-y-2 rounded-[14px] border border-border bg-muted/40 p-4">
                        <p className="text-sm">
                            If <span className="font-semibold">{codeSentTo}</span> has an account, a 6-digit code is on its way. It expires in 10 minutes.
                        </p>
                        <Input
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            placeholder="123456"
                            aria-label="6-digit code"
                            value={code}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void verifyCode(); } }}
                            className="h-12 rounded-[13px] text-center text-lg tracking-[0.5em]"
                        />
                        <Button type="button" className="w-full h-[46px] rounded-[14px] font-bold" onClick={verifyCode} disabled={codeBusy}>
                            {codeBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />}
                            Sign in with code
                        </Button>
                        <div className="flex justify-between text-xs font-bold text-primary">
                            <button type="button" onClick={() => { setCodeSentTo(null); setCode(''); }}>Use a different email</button>
                            <button type="button" onClick={sendCode} disabled={codeBusy}>Send a new code</button>
                        </div>
                    </div>
                ) : (
                    <Button type="button" variant="outline" className="w-full h-[50px] rounded-[14px] text-[15px] font-bold" onClick={sendCode} disabled={codeBusy}>
                        {codeBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                        Email me a sign-in code
                    </Button>
                )}
            </form>
        </AuthShell>
    );
}
