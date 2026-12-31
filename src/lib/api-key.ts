import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from './db';
import { actor } from './access';
import { AppError } from './errors';

export const API_RATE_LIMIT_PER_MINUTE = 120;
const WINDOW_MS = 60_000;
const PREFIX_LENGTH = 11;
// randomBytes(32) in base64url always has 43 characters.
const BEARER_KEY = /^Bearer (cs_[A-Za-z0-9_-]{43})$/;

export class ApiRateLimitError extends AppError {
  constructor(public retryAfterSeconds: number) {
    super('Limite de consultas excedido.', 429);
  }
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
const unauthorized = () => new AppError('Não autorizado.', 401);

export async function createApiKey(
  actorId: string,
  name: string,
): Promise<{ id: string; key: string }> {
  const user = await actor(db, actorId, ['ADMIN']);
  const trimmed = name.trim();
  // Count code points, as the database CHECK does.
  const length = Array.from(trimmed).length;
  if (length < 2 || length > 60) throw new AppError('Informe um nome de 2 a 60 caracteres.');
  const key = `cs_${randomBytes(32).toString('base64url')}`;
  const { id } = await db.apiKey.create({
    data: {
      organizationId: user.organizationId,
      name: trimmed,
      keyHash: hashKey(key),
      prefix: key.slice(0, PREFIX_LENGTH),
      createdByUserId: user.id,
    },
    select: { id: true },
  });
  return { id, key };
}

export async function listApiKeys(actorId: string) {
  const user = await actor(db, actorId, ['ADMIN']);
  return db.apiKey.findMany({
    where: { organizationId: user.organizationId },
    select: {
      id: true,
      name: true,
      prefix: true,
      createdAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}

export async function revokeApiKey(actorId: string, id: string): Promise<void> {
  const user = await actor(db, actorId, ['ADMIN']);
  const where = { id, organizationId: user.organizationId };
  // The condition on revokedAt keeps the first revocation when two arrive together.
  const { count } = await db.apiKey.updateMany({
    where: { ...where, revokedAt: null },
    data: { revokedAt: new Date(), revokedByUserId: user.id },
  });
  if (!count && !(await db.apiKey.findFirst({ where, select: { id: true } })))
    throw new AppError('Chave não encontrada.', 404);
}

export async function authenticateApiKey(
  authorization: string | null,
  now = new Date(),
): Promise<{ keyId: string; organizationId: string }> {
  const key = authorization?.match(BEARER_KEY)?.[1];
  if (!key) throw unauthorized();
  const keyHash = hashKey(key);
  const found = await db.apiKey.findUnique({
    where: { keyHash },
    select: { id: true, organizationId: true, keyHash: true },
  });
  if (!found || !timingSafeEqual(Buffer.from(found.keyHash), Buffer.from(keyHash)))
    throw unauthorized();

  // One statement checks revocation/organization and counts the request, so concurrent calls
  // cannot pass the limit and a revoked key is never counted.
  const at = now.toISOString();
  const windowLimit = new Date(now.getTime() - WINDOW_MS).toISOString();
  const [usage] = await db.$queryRaw<{ windowCount: number; windowStartedAt: Date }[]>`
    UPDATE "ApiKey" k SET
      "windowCount" = CASE
        WHEN k."windowStartedAt" IS NULL
          OR k."windowStartedAt" < ${windowLimit}::timestamptz AT TIME ZONE 'UTC'
        THEN 1 ELSE k."windowCount" + 1 END,
      "windowStartedAt" = CASE
        WHEN k."windowStartedAt" IS NULL
          OR k."windowStartedAt" < ${windowLimit}::timestamptz AT TIME ZONE 'UTC'
        THEN ${at}::timestamptz AT TIME ZONE 'UTC' ELSE k."windowStartedAt" END,
      "lastUsedAt" = ${at}::timestamptz AT TIME ZONE 'UTC'
    FROM "Organization" o
    WHERE k.id = ${found.id} AND k."revokedAt" IS NULL
      AND o.id = k."organizationId" AND o.active
    RETURNING k."windowCount", k."windowStartedAt"`;
  if (!usage) throw unauthorized();
  if (usage.windowCount > API_RATE_LIMIT_PER_MINUTE) {
    const remainingMs = usage.windowStartedAt.getTime() + WINDOW_MS - now.getTime();
    throw new ApiRateLimitError(Math.min(60, Math.max(1, Math.ceil(remainingMs / 1000))));
  }
  return { keyId: found.id, organizationId: found.organizationId };
}
