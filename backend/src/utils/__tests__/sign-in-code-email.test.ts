import { describe, it, expect } from 'vitest';
import { signInCodeEmail, SIGN_IN_CODE_MINUTES } from '../email-templates';
import { auth } from '../../lib/auth';

describe('sign-in code email', () => {
    it('puts the code in the subject and body, with the plugin expiry', () => {
        const m = signInCodeEmail('482913', 'sign-in');
        expect(m.subject).toBe('482913 is your Vidyaverse Pro code');
        expect(m.html).toContain('482913');
        expect(m.html).toContain(`${SIGN_IN_CODE_MINUTES} minutes`);
        expect(m.html).toContain('sign in to Vidyaverse Pro');
    });

    it('names the purpose for password reset', () => {
        expect(signInCodeEmail('1', 'forget-password').html).toContain('reset your Vidyaverse Pro password');
    });

    it('escapes html in the code', () => {
        expect(signInCodeEmail('<b>1</b>', 'sign-in').html).not.toContain('<b>1</b>');
    });
});

describe('sign-in methods on the auth instance', () => {
    it('serves the email-code endpoints', () => {
        const api = auth.api as Record<string, unknown>;
        expect(typeof api.sendVerificationOTP).toBe('function');
        expect(typeof api.signInEmailOTP).toBe('function');
    });

    it('registers the email-code plugin with sign-up off', () => {
        const plugin = (auth.options.plugins ?? []).find((p) => p.id === 'email-otp') as { options?: { disableSignUp?: boolean } } | undefined;
        expect(plugin).toBeDefined();
        expect(plugin?.options?.disableSignUp).toBe(true);
    });

    it('registers Google only when both credentials are set', () => {
        const google = (auth.options.socialProviders as Record<string, unknown> | undefined)?.google;
        const configured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
        expect(Boolean(google)).toBe(configured);
    });
});
