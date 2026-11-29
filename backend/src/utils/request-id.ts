/**
 * A short id for every request (header x-request-id). It is put on the response, in the logs and in
 * error reports, so "something went wrong, ref 3f9a..." leads straight to the cause.
 */
import { randomBytes } from 'node:crypto';

const VALID = /^[A-Za-z0-9._-]{8,64}$/;

/** 16 random hex characters. */
export function newRequestId(): string {
    return randomBytes(8).toString('hex');
}

/** An id sent by an upstream proxy is kept if it looks like an id; anything else gets a new one. */
export function requestIdFrom(incoming: string | string[] | null | undefined): string {
    const value = Array.isArray(incoming) ? incoming[0] : incoming;
    return value && VALID.test(value) ? value : newRequestId();
}
