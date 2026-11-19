import pino from 'pino';
import { env } from '../config/env.js';
import { REDACT_PATHS } from '../observability/redact.js';

/**
 * Pino's signature is `logger.info(context, message)`, but much of this codebase
 * was written `logger.info(message, context)`: pino then treats the object as a
 * printf argument and silently drops it, so errors were logged with no detail
 * ("Worker error: monthly-usage-reset" and nothing else). Swap that shape back
 * here rather than at ~80 call sites. A message with printf placeholders is
 * left alone (the object is then a real format argument).
 */
export function normaliseLogArgs(args: unknown[]): unknown[] {
    const [first, second, ...rest] = args;
    if (
        args.length >= 2 &&
        typeof first === 'string' && !first.includes('%') &&
        second !== null && typeof second === 'object'
    ) {
        return [second, first, ...rest];
    }
    return args;
}

export { REDACT_PATHS };

export const loggerOptions: pino.LoggerOptions = {
    level: env.NODE_ENV === 'production' ? 'info' : 'debug',
    hooks: {
        logMethod(args, method) {
            return method.apply(this, normaliseLogArgs(args) as Parameters<typeof method>);
        },
    },
    // Error objects under `error` (the common key here) serialise as {} without this.
    serializers: { err: pino.stdSerializers.err, error: pino.stdSerializers.err },
    transport: env.NODE_ENV === 'development' ? {
        target: 'pino-pretty',
        options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
        },
    } : undefined,
    base: {
        pid: process.pid,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Backstop for structured log objects that carry a student row, a form
    // payload or a message recipient.
    redact: {
        paths: REDACT_PATHS,
        censor: '[REDACTED]',
    },
};

export const logger = pino(loggerOptions);

export function createChildLogger(context: Record<string, unknown>) {
    return logger.child(context);
}
