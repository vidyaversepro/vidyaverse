/**
 * H5: the staging anonymiser's policy covers every text and JSON column. A new
 * column fails here until someone decides whether it is personal data.
 */
import { describe, it, expect } from 'vitest';
import { unclassifiedColumns, staleEntries } from '../../src/scripts/anonymise/policy';

describe('anonymisation policy', () => {
    it('classifies every text and JSON column (scrub or keep)', () => {
        expect(unclassifiedColumns(), 'add these to src/scripts/anonymise/policy.ts').toEqual([]);
    });

    it('names no column or model that no longer exists', () => {
        expect(staleEntries()).toEqual([]);
    });
});
