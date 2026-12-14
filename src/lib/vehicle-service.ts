import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { db } from './db';
import { actor } from './access';
import { AppError } from './errors';
import { fleetEnabled } from './teams';
import { param, type SearchParams } from './period';

const PAGE_SIZE = 50;
const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

// Separators are dropped; anything else outside A-Z/0-9 (accents included) is rejected, not stripped.
export function normalizeVehicleCode(raw: string) {
  const compact = raw.replace(/[\s.\-]/g, '');
  if (!/^[A-Za-z0-9]{2,10}$/.test(compact)) throw new AppError('Use de 2 a 10 letras ou números.');
  return compact.toUpperCase();
}
export const vehicleLabel = (v: { code: string; description: string }) =>
  `${v.code} · ${v.description}`;

const vehicleSchema = z.object({
  id: z.string().max(100).optional(),
  code: z.string().max(100).optional(),
  description: z.string().trim().min(2).max(40),
  companyId: z.string().max(100).nullable().optional(),
  active: z.boolean().optional(),
});
export async function saveVehicle(
  actorId: string,
  input: unknown,
  env: NodeJS.ProcessEnv = process.env,
) {
  const data = vehicleSchema.parse(input);
  const user = await actor(db, actorId, ['ADMIN']);
  if (!fleetEnabled(env)) throw new AppError('Veículo indisponível.');
  if (
    data.companyId &&
    !(await db.company.findFirst({
      where: { id: data.companyId, organizationId: user.organizationId },
      select: { id: true },
    }))
  )
    throw new AppError('Filial indisponível.');
  try {
    if (data.id) {
      const current = await db.vehicle.findFirst({
        where: { id: data.id, organizationId: user.organizationId },
      });
      if (!current) throw new AppError('Veículo não encontrado.', 404);
      if (data.code !== undefined && normalizeVehicleCode(data.code) !== current.code)
        throw new AppError('Placa ou código não pode ser alterado.');
      return await db.vehicle.update({
        where: { id: current.id },
        data: {
          description: data.description,
          ...(data.companyId !== undefined && { companyId: data.companyId || null }),
          ...(data.active !== undefined && { active: data.active }),
        },
      });
    }
    return await db.vehicle.create({
      data: {
        organizationId: user.organizationId,
        code: normalizeVehicleCode(data.code ?? ''),
        description: data.description,
        companyId: data.companyId || null,
        active: data.active ?? true,
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError('Já existe um veículo com este código.', 409);
    throw error;
  }
}
export async function vehicleOptions(actorId: string) {
  const user = await actor(db, actorId, ['FUNCIONARIO', 'GESTOR', 'TI', 'ADMIN']);
  return db.vehicle.findMany({
    where: { organizationId: user.organizationId, active: true },
    select: { id: true, code: true, description: true },
    orderBy: { code: 'asc' },
  });
}
export async function adminVehicles(actorId: string, input: SearchParams) {
  const user = await actor(db, actorId, ['ADMIN']);
  const term = param(input, 'q').trim().slice(0, 100);
  // Codes are stored without separators, so "abc-1234" must also find "ABC1234".
  const compact = term.replace(/[\s.\-]/g, '').toUpperCase();
  const where: Prisma.VehicleWhereInput = {
    organizationId: user.organizationId,
    ...(term && {
      OR: [
        { code: { contains: term, mode: 'insensitive' } },
        ...(compact ? [{ code: { contains: compact } }] : []),
        { description: { contains: term, mode: 'insensitive' } },
      ],
    }),
  };
  const total = await db.vehicle.count({ where });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requested = Math.max(1, Math.min(100000, Math.trunc(Number(param(input, 'pagina'))) || 1));
  const page = Math.min(requested, pages);
  const rows = await db.vehicle.findMany({
    where,
    include: { company: { select: { displayName: true } } },
    orderBy: [{ code: 'asc' }, { id: 'asc' }],
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });
  return { rows, page, pages, total };
}
