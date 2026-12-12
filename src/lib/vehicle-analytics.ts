import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { db } from './db';
import { AppError } from './errors';
import { managementAccess } from './analytics-service';
import { param, resolvePeriod, type SearchParams } from './period';

const PAGE_SIZE = 50;
const filtersSchema = z.object({
  company: z.string().max(100).optional(),
  situacao: z.enum(['ativos', 'inativos', 'todos']).default('ativos'),
});
const pageOf = (input: SearchParams, total: number) => {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requested = Math.max(1, Math.min(100000, Math.trunc(Number(param(input, 'pagina'))) || 1));
  return { pages, page: Math.min(requested, pages) };
};
const bound = (date: Date) => Prisma.sql`${date.toISOString()}::timestamptz AT TIME ZONE 'UTC'`;

export type VehicleRow = {
  id: string;
  code: string;
  description: string;
  companyName: string | null;
  active: boolean;
  periodTickets: number;
  openTickets: number;
};
// A ticket counts for the vehicle it has NOW (Ticket.vehicleId), by opening date. "Open" is the
// current state and ignores the period. The company filter is the vehicle's own company.
export async function vehicleReport(actorId: string, input: SearchParams, now = new Date()) {
  const viewer = await managementAccess(actorId);
  const period = resolvePeriod(input, now);
  const parsed = filtersSchema.parse({
    company: param(input, 'company') || undefined,
    situacao: param(input, 'situacao') || undefined,
  });
  const where: Prisma.VehicleWhereInput = {
    organizationId: viewer.organizationId,
    ...(parsed.company && { companyId: parsed.company === 'none' ? null : parsed.company }),
    ...(parsed.situacao !== 'todos' && { active: parsed.situacao === 'ativos' }),
  };
  const total = await db.vehicle.count({ where });
  const { page, pages } = pageOf(input, total);
  const conditions = [Prisma.sql`v."organizationId"=${viewer.organizationId}`];
  if (parsed.company)
    conditions.push(
      parsed.company === 'none'
        ? Prisma.sql`v."companyId" IS NULL`
        : Prisma.sql`v."companyId"=${parsed.company}`,
    );
  if (parsed.situacao !== 'todos')
    conditions.push(Prisma.sql`v.active=${parsed.situacao === 'ativos'}`);
  const rows = await db.$queryRaw<VehicleRow[]>(Prisma.sql`
    SELECT v.id, v.code, v.description, c."displayName" AS "companyName", v.active,
      count(t.id) FILTER (WHERE t."createdAt">=${bound(period.start)} AND t."createdAt"<${bound(period.end)})::int AS "periodTickets",
      count(t.id) FILTER (WHERE t.status<>'RESOLVIDO')::int AS "openTickets"
    FROM "Vehicle" v LEFT JOIN "Company" c ON c.id=v."companyId"
    LEFT JOIN "Ticket" t ON t."vehicleId"=v.id AND t."organizationId"=v."organizationId"
    WHERE ${Prisma.join(conditions, ' AND ')}
    GROUP BY v.id, c."displayName"
    ORDER BY "periodTickets" DESC, v.code ASC, v.id ASC
    LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);
  return { rows, page, pages, total, filters: { ...period, ...parsed } };
}

export type VehicleHistoryRow = {
  ticketId: string;
  number: number;
  createdAt: Date;
  categoryName: string | null;
  status: string;
  assigneeName: string | null;
  totalMinutes: number | null;
};
export async function vehicleHistory(
  actorId: string,
  vehicleId: string,
  input: SearchParams,
  now = new Date(),
) {
  const viewer = await managementAccess(actorId);
  const vehicle = await db.vehicle.findFirst({
    where: { id: vehicleId, organizationId: viewer.organizationId },
    select: {
      id: true,
      code: true,
      description: true,
      active: true,
      company: { select: { displayName: true } },
    },
  });
  if (!vehicle) throw new AppError('Veículo não encontrado.', 404);
  const period = resolvePeriod(input, now);
  const total = await db.ticket.count({
    where: {
      organizationId: viewer.organizationId,
      vehicleId: vehicle.id,
      createdAt: { gte: period.start, lt: period.end },
    },
  });
  const { page, pages } = pageOf(input, total);
  // Deliberately minimal: no description, requester, comments or photos (GESTOR has no operational detail).
  const rows = await db.$queryRaw<VehicleHistoryRow[]>(Prisma.sql`
    SELECT t.id AS "ticketId", t.number, t."createdAt", c.name AS "categoryName", t.status::text AS status,
      a.name AS "assigneeName",
      CASE WHEN t."resolvedAt">=t."createdAt" THEN round(extract(epoch FROM (t."resolvedAt"-t."createdAt"))/60)::int END AS "totalMinutes"
    FROM "Ticket" t LEFT JOIN "Category" c ON c.id=t."categoryId" LEFT JOIN "User" a ON a.id=t."assigneeId"
    WHERE t."organizationId"=${viewer.organizationId} AND t."vehicleId"=${vehicle.id}
      AND t."createdAt">=${bound(period.start)} AND t."createdAt"<${bound(period.end)}
    ORDER BY t."createdAt" DESC, t.id ASC
    LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);
  return { vehicle, rows, page, pages, total, filters: { ...period } };
}
