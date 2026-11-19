import { describe, it, expect } from 'vitest';
import { normaliseIndianMobile, guardianRoleFromRelation, guardiansFromStudent } from '../guardian-sync.js';

describe('normaliseIndianMobile', () => {
    it.each([
        ['9876543210', '919876543210'],
        ['+91 98765 43210', '919876543210'],
        ['098765-43210', '919876543210'],
        ['919876543210', '919876543210'],
    ])('%s → %s', (raw, out) => expect(normaliseIndianMobile(raw)).toBe(out));

    it.each([null, '', '12345', '5876543210', '+1 415 555 0100', '01123456789'])('rejects %s', (raw) => {
        expect(normaliseIndianMobile(raw as string | null)).toBeNull();
    });
});

describe('guardianRoleFromRelation', () => {
    it.each([
        ['Mother', 'mother'], ['father', 'father'], ['Grandmother', 'other'],
        ['Maternal grandfather', 'grandparent_maternal'], ['Uncle', 'uncle'], ['Step-father', 'step_parent'],
        ['elder brother', 'sibling_adult'], ['Legal guardian', 'legal_guardian'], ['', 'other'], ['neighbour', 'other'],
    ])('%s → %s', (rel, role) => expect(guardianRoleFromRelation(rel)).toBe(role));
});

describe('guardiansFromStudent', () => {
    it('makes the primary number the parent and the guardian number a second guardian', () => {
        expect(guardiansFromStudent({
            contact: '9876543210', guardianPhone: '9123456789',
            fatherName: 'Ramesh Kumar Singh', guardianName: 'Suresh', guardianRelation: 'Uncle',
        })).toEqual([
            { whatsappNumber: '919876543210', firstName: 'Ramesh', lastName: 'Kumar Singh', role: 'father', primary: true },
            { whatsappNumber: '919123456789', firstName: 'Suresh', lastName: null, role: 'uncle', primary: false },
        ]);
    });

    it('uses one guardian when both numbers are the same', () => {
        const out = guardiansFromStudent({ contact: '9876543210', guardianPhone: '+919876543210', motherName: 'Sunita' });
        expect(out).toEqual([{ whatsappNumber: '919876543210', firstName: 'Sunita', lastName: null, role: 'mother', primary: true }]);
    });

    it('makes the guardian number primary when there is no primary number, and skips bad numbers', () => {
        expect(guardiansFromStudent({ contact: '12345', guardianPhone: '9123456789' })).toEqual([
            { whatsappNumber: '919123456789', firstName: 'Parent', lastName: null, role: 'other', primary: true },
        ]);
        expect(guardiansFromStudent({})).toEqual([]);
    });
});
