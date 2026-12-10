import { db } from './db';
import { APP_ORGANIZATION_ID } from './config';
import { CONFIRMATION_REMINDER_HOURS } from './confirmation';
import { recordTicketEvent } from './ticket-events';

const BATCH = 200;
type Outcome = 'closed' | 'reminded';

// Handles one candidate in its own transaction. The row lock plus the re-check make a lost race
// (the requester answered, or another worker got there first) a silent skip.
async function handle(id: string, outcome: Outcome, now: Date): Promise<boolean> {
  const limit = new Date(now.getTime() + CONFIRMATION_REMINDER_HOURS * 60 * 60 * 1000);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} AND "organizationId" = ${APP_ORGANIZATION_ID} FOR UPDATE`;
    const ticket = await tx.ticket.findFirst({
      where: { id, organizationId: APP_ORGANIZATION_ID },
      select: {
        status: true,
        confirmationStatus: true,
        confirmationDueAt: true,
        confirmationReminderAt: true,
        assigneeId: true,
      },
    });
    if (!ticket || ticket.status !== 'RESOLVIDO' || ticket.confirmationStatus !== 'PENDENTE')
      return false;
    const due = ticket.confirmationDueAt;
    if (!due) return false;
    if (
      outcome === 'closed' ? due > now : due <= now || due > limit || ticket.confirmationReminderAt
    )
      return false;
    if (!ticket.assigneeId) {
      // A resolved ticket always has an assignee; never expose ticket data in the log.
      console.error('confirmation_sweep_without_assignee');
      return false;
    }
    if (outcome === 'closed')
      await tx.ticket.update({
        where: { id },
        data: { confirmationStatus: 'AUTOMATICA', confirmedAt: now, confirmationDueAt: null },
      });
    else await tx.ticket.update({ where: { id }, data: { confirmationReminderAt: now } });
    await recordTicketEvent(tx, {
      data: {
        ticketId: id,
        actorId: ticket.assigneeId,
        type: outcome === 'closed' ? 'CONFIRMADO_AUTOMATICO' : 'CONFIRMACAO_LEMBRETE',
        createdAt: now,
        fromStatus: 'RESOLVIDO',
        toStatus: 'RESOLVIDO',
        ...(outcome === 'closed' && { metadata: { automatic: true } }),
      },
    });
    return true;
  });
}

async function sweep(outcome: Outcome, now: Date): Promise<number> {
  const limit = new Date(now.getTime() + CONFIRMATION_REMINDER_HOURS * 60 * 60 * 1000);
  const candidates = await db.ticket.findMany({
    where: {
      organizationId: APP_ORGANIZATION_ID,
      confirmationStatus: 'PENDENTE',
      ...(outcome === 'closed'
        ? { confirmationDueAt: { lte: now } }
        : { confirmationReminderAt: null, confirmationDueAt: { gt: now, lte: limit } }),
    },
    select: { id: true },
    orderBy: { confirmationDueAt: 'asc' },
    take: BATCH,
  });
  let done = 0;
  for (const { id } of candidates) {
    try {
      if (await handle(id, outcome, now)) done++;
    } catch {
      // One ticket (lock timeout, dropped connection, trigger error) must not stop the others.
      console.error('confirmation_sweep_failed');
    }
  }
  return done;
}

// Closes tickets whose confirmation window has ended and warns the requester one day before.
// Closing runs first so an expired ticket never gets a reminder.
export async function runConfirmationSweep(
  now = new Date(),
): Promise<{ reminded: number; closed: number }> {
  const closed = await sweep('closed', now);
  const reminded = await sweep('reminded', now);
  return { reminded, closed };
}
