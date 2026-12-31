// Read-only HTTP API for external systems (/api/v1). The data leaves the company, so every
// response is built field by field from an allowlist: never spread a database row into it.
import { z } from 'zod';
import { EventType, TicketStatus, type Prisma, type Role } from '@/generated/prisma/client';
import { db } from './db';
import { AppError } from './errors';
import { ApiRateLimitError, authenticateApiKey } from './api-key';
import { organizationOverview, type TimeStats } from './analytics-service';
import { analyticsFilters } from './analytics-query';
import { localMidnight, periodLabels, shiftDate, type SearchParams } from './period';
import { enabledTeamKeys, TEAM_KEYS, teamOptions } from './teams';

const headers = { 'Cache-Control': 'no-store' };

export async function respondReadApi(
  request: Request,
  handle: (organizationId: string, query: URLSearchParams) => Promise<object>,
) {
  try {
    const { organizationId } = await authenticateApiKey(request.headers.get('authorization'));
    const body = await handle(organizationId, new URL(request.url).searchParams);
    return Response.json(body, { headers });
  } catch (error) {
    if (error instanceof AppError)
      return Response.json(
        { erro: error.message },
        {
          status: error.status,
          headers:
            error instanceof ApiRateLimitError
              ? { ...headers, 'Retry-After': String(error.retryAfterSeconds) }
              : headers,
        },
      );
    console.error('read_api_failed');
    return Response.json(
      { erro: 'Não foi possível concluir a operação.' },
      { status: 500, headers },
    );
  }
}

const invalidParams = () => new AppError('Parâmetros inválidos.', 400);

// Unknown or repeated parameters are refused: a typo must not silently widen the answer.
function parseQuery<T extends z.ZodRawShape>(query: URLSearchParams, shape: T) {
  if (new Set(query.keys()).size !== query.size) throw invalidParams();
  const parsed = z.strictObject(shape).safeParse(Object.fromEntries(query));
  if (!parsed.success) throw invalidParams();
  return parsed.data;
}

const MAX_NUMBER = 2147483647;
const integer = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().min(min).max(max));
const id = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => !value.includes('\0'));
// PostgreSQL has no year zero; nothing in the system predates 1970.
const sinceEpoch = (value: string) => value >= '1970';
const day = z.iso.date().refine(sinceEpoch);
const instant = z.iso.datetime({ offset: true }).refine(sinceEpoch);
const teamKey = z.enum(TEAM_KEYS);

function midnight(date: string) {
  try {
    return localMidnight(date);
  } catch {
    throw invalidParams();
  }
}

// Names of people leave the system only for those who work on tickets.
const NAMED_ROLES: Role[] = ['TI', 'ADMIN'];
const personSelect = { id: true, name: true, role: true } satisfies Prisma.UserSelect;
const person = (user: { id: string; name: string; role: Role } | null) =>
  user && NAMED_ROLES.includes(user.role) ? { id: user.id, nome: user.name } : null;
const team = (value: { key: string; name: string } | null) =>
  value && { chave: value.key, nome: value.name };

const ticketSelect = {
  number: true,
  status: true,
  origin: true,
  impact: true,
  waitingReason: true,
  complexity: true,
  createdAt: true,
  startedAt: true,
  resolvedAt: true,
  updatedAt: true,
  confirmationStatus: true,
  confirmationDueAt: true,
  confirmedAt: true,
  team: { select: { key: true, name: true } },
  company: { select: { id: true, displayName: true } },
  unit: { select: { id: true, name: true } },
  department: { select: { name: true } },
  category: { select: { name: true } },
  assignee: { select: personSelect },
  participants: {
    select: {
      user: { select: { ...personSelect, team: { select: { key: true, name: true } } } },
    },
    orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
  },
} satisfies Prisma.TicketSelect;

function ticketItem(t: Prisma.TicketGetPayload<{ select: typeof ticketSelect }>) {
  return {
    numero: t.number,
    status: t.status,
    origem: t.origin,
    impacto: t.impact,
    motivoEspera: t.waitingReason,
    equipe: team(t.team),
    filial: t.company && { id: t.company.id, nome: t.company.displayName },
    unidade: t.unit && { id: t.unit.id, nome: t.unit.name },
    setor: t.department?.name ?? null,
    categoria: t.category?.name ?? null,
    complexidade: t.complexity,
    responsavel: person(t.assignee),
    apoios: t.participants.flatMap(({ user }) => {
      const named = person(user);
      return named ? [{ ...named, equipe: team(user.team) }] : [];
    }),
    criadoEm: t.createdAt,
    iniciadoEm: t.startedAt,
    resolvidoEm: t.resolvedAt,
    atualizadoEm: t.updatedAt,
    confirmacao: {
      status: t.confirmationStatus,
      prazo: t.confirmationDueAt,
      confirmadoEm: t.confirmedAt,
    },
  };
}

export async function listApiTickets(organizationId: string, query: URLSearchParams) {
  const filters = parseQuery(query, {
    status: z.enum(TicketStatus).optional(),
    equipe: teamKey.optional(),
    responsavel: id.optional(),
    filial: id.optional(),
    criado_de: day.optional(),
    criado_ate: day.optional(),
    alterado_desde: instant.optional(),
    apos: integer(0, MAX_NUMBER).optional(),
    limite: integer(1, 100).optional(),
  });
  const { criado_de: from, criado_ate: to, equipe, alterado_desde: since } = filters;
  if (from && to && from > to) throw invalidParams();
  const limit = filters.limite ?? 50;
  const changedAt = since ? { gte: new Date(since) } : undefined;
  const rows = await db.ticket.findMany({
    where: {
      organizationId,
      number: { gt: filters.apos ?? 0 },
      status: filters.status,
      assigneeId: filters.responsavel,
      companyId: filters.filial,
      // A hidden team matches nothing, as in the screens.
      team: equipe
        ? { key: { equals: equipe, in: [...enabledTeamKeys()] }, active: true }
        : undefined,
      createdAt: {
        gte: from ? midnight(from) : undefined,
        lt: to ? midnight(shiftDate(to, 1)) : undefined,
      },
      OR: changedAt
        ? [{ updatedAt: changedAt }, { events: { some: { createdAt: changedAt } } }]
        : undefined,
    },
    select: ticketSelect,
    orderBy: { number: 'asc' },
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  return {
    dados: page.map(ticketItem),
    proximo: rows.length > limit ? page[page.length - 1].number : null,
  };
}

// The author is never identified: whoever opened the ticket or the requester, and, in the
// scheduled routine events, the assignee is recorded only because the column is required.
const UNNAMED_ACTOR_EVENTS: EventType[] = [
  'CRIADO',
  'CONFIRMADO',
  'REABERTO',
  'CONFIRMADO_AUTOMATICO',
  'CONFIRMACAO_LEMBRETE',
];
// These end in RESOLVIDO without being the resolution, and carry no resolution report.
const CONFIRMATION_EVENTS: EventType[] = [
  'CONFIRMADO',
  'CONFIRMADO_AUTOMATICO',
  'CONFIRMACAO_LEMBRETE',
];

export async function apiTicket(organizationId: string, numero: string, query: URLSearchParams) {
  parseQuery(query, {});
  const notFound = () => new AppError('Chamado não encontrado.', 404);
  const number = /^[1-9]\d{0,9}$/.test(numero) ? Number(numero) : 0;
  if (!number || number > MAX_NUMBER) throw notFound();
  const ticket = await db.ticket.findFirst({
    where: { number, organizationId },
    select: {
      ...ticketSelect,
      id: true,
      description: true,
      events: {
        where: { type: { not: 'COMENTARIO' } },
        orderBy: { sequence: 'asc' },
        select: {
          type: true,
          createdAt: true,
          fromStatus: true,
          toStatus: true,
          actor: { select: personSelect },
          targetUser: { select: personSelect },
        },
      },
    },
  });
  if (!ticket) throw notFound();
  // Same source as the solution column of the management PDF (report-service.ts): the note of
  // the last event that resolved the ticket.
  const resolution =
    ticket.status === 'RESOLVIDO'
      ? await db.ticketEvent.findFirst({
          where: {
            ticketId: ticket.id,
            toStatus: 'RESOLVIDO',
            type: { notIn: CONFIRMATION_EVENTS },
          },
          orderBy: { sequence: 'desc' },
          select: { note: true },
        })
      : null;
  return {
    ...ticketItem(ticket),
    descricao: ticket.description,
    relatorioResolucao: resolution?.note || null,
    linhaDoTempo: ticket.events.map((e) => ({
      tipo: e.type,
      em: e.createdAt,
      ator: UNNAMED_ACTOR_EVENTS.includes(e.type) ? null : person(e.actor),
      alvo: person(e.targetUser),
      deStatus: e.fromStatus,
      paraStatus: e.toStatus,
    })),
  };
}

const timeStats = (value: TimeStats) => ({
  media: value.mean,
  mediana: value.median,
  amostra: value.count,
});
const groupId = (value: string | undefined) => (value && value !== 'none' ? value : null);

export async function apiIndicators(organizationId: string, query: URLSearchParams) {
  const params = parseQuery(query, {
    periodo: z.enum(Object.keys(periodLabels) as [keyof typeof periodLabels]).optional(),
    inicio: day.optional(),
    fim: day.optional(),
    equipe: teamKey.optional(),
  });
  // The screen ignores these dates outside a custom period; here that would mislead.
  if (params.periodo !== 'personalizado' && (params.inicio || params.fim)) throw invalidParams();
  const input: SearchParams = {
    periodo: params.periodo,
    inicio: params.inicio,
    fim: params.fim,
  };
  if (params.equipe) {
    const found = await db.team.findFirst({
      where: { organizationId, key: params.equipe },
      select: { id: true },
    });
    // An id that matches nothing keeps the filter applied.
    input.team = found?.id ?? 'none';
  }
  const now = new Date();
  try {
    analyticsFilters(input, now);
  } catch {
    throw invalidParams();
  }
  const data = await organizationOverview(organizationId, input, now);
  const { summary, filters } = data;
  return {
    periodo: {
      chave: filters.key,
      inicio: filters.from,
      fim: filters.to,
      fuso: filters.zone,
      agrupamento: filters.grouping,
    },
    equipe: params.equipe ?? null,
    resumo: {
      abertos: summary.opened,
      resolvidos: summary.resolved,
      pendentes: summary.pending,
      novos: summary.new,
      emAtendimento: summary.attending,
      aguardando: summary.waiting,
      historicoIncompleto: summary.incomplete,
      primeiraResposta: timeStats(summary.response),
      ateResolucao: timeStats(summary.total),
      cicloAtivo: timeStats(summary.active),
    },
    serie: data.series.map((point) => ({
      inicio: point.bucket,
      abertos: point.opened,
      resolvidos: point.resolved,
    })),
    porFilial: data.companies.map((c) => ({
      id: groupId(c.id),
      nome: c.name,
      quantidade: c.count,
    })),
    porUnidade: data.units.map((u) => ({ id: groupId(u.id), nome: u.name, quantidade: u.count })),
    porSetor: data.departments.map((d) => ({ nome: d.name, quantidade: d.count })),
    porCategoria: data.categories.map((c) => ({
      id: groupId(c.id),
      nome: c.name,
      quantidade: c.count,
      segundosAtivos: c.seconds ?? null,
      medianaSegundosAtivos: c.median ?? null,
    })),
    porComplexidade: data.complexities.map((c) => ({ nome: c.name, quantidade: c.count })),
    esperas: data.waits.map((w) => ({
      motivo: w.name,
      quantidade: w.count,
      segundos: w.seconds ?? null,
    })),
    backlogPorIdade: data.backlog.map((b) => ({ nome: b.name, quantidade: b.count })),
    // The screen rows also carry the requester and the assignee name: both stay out.
    maisAntigos: data.oldest.map((t) => ({
      numero: t.number,
      status: t.status,
      equipe: t.team,
      filial: t.company,
      unidade: t.unit,
      setor: t.department,
      categoria: t.category,
      complexidade: t.complexity,
      criadoEm: t.createdAt,
      idadeSegundos: t.age ?? null,
    })),
  };
}

export async function apiTeams(organizationId: string, query: URLSearchParams) {
  parseQuery(query, {});
  const teams = await teamOptions(db, organizationId);
  const technicians = await db.user.findMany({
    where: {
      organizationId,
      role: 'TI',
      active: true,
      teamId: { in: teams.map((t) => t.id) },
    },
    select: { id: true, name: true, teamId: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return {
    dados: teams.map((t) => ({
      chave: t.key,
      nome: t.name,
      tecnicos: technicians
        .filter((u) => u.teamId === t.id)
        .map((u) => ({ id: u.id, nome: u.name })),
    })),
  };
}
