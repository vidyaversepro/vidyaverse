import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DMMF } from '@prisma/generator-helper';

/**
 * The full Prisma datamodel of the main schema: ids, list/required flags,
 * defaults, relation keys and @map column names.
 *
 * Prisma 7's runtime `Prisma.dmmf` keeps only name/kind/type per field, which is
 * not enough for code that writes SQL or builds rows from the schema (the staging
 * anonymiser, the test row factory). `prisma generate` writes this file through
 * prisma/generators/full-dmmf.cjs, next to the generated client.
 */
const FILE = fileURLToPath(new URL('../../node_modules/.prisma/full-dmmf/datamodel.json', import.meta.url));

let cached: DMMF.Datamodel | null = null;

export function fullDatamodel(): DMMF.Datamodel {
    if (!cached) {
        try {
            cached = JSON.parse(readFileSync(FILE, 'utf8')) as DMMF.Datamodel;
        } catch (err) {
            throw new Error(
                `Full Prisma datamodel not found at ${FILE}; run \`prisma generate\` (main schema). ${(err as Error).message}`,
            );
        }
    }
    return cached;
}
