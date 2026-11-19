import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
import { logger } from '../utils/logger.js';
import { superAdminGuard } from './super-admin-guard.js';
import { aadhaarProtection } from './aadhaar-protection.js';
import { createPgAdapter } from './pg-adapter.js';
import { academicSessionLink } from './academic-session-link.js';

const prismaClientSingleton = () => {
    const base = new PrismaClient({
        adapter: createPgAdapter(env.DATABASE_URL),
        log: env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
    });
    return base
        // Guards the platform-owner role across every User write, whatever the
        // call site. The database enforces the same rules in a trigger
        // (trg_protect_super_admin). Its lookups use `base`, unguarded.
        .$extends(superAdminGuard(base))
        // Encrypts Aadhaar on every Student write and masks it in every result.
        .$extends(aadhaarProtection())
        // F1: sets academicSessionId on every write that sets an academic year.
        .$extends(academicSessionLink(base));
};

/** The app's client: PrismaClient plus the security and academic-session extensions. */
export type AppPrismaClient = ReturnType<typeof prismaClientSingleton>;

declare global {
    // eslint-disable-next-line no-var
    var prisma: AppPrismaClient | undefined;
}

export const prisma = globalThis.prisma ?? prismaClientSingleton();

if (env.NODE_ENV !== 'production') {
    globalThis.prisma = prisma;
}

export async function connectDatabase(): Promise<void> {
    try {
        await prisma.$connect();
        logger.info('✅ Database connected successfully');
    } catch (error) {
        console.error('❌ Database connection failed:', error);
        throw error;
    }
}

export async function disconnectDatabase(): Promise<void> {
    if (globalThis.prisma) {
        await globalThis.prisma.$disconnect();
    }
    logger.info('📴 Database disconnected');
}
