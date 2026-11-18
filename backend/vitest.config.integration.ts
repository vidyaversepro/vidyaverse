import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        include: ['tests/integration/**/*.test.ts'],
        environment: 'node',
        globals: true,
        setupFiles: ['tests/setup.ts'],
        testTimeout: 30000,
        // Integration tests run sequentially to avoid DB conflicts — files too:
        // cleanupTestData() clears every session, which logs out any suite
        // running alongside.
        sequence: {
            concurrent: false,
        },
        fileParallelism: false,
        // Child processes, not worker threads: with three Prisma clients
        // (main, taxonomy, entitlements) loading native engines, the threads
        // pool segfaulted node on Windows partway through the suite.
        pool: 'forks',
    },
});
