#!/usr/bin/env node
// Prisma generator: writes the FULL datamodel (DMMF) to <output>/datamodel.json.
//
// Prisma 7's runtime `Prisma.dmmf` is trimmed to name/kind/type per field: no
// isId, isList, isRequired, hasDefaultValue, relationFromFields or field-level
// dbName (@map). The staging anonymiser and the test row factory need those, so
// they read this file instead (src/lib/schema-meta.ts). Generators receive the
// complete DMMF, so this stays exact and in step with every `prisma generate`.
const { generatorHandler } = require('@prisma/generator-helper');
const { mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');

generatorHandler({
    onManifest() {
        return { prettyName: 'Full DMMF (datamodel.json)', defaultOutput: '../node_modules/.prisma/full-dmmf' };
    },
    async onGenerate(options) {
        const dir = options.generator.output?.value;
        if (!dir) throw new Error('full-dmmf generator: no output directory');
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, 'datamodel.json'), JSON.stringify(options.dmmf.datamodel));
    },
});
