import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Sentry from '@sentry/react';
import App from './App';
import './index.css';
// Indic design system — vendored from PDLMS (canonical source of truth).
// Do not edit files under design/indic/; edit them in PDLMS and re-run
// `node shared/design/indic/sync-indic.mjs`. Order is load-bearing: pigments,
// then this app's accent picked from them, then the system that consumes both,
// then the bridge that maps the accent onto shadcn's semantic tokens.
import './design/indic/indic-tokens.css';
import './design/indic/indic-app.css';
import './design/indic/indic-design-system.css';
// Repairs design-system rules that clobber Tailwind layout utilities on the same
// element — the same cascade trap the bridge below documents for --accent, on the
// layout side. Must stay immediately after the file it repairs.
import './styles/indic-layout-repairs.css';
import './styles/indic-bridge.css';
// Semantic status pigments (light/dark pairs). Outside the accent switch on purpose.
import './styles/status-tones.css';
// App-local (not synced) — alternate accent, applied via `.acc-peacock` on
// <html>. Must stay last: needs to win a same-specificity tie against every
// :root block above that also sets --accent-primary*/--accent-strong* etc.
import './styles/accent-peacock.css';
// Self-hosted fonts, imported from JS rather than a CSS @import so Vite and
// Next resolve the bare package specifiers identically across the trio.
// Must precede indic-fonts.css, which only declares the stacks.
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/yatra-one/400.css';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/600.css';
import './design/indic/indic-fonts.css';

// Error tracking — DSN inlined at build via VITE_SENTRY_DSN (Coolify build arg);
// a no-op when it is absent (e.g. local dev).
if (import.meta.env.VITE_SENTRY_DSN) {
    Sentry.init({
        dsn: import.meta.env.VITE_SENTRY_DSN,
        environment: import.meta.env.MODE,
        // Errors only — no tracing, no session replay.
        tracesSampleRate: 0,
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        // Students are minors: keep the error and its stack, drop page URLs with query strings,
        // user details and breadcrumbs, and remove emails and long numbers from the text.
        beforeSend(event) {
            const clean = (t: string) =>
                t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]').replace(/\d{6,}/g, '[number]');
            if (event.request) event.request = { url: event.request.url?.split('?')[0] };
            delete event.user;
            delete event.breadcrumbs;
            for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = clean(ex.value);
            return event;
        },
    });
}

// Deliberate test error for end-to-end verification: load any page with
// ?sentry-test to report one error. Safe to remove once GlitchTip is confirmed.
if (new URLSearchParams(window.location.search).has('sentry-test')) {
    Sentry.captureException(
        new Error('GlitchTip test error — vidyaverse-frontend (safe to ignore)'),
    );
}

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 5 * 60 * 1000, // 5 minutes
            retry: 1,
            refetchOnWindowFocus: false,
        },
    },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <QueryClientProvider client={queryClient}>
            <App />
        </QueryClientProvider>
    </React.StrictMode>
);
