import { db } from './db';
import { APP_ORGANIZATION_ID } from './config';

export async function purgeChatPhotos(now = new Date(), limit = 200): Promise<number> {
  return db.$executeRaw`DELETE FROM "TicketPhoto" WHERE id IN (
    SELECT p.id FROM "TicketPhoto" p
    JOIN "Ticket" t ON t.id=p."ticketId" AND t."organizationId"=p."organizationId"
    WHERE p."organizationId"=${APP_ORGANIZATION_ID} AND p.kind='CHAT'
      AND t.status='RESOLVIDO'
      AND t."resolvedAt" <= ${now}::timestamptz - INTERVAL '30 days'
    ORDER BY p."createdAt", p.id
    LIMIT ${Math.max(1, Math.min(2000, Math.trunc(limit) || 200))})`;
}
