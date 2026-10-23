/**
 * The shape comparison behind the contract snapshots (H4): what counts as a
 * breaking change to an API response and what is additive.
 */
import { describe, it, expect } from 'vitest';
import { shapeOf, compareShapes, mergeShapes } from '../support/shape';

const diff = (a: unknown, b: unknown) => compareShapes(shapeOf(a), shapeOf(b));

describe('contract shapes', () => {
    it('records types, not values', () => {
        expect(shapeOf({ id: 'x', n: 2, ok: true, at: '2026-01-01T00:00:00.000Z', none: null }))
            .toEqual({ at: 'datetime', id: 'string', n: 'number', none: 'null', ok: 'boolean' });
    });

    it('a removed key or a changed type is breaking', () => {
        expect(diff({ a: 1, b: 'x' }, { a: 1 }).breaking).toEqual(['$.b: removed']);
        expect(diff({ a: 1 }, { a: '1' }).breaking).toEqual(['$.a: was number, now string']);
        expect(diff({ list: [{ id: 'x' }] }, { list: { id: 'x' } }).breaking).toEqual(['$.list: was array, now object']);
    });

    it('a new key is additive, not breaking', () => {
        const d = diff({ a: 1 }, { a: 1, b: 2 });
        expect(d.breaking).toEqual([]);
        expect(d.additive).toEqual(['$.b: added']);
    });

    it('null and empty arrays fit any shape (no value was seen)', () => {
        expect(diff({ a: null, l: [] }, { a: 'x', l: [{ id: 1 }] }).breaking).toEqual([]);
        expect(diff({ a: 'x', l: [{ id: 1 }] }, { a: null, l: [] }).breaking).toEqual([]);
    });

    it('array elements are merged, and keys inside them are checked', () => {
        expect(shapeOf([{ a: 1 }, { b: 'x' }])).toEqual({ '[]': { a: 'number', b: 'string' } });
        expect(diff([{ a: 1, b: 2 }], [{ a: 1 }]).breaking).toEqual(['$[].b: removed']);
    });

    it('objects keyed by ids or dates are maps, whatever the keys', () => {
        const a = { '6f1c0f6e-2f43-4a59-9d1a-0b8d5b8a1c11': { n: 1 } };
        const b = { '2026-10': { n: 2 } };
        expect(shapeOf(a)).toEqual({ '{}': { n: 'number' } });
        expect(diff(a, b).breaking).toEqual([]);
        expect(diff(a, {}).breaking).toEqual([]);
        expect(diff(a, { '2026-10': { n: 'x' } }).breaking).toEqual(['${}.n: was number, now string']);
    });

    it('a datetime that is sometimes a plain string widens to string', () => {
        expect(mergeShapes('datetime', 'string')).toBe('string');
        expect(compareShapes('string', 'datetime').breaking).toEqual([]);
    });
});
