/**
 * Log keys that may carry contact details or secrets. Shared by the app logger
 * (utils/logger.ts) and Fastify's request logger (index.ts), which are separate
 * pino instances. Top level and one level down.
 */
export const REDACT_PATHS = [
    'aadharNumber', '*.aadharNumber', '*.*.aadharNumber', 'aadhaarCiphertext', '*.aadhaarCiphertext',
    'to', 'email', 'phone', 'mobile', 'password', 'token', 'otp', 'secret',
    '*.to', '*.email', '*.phone', '*.mobile', '*.password', '*.token', '*.otp', '*.secret',
];
