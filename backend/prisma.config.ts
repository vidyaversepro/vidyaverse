// Prisma CLI configuration (Prisma 7 moved these out of schema.prisma and
// package.json#prisma). Covers the MAIN schema: migrations, seed and the URL
// `migrate deploy` uses at container start. The taxonomy and entitlements
// schemas are only ever generated (`prisma generate --schema ...`), which
// needs no URL.
//
// Prisma 7 no longer loads .env itself; dotenv keeps `pnpm dev` and local
// CLI runs working. In Docker the variables come from the environment.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
    schema: 'prisma/schema.prisma',
    migrations: {
        path: 'prisma/migrations',
        seed: 'tsx prisma/seed.ts',
    },
    datasource: {
        // Not env(): that throws when unset, and the image build runs
        // `prisma generate` with no database configured.
        url: process.env.DATABASE_URL ?? '',
    },
});
