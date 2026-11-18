import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
import { logger } from '../utils/logger.js';
import { superAdminGuard } from './super-admin-guard.js';
import { aadhaarProtection } from './aadhaar-protection.js';

const prismaClientSingleton = () => {
    const base = new PrismaClient({
        log: env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
        datasources: {
            db: {
                url: env.DATABASE_URL,
            },
        },
    });
    return base
        // Guards the platform-owner role across every User write, whatever the
        // call site. The database enforces the same rules in a trigger
        // (trg_protect_super_admin). Its lookups use `base`, unguarded.
        .$extends(superAdminGuard(base))
        // Encrypts Aadhaar on every Student write and masks it in every result.
        .$extends(aadhaarProtection());
};

/** The app's client: PrismaClient plus the two security extensions. */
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
