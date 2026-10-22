import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
    level: env.NODE_ENV === 'production' ? 'info' : 'debug',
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
    // Backstop for structured log objects that carry a student row or form payload.
    redact: {
        paths: ['aadharNumber', '*.aadharNumber', '*.*.aadharNumber', 'aadhaarCiphertext', '*.aadhaarCiphertext'],
        censor: '[REDACTED]',
    },
});

export function createChildLogger(context: Record<string, unknown>) {
    return logger.child(context);
}
