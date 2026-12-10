import { PrismaClient } from '@/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';
import { isVercel } from './hosting';

export function databasePoolConfig(
  env: Record<string, string | undefined> = process.env,
): PoolConfig {
  const config: PoolConfig = {
    connectionString: env.DATABASE_URL,
    max: isVercel(env) ? 2 : 10,
    connectionTimeoutMillis: 3000,
    ...(isVercel(env)
      ? {}
      : { statement_timeout: env.APP_ENV === 'production' ? 30000 : undefined }),
  };
  if (env.DATABASE_SSL_CA) {
    try {
      const url = new URL(env.DATABASE_URL!);
      // pg URL SSL options override the explicit ssl object, including its trusted CA.
      for (const key of [
        'ssl',
        'sslmode',
        'sslrootcert',
        'sslcert',
        'sslkey',
        'sslpassword',
        'sslnegotiation',
        'uselibpqcompat',
      ])
        url.searchParams.delete(key);
      config.connectionString = url.href;
    } catch {
      throw new Error('Invalid database TLS configuration');
    }
    config.ssl = { ca: env.DATABASE_SSL_CA, rejectUnauthorized: true };
  }
  return config;
}
const globalDb = globalThis as unknown as { prisma?: PrismaClient };
export const db =
  globalDb.prisma ?? new PrismaClient({ adapter: new PrismaPg(databasePoolConfig()) });
if (process.env.NODE_ENV !== 'production') globalDb.prisma = db;
