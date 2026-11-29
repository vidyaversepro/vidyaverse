import { Component, ErrorInfo, ReactNode } from 'react';
import * as Sentry from '@sentry/react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
    children: ReactNode;
    fallback?: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
    ref: string | null;
}

/** 8 random hex characters shown to the user and sent with the report. */
function newErrorRef(): string {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class ErrorBoundary extends Component<Props, State> {
    public state: State = {
        hasError: false,
        error: null,
        ref: null,
    };

    public static getDerivedStateFromError(error: Error): State {
        return { hasError: true, error, ref: newErrorRef() };
    }

    public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('[ErrorBoundary] Uncaught error:', error, errorInfo);
        // Reported to the existing error tracker (a no-op when VITE_SENTRY_DSN is not set) with the
        // reference shown to the user, so "ref 3f9a..." can be found there.
        Sentry.captureException(error, { tags: { ref: this.state.ref ?? undefined } });
    }

    private handleReset = () => {
        this.setState({ hasError: false, error: null, ref: null });
    };

    public render() {
        if (this.state.hasError) {
            if (this.props.fallback) {
                return this.props.fallback;
            }

            return (
                <div className="flex items-center justify-center min-h-[400px] p-8">
                    <div className="text-center max-w-md space-y-4">
                        <div className="mx-auto w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
                            <AlertTriangle className="w-6 h-6 text-red-600 dark:text-red-400" />
                        </div>
                        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                            Something went wrong
                        </h2>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                            An unexpected error occurred while rendering this section.
                        </p>
                        {this.state.error && (
                            <pre className="mt-2 p-3 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs text-left text-red-600 dark:text-red-400 overflow-auto max-h-32">
                                {this.state.error.message}
                            </pre>
                        )}
                        {this.state.ref && (
                            <p className="text-xs text-gray-400">Reference: {this.state.ref}</p>
                        )}
                        <button
                            onClick={this.handleReset}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium transition-colors"
                        >
                            <RefreshCw className="w-4 h-4" />
                            Try Again
                        </button>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}
