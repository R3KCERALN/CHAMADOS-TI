import type { Prisma } from '../generated/prisma/client';
import { actor } from './access';
import { db } from './db';
import { AppError } from './errors';
import { param, resolvePeriod, type SearchParams } from './period';
import { canSee } from './services';

function participation(userId: string): Prisma.TicketWhereInput {
  return {
    OR: [
      { assigneeId: userId },
      { participants: { some: { userId } } },
      { events: { some: { type: 'APOIO_ADICIONADO', targetUserId: userId } } },
    ],
  };
}

export async function listTicketHistory(actorId: string, input: SearchParams = {}) {
  const user = await actor(db, actorId);
  if (user.role !== 'ADMIN' && user.role !== 'TI')
    throw new AppError('Histórico não encontrado.', 404);

  const period = resolvePeriod(input);
  // The same query parameter as the management filters; TI always keeps their own history.
  const technician = user.role === 'TI' ? user.id : param(input, 'technician').trim();
  if (user.role === 'ADMIN' && technician) {
    const target =
      technician.length <= 100 &&
      (await db.user.findFirst({
        where: {
          id: technician,
          organizationId: user.organizationId,
          role: { in: ['TI', 'ADMIN'] },
        },
        select: { id: true },
      }));
    // Inactive technicians remain valid historical filters.
    if (!target) throw new AppError('Técnico não encontrado.', 404);
  }
  const page = Math.max(1, Math.min(100000, Math.trunc(Number(param(input, 'page'))) || 1));
  const where: Prisma.TicketWhereInput = {
    organizationId: user.organizationId,
    status: 'RESOLVIDO',
    resolvedAt: { gte: period.start, lt: period.end },
    ...(technician && participation(technician)),
  };
  const [tickets, total] = await db.$transaction(
    [
      db.ticket.findMany({
        where,
        include: {
          category: { select: { id: true, name: true } },
          assignee: { select: { id: true, name: true } },
          participants: { where: { userId: user.id }, select: { userId: true } },
        },
        orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
        take: 20,
        skip: (page - 1) * 20,
      }),
      db.ticket.count({ where }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );

  const items = tickets.map((ticket) => {
    const canOpen = canSee(user, ticket);
    // Without a technician filter, ADMIN sees the row from its final assignee's perspective.
    const role: 'RESPONSAVEL' | 'APOIO' =
      !technician || ticket.assigneeId === technician ? 'RESPONSAVEL' : 'APOIO';
    // Explicit whitelist: historical participation never restores operational detail access.
    return {
      id: ticket.id,
      number: ticket.number,
      description:
        ticket.description.length > 200
          ? ticket.description.slice(0, 200) + '…'
          : ticket.description,
      category: ticket.category,
      resolvedAt: ticket.resolvedAt!,
      assignee: canOpen ? ticket.assignee : null,
      role,
      canOpen,
    };
  });
  return { items, total, page };
}
