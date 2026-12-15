import { Prisma } from '@/generated/prisma/client';
import { db } from './db';
import { managementAccess } from './analytics-service';
import { AppError } from './errors';
import { periodLabels, type SearchParams } from './period';
import { parseReportRequest, type ReportBlockKey, type ReportSubOptionKey } from './report-blocks';

// Consultas do relatório modular. Tudo agregado no PostgreSQL, parametrizado e escopado pela
// organização do ator. Regras de coorte em docs/metrics.md.

export type ComplexityCount = { key: string | null; count: number };

export type Card = {
  tech: string;
  area: string;
  teamKey: string;
  resolved: number;
  queue: number;
  quick: number;
  meanResolution: number | null;
  waited: number;
  waitSeconds: number | null;
  complexity: ComplexityCount[];
};

export type ResolvedTicket = {
  number: number;
  quick: boolean;
  category: string | null;
  description: string | null;
  solution: string | null;
  complexity: string | null;
  created: Date | null;
  resolved: Date | null;
  seconds: number | null;
  waitSeconds: number | null;
};

export type PendingRow = {
  area: string;
  teamKey: string;
  tech: string;
  total: number;
  open: number;
  waiting: number;
  oldestSeconds: number | null;
};

export type PendingTicket = {
  number: number;
  area: string;
  tech: string;
  status: string;
  created: Date | null;
  seconds: number | null;
  description: string | null;
};

export type ReportModel = {
  organizationName: string;
  generatedBy: string;
  generatedAt: Date;
  zone: string;
  periodLabel: string;
  team: string | null;
  notices: string[];
  // Subopções marcadas: o renderizador mostra colunas por opção, mesmo quando o valor é nulo.
  options: ReportSubOptionKey[];
  summary?: {
    resolved: number;
    queue: number;
    quick: number;
    meanResolution: number | null;
    meanQueue: number | null;
    meanQuick: number | null;
    waited: number;
    waitSeconds: number | null;
    complexity: ComplexityCount[];
  };
  cards?: Card[];
  assume?: {
    tech: string;
    area: string;
    teamKey: string;
    n: number;
    mean: number | null;
    median: number | null;
  }[];
  resolutionTimes?: {
    tech: string;
    area: string;
    teamKey: string;
    queue: number | null;
    quick: number | null;
    all: number | null;
  }[];
  waitReasons?: {
    reason: string | null;
    label: string;
    tickets: number;
    times: number;
    seconds: number | null;
    meanPerTicket: number | null;
  }[];
  waits?: {
    ticket: number;
    tech: string;
    area: string;
    teamKey: string;
    quick: boolean;
    description: string | null;
    reason: string | null;
    note: string | null;
    since: Date;
    seconds: number | null;
  }[];
  resolved?: { area: string; teamKey: string; tech: string; tickets: ResolvedTicket[] }[];
  pending?: { rows: PendingRow[]; list?: PendingTicket[]; listCut: boolean };
};

type Row = Record<string, unknown>;

const num = (value: unknown) => (value == null ? null : Number(value));
const date = (value: string) => {
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
};

const reasonLabels: Record<string, string> = {
  PECA: 'Peça ou material',
  USUARIO: 'Retorno do usuário',
  FORNECEDOR: 'Fornecedor',
  APROVACAO: 'Aprovação',
  OUTRO: 'Outro motivo',
};

export async function buildReportModel(
  actorId: string,
  input: SearchParams,
  now = new Date(),
  options: { maxRows?: number } = {},
): Promise<ReportModel> {
  const viewer = await managementAccess(actorId);
  const request = parseReportRequest(input, now);
  const organizationId = viewer.organizationId;
  const maxRows = options.maxRows ?? 2000;
  const { start, end } = request.period;
  const has = (block: ReportBlockKey) => request.blocks.includes(block);
  const opt = (option: ReportSubOptionKey) => request.options.includes(option);

  let team: string | null = null;
  if (request.teamId) {
    const found = await db.team.findFirst({
      where: { id: request.teamId, organizationId },
      select: { name: true },
    });
    if (!found) throw new AppError('Equipe não encontrada.');
    team = found.name;
  }

  const teamOf = (alias: string) =>
    request.teamId
      ? Prisma.sql`AND ${Prisma.raw(`"${alias}"."teamId"`)} = ${request.teamId}`
      : Prisma.empty;
  const periodLabel =
    request.period.key === 'personalizado'
      ? `${date(request.period.from)} a ${date(request.period.to)}`
      : periodLabels[request.period.key as keyof typeof periodLabels];

  const model: ReportModel = {
    organizationName: viewer.organization.name,
    generatedBy: viewer.name,
    generatedAt: now,
    zone: request.period.zone,
    periodLabel,
    team,
    notices: [],
    options: request.options,
  };

  // Chamados resolvidos e suas esperas. Duração de espera recortada ao período no bloco Esperas.
  const steps = Prisma.sql`steps AS (
    SELECT ev."ticketId", ev."toStatus", ev."waitingReason", ev.note, ev."createdAt", ev.sequence,
      lead(ev."createdAt") OVER (PARTITION BY ev."ticketId" ORDER BY ev.sequence) AS next_at,
      k."resolvedAt" AS resolved_at
    FROM "TicketEvent" ev JOIN "Ticket" k ON k.id = ev."ticketId"
    WHERE k."organizationId" = ${organizationId} AND k.status = 'RESOLVIDO' AND ev."toStatus" IS NOT NULL
      AND ev.type IN ('CRIADO','ASSUMIDO','AGUARDANDO','RETOMADO','RESOLVIDO','STATUS_ALTERADO','EQUIPE_ALTERADA')
  ),
  wt AS (
    SELECT s."ticketId",
      SUM(EXTRACT(EPOCH FROM (LEAST(coalesce(s.next_at, s.resolved_at), s.resolved_at) - s."createdAt")))::float8 AS seconds
    FROM steps s WHERE s."toStatus" = 'AGUARDANDO' GROUP BY s."ticketId"
  )`;
  const who = Prisma.raw(`coalesce(a.name, 'Sem responsável')`);
  const cohortFrom = Prisma.sql`FROM "Ticket" t
    JOIN "Team" tm ON tm.id = t."teamId"
    LEFT JOIN "User" a ON a.id = t."assigneeId"`;
  const cohortWhere = Prisma.sql`WHERE t."organizationId" = ${organizationId} AND t.status = 'RESOLVIDO'
    AND t."resolvedAt" >= ${start} AND t."resolvedAt" < ${end} ${teamOf('t')}`;
  const lifetime = Prisma.sql`EXTRACT(EPOCH FROM (t."resolvedAt" - t."createdAt"))`;
  const validLifetime = Prisma.sql`t."resolvedAt" >= t."createdAt"`;

  // Intervalos AGUARDANDO de chamados resolvidos que intersectam o período.
  const intervals = Prisma.sql`, iv AS (
    SELECT s."ticketId", s."waitingReason", s.note, s."createdAt" AS since, s.sequence,
      GREATEST(0, EXTRACT(EPOCH FROM (LEAST(coalesce(s.next_at, s.resolved_at), s.resolved_at, ${end})
        - GREATEST(s."createdAt", ${start}))))::float8 AS seconds
    FROM steps s JOIN "Ticket" q ON q.id = s."ticketId"
    WHERE s."toStatus" = 'AGUARDANDO' AND s."createdAt" < ${end}
      AND coalesce(s.next_at, s.resolved_at) > ${start} ${teamOf('q')}
  )`;

  await db.$transaction(
    async (tx) => {
      if (has('resumo')) {
        const [summary] = await tx.$queryRaw<Row[]>(Prisma.sql`WITH ${steps}
          SELECT count(*)::int AS resolved,
            count(*) FILTER (WHERE t.origin = 'PORTAL')::int AS queue,
            count(*) FILTER (WHERE t.origin <> 'PORTAL')::int AS quick,
            avg(${lifetime}) FILTER (WHERE ${validLifetime})::float8 AS "meanAll",
            avg(${lifetime}) FILTER (WHERE t.origin = 'PORTAL' AND ${validLifetime})::float8 AS "meanQueue",
            avg(${lifetime}) FILTER (WHERE t.origin <> 'PORTAL' AND ${validLifetime})::float8 AS "meanQuick",
            count(wt."ticketId")::int AS waited,
            SUM(wt.seconds)::float8 AS "waitSeconds"
          ${cohortFrom} LEFT JOIN wt ON wt."ticketId" = t.id ${cohortWhere}`);
        const complexity = await tx.$queryRaw<Row[]>(Prisma.sql`SELECT t.complexity::text AS key,
            count(*)::int AS count ${cohortFrom} ${cohortWhere} GROUP BY t.complexity`);
        model.summary = {
          resolved: num(summary.resolved) ?? 0,
          queue: num(summary.queue) ?? 0,
          quick: num(summary.quick) ?? 0,
          meanResolution: num(summary.meanAll),
          meanQueue: num(summary.meanQueue),
          meanQuick: num(summary.meanQuick),
          waited: num(summary.waited) ?? 0,
          waitSeconds: num(summary.waitSeconds),
          complexity: complexity.map((r) => ({
            key: (r.key as string) ?? null,
            count: num(r.count) ?? 0,
          })),
        };
      }

      if (has('resumo') || has('tempos')) {
        const rows = await tx.$queryRaw<Row[]>(Prisma.sql`WITH ${steps}
          SELECT tm.key AS "teamKey", tm.name AS area, ${who} AS tech,
            count(*)::int AS resolved,
            count(*) FILTER (WHERE t.origin = 'PORTAL')::int AS queue,
            count(*) FILTER (WHERE t.origin <> 'PORTAL')::int AS quick,
            avg(${lifetime}) FILTER (WHERE ${validLifetime})::float8 AS "meanAll",
            avg(${lifetime}) FILTER (WHERE t.origin = 'PORTAL' AND ${validLifetime})::float8 AS "meanQueue",
            avg(${lifetime}) FILTER (WHERE t.origin <> 'PORTAL' AND ${validLifetime})::float8 AS "meanQuick",
            count(wt."ticketId")::int AS waited,
            SUM(wt.seconds)::float8 AS "waitSeconds"
          ${cohortFrom} LEFT JOIN wt ON wt."ticketId" = t.id ${cohortWhere}
          GROUP BY tm.key, tm.name, a.id, a.name ORDER BY tm.key, tech`);
        const complexity = await tx.$queryRaw<Row[]>(Prisma.sql`
          SELECT tm.key AS "teamKey", tm.name AS area, ${who} AS tech, t.complexity::text AS key,
            count(*)::int AS count
          ${cohortFrom} ${cohortWhere}
          GROUP BY tm.key, tm.name, a.id, a.name, t.complexity`);
        const byCard = new Map<string, ComplexityCount[]>();
        for (const r of complexity) {
          const k = JSON.stringify([r.teamKey, r.area, r.tech]);
          byCard.set(k, [
            ...(byCard.get(k) ?? []),
            { key: (r.key as string) ?? null, count: num(r.count) ?? 0 },
          ]);
        }
        const keyOf = (r: Row) => JSON.stringify([r.teamKey, r.area, r.tech]);
        if (has('resumo'))
          model.cards = rows.map((r) => ({
            tech: r.tech as string,
            area: r.area as string,
            teamKey: r.teamKey as string,
            resolved: num(r.resolved) ?? 0,
            queue: num(r.queue) ?? 0,
            quick: num(r.quick) ?? 0,
            meanResolution: num(r.meanAll),
            waited: num(r.waited) ?? 0,
            waitSeconds: num(r.waitSeconds),
            complexity: byCard.get(keyOf(r)) ?? [],
          }));
        if (has('tempos'))
          model.resolutionTimes = rows.map((r) => ({
            tech: r.tech as string,
            area: r.area as string,
            teamKey: r.teamKey as string,
            queue: num(r.meanQueue),
            quick: num(r.meanQuick),
            all: num(r.meanAll),
          }));
      }

      if (has('tempos')) {
        const rows = await tx.$queryRaw<Row[]>(Prisma.sql`WITH first AS (
            SELECT DISTINCT ON (ev."ticketId") ev."ticketId",
              coalesce(ev."targetUserId", ev."actorId") AS user_id,
              EXTRACT(EPOCH FROM (ev."createdAt" - t."createdAt"))::float8 AS seconds
            FROM "TicketEvent" ev JOIN "Ticket" t ON t.id = ev."ticketId"
            WHERE t."organizationId" = ${organizationId} AND ev.type = 'ASSUMIDO'
              AND t.origin = 'PORTAL' AND t."createdAt" >= ${start} AND t."createdAt" < ${end} ${teamOf('t')}
            ORDER BY ev."ticketId", ev.sequence)
          SELECT coalesce(tm.key, 'NONE') AS "teamKey", coalesce(tm.name, 'Sem equipe') AS area,
            u.name AS tech,
            count(*) FILTER (WHERE f.seconds >= 0)::int AS n,
            avg(f.seconds) FILTER (WHERE f.seconds >= 0)::float8 AS mean,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY f.seconds) FILTER (WHERE f.seconds >= 0)::float8 AS median
          FROM first f JOIN "User" u ON u.id = f.user_id LEFT JOIN "Team" tm ON tm.id = u.\"teamId\"
          GROUP BY tm.key, tm.name, u.id, u.name ORDER BY tm.key, u.name`);
        model.assume = rows.map((r) => ({
          tech: r.tech as string,
          area: r.area as string,
          teamKey: r.teamKey as string,
          n: num(r.n) ?? 0,
          mean: num(r.mean),
          median: num(r.median),
        }));
      }

      if (has('esperas')) {
        const reasons = await tx.$queryRaw<Row[]>(Prisma.sql`WITH ${steps} ${intervals}
          SELECT iv."waitingReason"::text AS reason, count(DISTINCT iv."ticketId")::int AS tickets,
            count(*)::int AS times, SUM(iv.seconds)::float8 AS seconds
          FROM iv GROUP BY iv."waitingReason" ORDER BY SUM(iv.seconds) DESC`);
        model.waitReasons = reasons.map((r) => {
          const tickets = num(r.tickets) ?? 0;
          const seconds = num(r.seconds);
          const reason = (r.reason as string) ?? null;
          return {
            reason,
            label: reason ? (reasonLabels[reason] ?? 'Outro motivo') : 'Sem motivo',
            tickets,
            times: num(r.times) ?? 0,
            seconds,
            meanPerTicket: seconds != null && tickets ? seconds / tickets : null,
          };
        });
        const rows = await tx.$queryRaw<Row[]>(Prisma.sql`WITH ${steps} ${intervals}
          SELECT q.number AS ticket, tm.key AS "teamKey", tm.name AS area, ${who} AS tech,
            q.origin = 'ATENDIMENTO_RAPIDO' AS quick,
            ${opt('descricao') ? Prisma.sql`q.description` : Prisma.sql`NULL::text`} AS description,
            iv."waitingReason"::text AS reason,
            ${opt('explicacao') ? Prisma.sql`iv.note` : Prisma.sql`NULL::text`} AS note,
            iv.since, iv.seconds
          FROM iv JOIN "Ticket" q ON q.id = iv."ticketId"
          JOIN "Team" tm ON tm.id = q."teamId"
          LEFT JOIN "User" a ON a.id = q."assigneeId"
          ORDER BY q.number, iv.sequence LIMIT ${maxRows + 1}`);
        if (rows.length > maxRows)
          model.notices.push(`Lista de esperas cortada em ${maxRows}; use o CSV para o total.`);
        model.waits = rows.slice(0, maxRows).map((r) => ({
          ticket: num(r.ticket) ?? 0,
          tech: r.tech as string,
          area: r.area as string,
          teamKey: r.teamKey as string,
          quick: Boolean(r.quick),
          description: (r.description as string) ?? null,
          reason: (r.reason as string) ?? null,
          note: (r.note as string) ?? null,
          since: r.since as Date,
          seconds: num(r.seconds),
        }));
      }

      if (has('chamados')) {
        const rows = await tx.$queryRaw<Row[]>(Prisma.sql`WITH ${steps}
          SELECT t.number, tm.key AS "teamKey", tm.name AS area, ${who} AS tech,
            c.name AS category,
            ${opt('complexidade') ? Prisma.sql`t.complexity::text` : Prisma.sql`NULL::text`} AS complexity,
            ${opt('descricao') ? Prisma.sql`t.description` : Prisma.sql`NULL::text`} AS description,
            ${opt('solucao') ? Prisma.sql`(SELECT ev.note FROM "TicketEvent" ev WHERE ev."ticketId" = t.id AND ev."toStatus" = 'RESOLVIDO' ORDER BY ev.sequence DESC LIMIT 1)` : Prisma.sql`NULL::text`} AS solution,
            ${opt('datas') ? Prisma.sql`t."createdAt"` : Prisma.sql`NULL::timestamp`} AS created,
            ${opt('datas') ? Prisma.sql`t."resolvedAt"` : Prisma.sql`NULL::timestamp`} AS resolved,
            t.origin = 'ATENDIMENTO_RAPIDO' AS quick,
            ${lifetime}::float8 AS seconds,
            wt.seconds AS "waitSeconds"
          ${cohortFrom} LEFT JOIN "Category" c ON c.id = t."categoryId" LEFT JOIN wt ON wt."ticketId" = t.id
          ${cohortWhere}
          ORDER BY tm.key, tech, t."resolvedAt", t.number LIMIT ${maxRows + 1}`);
        if (rows.length > maxRows)
          model.notices.push(`Lista de chamados cortada em ${maxRows}; use o CSV para o total.`);
        const groups = new Map<
          string,
          { area: string; teamKey: string; tech: string; tickets: ResolvedTicket[] }
        >();
        for (const r of rows.slice(0, maxRows)) {
          const key = JSON.stringify([r.teamKey, r.area, r.tech]);
          const group = groups.get(key) ?? {
            area: r.area as string,
            teamKey: r.teamKey as string,
            tech: r.tech as string,
            tickets: [],
          };
          group.tickets.push({
            number: num(r.number) ?? 0,
            quick: Boolean(r.quick),
            category: (r.category as string) ?? null,
            description: (r.description as string) ?? null,
            solution: (r.solution as string) ?? null,
            complexity: (r.complexity as string) ?? null,
            created: (r.created as Date) ?? null,
            resolved: (r.resolved as Date) ?? null,
            seconds: num(r.seconds),
            waitSeconds: num(r.waitSeconds),
          });
          groups.set(key, group);
        }
        model.resolved = [...groups.values()];
      }

      if (has('pendencias')) {
        const pendingWhere = Prisma.sql`WHERE t."organizationId" = ${organizationId} AND t.status <> 'RESOLVIDO' ${teamOf('t')}`;
        const rows = await tx.$queryRaw<
          Row[]
        >(Prisma.sql`SELECT tm.key AS "teamKey", tm.name AS area,
            ${who} AS tech,
            count(*)::int AS total,
            count(*) FILTER (WHERE t.status IN ('NOVO', 'EM_ATENDIMENTO'))::int AS open,
            count(*) FILTER (WHERE t.status = 'AGUARDANDO')::int AS waiting,
            min(t."createdAt") AS "oldestAt"
          ${cohortFrom} ${pendingWhere}
          GROUP BY tm.key, tm.name, a.id, a.name ORDER BY tm.key, tech`);
        const now = model.generatedAt;
        const rowsOut: PendingRow[] = rows.map((r) => ({
          area: r.area as string,
          teamKey: r.teamKey as string,
          tech: r.tech as string,
          total: num(r.total) ?? 0,
          open: num(r.open) ?? 0,
          waiting: num(r.waiting) ?? 0,
          oldestSeconds: r.oldestAt
            ? (now.getTime() - (r.oldestAt as Date).getTime()) / 1000
            : null,
        }));
        const pending: NonNullable<ReportModel['pending']> = { rows: rowsOut, listCut: false };
        if (has('pendencias') && opt('listaPendentes')) {
          const list = await tx.$queryRaw<Row[]>(Prisma.sql`SELECT t.number, tm.name AS area,
              ${who} AS tech, t.status::text AS status, t."createdAt" AS created,
              ${opt('descricao') ? Prisma.sql`t.description` : Prisma.sql`NULL::text`} AS description
            ${cohortFrom} ${pendingWhere}
            ORDER BY t."createdAt", t.number LIMIT ${maxRows + 1}`);
          pending.listCut = list.length > maxRows;
          if (pending.listCut)
            model.notices.push(`Lista de pendentes cortada em ${maxRows}; use o CSV para o total.`);
          pending.list = list.slice(0, maxRows).map((r) => ({
            number: num(r.number) ?? 0,
            area: r.area as string,
            tech: r.tech as string,
            status: r.status as string,
            created: (r.created as Date) ?? null,
            seconds: r.created ? (now.getTime() - (r.created as Date).getTime()) / 1000 : null,
            description: (r.description as string) ?? null,
          }));
        }
        model.pending = pending;
      }
    },
    { isolationLevel: 'RepeatableRead', timeout: 120000 },
  );

  return model;
}
