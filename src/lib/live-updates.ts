import { actor } from './access';
import { db } from './db';
import { localDate } from './period';
import { isRequesterRole } from './requester';
export async function operationalRevision(userId: string) {
  const user = await actor(db, userId, ['TI', 'ADMIN', 'FUNCIONARIO', 'GESTOR']);
  const row = isRequesterRole(user.role)
    ? await db.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { ticketRevision: true },
      })
    : await db.organization.findUniqueOrThrow({
        where: { id: user.organizationId },
        select: { ticketRevision: true },
      });
  return `${row.ticketRevision}:${localDate(new Date())}`;
}
