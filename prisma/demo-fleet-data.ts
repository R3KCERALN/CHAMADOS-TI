// Dados fictícios da Frota para a demonstração. Usado por seed-demo.ts (banco novo) e demo-fleet.ts
// (banco demo já existente). Nunca importar fora de scripts que validaram central_suporte_demo.
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { db } from '../src/lib/db';
import { hashPassword } from '../src/lib/auth-service';
import type { Prisma } from '../src/generated/prisma/client';

const hour = 3600000;

const vehicles = [
  { code: 'ABC1D23', description: 'Strada branca', company: 'Filial Norte', unit: null },
  {
    code: 'EMP03',
    description: 'Empilhadeira do depósito',
    company: 'Filial Sul',
    unit: 'Depósito',
  },
  { code: 'CAM01', description: 'Caminhão cara de sapo', company: 'Filial Leste', unit: null },
] as const;

const technicians = [
  { username: 'demo.frota', name: 'Fábio Frota', team: 'FROTA' },
  { username: 'demo.obras', name: 'Otávio Obras', team: 'OBRAS' },
] as const;

export async function addFleet(password: string, organizationId = APP_ORGANIZATION_ID) {
  const [teams, ti] = await Promise.all([
    db.team.findMany({ where: { organizationId } }),
    db.department.findFirst({ where: { organizationId, name: 'TI' } }),
  ]);
  const team = (key: string) => teams.find((t) => t.key === key);
  const fleetTeam = team('FROTA');
  if (!fleetTeam || !team('OBRAS') || !ti)
    throw new Error('Equipes Frota/Obras ou departamento TI ausentes: aplique as migrations.');
  const hash = await hashPassword(password);

  // Usuários e veículos existentes ficam como estão (update vazio): nada é redefinido.
  const users = new Map<string, { id: string; name: string }>();
  for (const t of technicians)
    users.set(
      t.username,
      await db.user.upsert({
        where: { username: t.username },
        create: {
          organizationId,
          username: t.username,
          name: t.name,
          role: 'TI',
          teamId: team(t.team)!.id,
          departmentId: ti.id,
          passwordHash: hash,
          mustChangePassword: true,
        },
        update: {},
      }),
    );

  const created = [];
  for (const v of vehicles) {
    const company = await db.company.findFirst({
      where: { organizationId, displayName: v.company },
    });
    const unit =
      company && v.unit
        ? await db.unit.findUnique({
            where: { companyId_name: { companyId: company.id, name: v.unit } },
          })
        : null;
    const vehicle = await db.vehicle.upsert({
      where: { organizationId_code: { organizationId, code: v.code } },
      create: {
        organizationId,
        code: v.code,
        description: v.description,
        companyId: company?.id ?? null,
      },
      update: {},
    });
    created.push({ vehicle, company, unit });
  }

  if (await db.ticket.findFirst({ where: { organizationId, teamId: fleetTeam.id } }))
    return { tickets: 0 };

  const tech = users.get('demo.frota')!;
  const requesters = await db.user.findMany({
    where: { organizationId, username: { in: ['demo.ana', 'demo.pedro', 'demo.julia'] } },
    orderBy: { username: 'asc' },
  });
  const now = Date.now();
  const plans = [
    {
      v: 0,
      status: 'RESOLVIDO',
      days: 9,
      text: 'Luz do painel de injeção acesa; revisão e troca do sensor.',
    },
    {
      v: 1,
      status: 'EM_ATENDIMENTO',
      days: 3,
      text: 'Empilhadeira sem força para elevar o garfo.',
    },
    { v: 2, status: 'NOVO', days: 1, text: 'Freio com ruído ao parar o caminhão carregado.' },
    {
      v: 0,
      status: 'AGUARDANDO',
      days: 2,
      text: 'Pneu dianteiro desgastado; troca depende de compra.',
    },
  ] as const;
  for (const [i, plan] of plans.entries()) {
    const { vehicle, company, unit } = created[plan.v];
    const requester = requesters.length ? requesters[i % requesters.length] : null;
    const createdAt = new Date(now - plan.days * 86400000 - i * hour);
    const startedAt = new Date(createdAt.getTime() + 2 * hour);
    const waiting = plan.status === 'AGUARDANDO';
    const resolvedAt =
      plan.status === 'RESOLVIDO' ? new Date(startedAt.getTime() + 6 * hour) : null;
    await db.$transaction(async (tx) => {
      const ticket = await tx.ticket.create({
        data: {
          description: `Demonstração Frota ${i + 1}: ${plan.text}`,
          organizationId,
          teamId: fleetTeam.id,
          vehicleId: vehicle.id,
          companyId: company?.id ?? null,
          unitId: unit?.id ?? null,
          requesterName: requester?.name ?? 'Solicitante demonstração',
          openedByUserId: requester?.id ?? tech.id,
          requesterId: requester?.id ?? null,
          departmentId: requester?.departmentId ?? null,
          impact: (['PARCIAL', 'BLOQUEADO', 'PARCIAL', 'BAIXO'] as const)[i],
          status: plan.status,
          assigneeId: plan.status === 'NOVO' ? null : tech.id,
          createdAt,
          startedAt: plan.status === 'NOVO' ? null : startedAt,
          resolvedAt,
          waitingReason: waiting ? 'PECA' : null,
          waitingNote: waiting ? 'Aguardando a chegada da peça.' : null,
        },
      });
      const events: Prisma.TicketEventCreateManyInput[] = [
        {
          ticketId: ticket.id,
          actorId: requester?.id ?? tech.id,
          type: 'CRIADO',
          toStatus: 'NOVO',
          createdAt,
        },
      ];
      if (plan.status !== 'NOVO')
        events.push({
          ticketId: ticket.id,
          actorId: tech.id,
          targetUserId: tech.id,
          type: 'ASSUMIDO',
          fromStatus: 'NOVO',
          toStatus: 'EM_ATENDIMENTO',
          createdAt: startedAt,
        });
      if (waiting)
        events.push({
          ticketId: ticket.id,
          actorId: tech.id,
          type: 'AGUARDANDO',
          fromStatus: 'EM_ATENDIMENTO',
          toStatus: 'AGUARDANDO',
          waitingReason: 'PECA',
          createdAt: new Date(startedAt.getTime() + hour),
        });
      if (resolvedAt)
        events.push({
          ticketId: ticket.id,
          actorId: tech.id,
          type: 'RESOLVIDO',
          fromStatus: 'EM_ATENDIMENTO',
          toStatus: 'RESOLVIDO',
          createdAt: resolvedAt,
        });
      await tx.ticketEvent.createMany({ data: events });
    });
  }
  return { tickets: plans.length };
}
