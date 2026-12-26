import { z } from 'zod';
import {
  Prisma,
  type WorkOrder,
  type WorkOrderAttachmentKind,
  type WorkOrderStatus,
} from '../generated/prisma/client';
import { actor } from './access';
import { db } from './db';
import { AppError } from './errors';
import { APP_ORGANIZATION_ID } from './config';
import { processAuthorizationPhoto } from './stock-photo';

export const MAX_WORK_ORDER_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_WORK_ORDER_IMAGE_BYTES = 4 * 1024 * 1024;
export const WORK_ORDER_RETENTION_DAYS = 60;

export type WorkOrderAttachmentInput = {
  kind: WorkOrderAttachmentKind;
  mime: 'application/pdf' | 'image/webp';
  data: Buffer;
  size: number;
  originalName?: string;
};

type Tx = Prisma.TransactionClient;
type WorkOrderAttachmentUpload = Omit<WorkOrderAttachmentInput, 'mime'> & { mime: string };
const statuses = [
  'ABERTA',
  'EM_AVALIACAO',
  'EM_MANUTENCAO',
  'EM_VISITA_TECNICA',
  'CONCLUIDA',
] as const;
const idSchema = z
  .string()
  .trim()
  .min(1, 'Informe um identificador válido.')
  .max(100, 'Identificador inválido.');
const text = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label}: use pelo menos ${min} caracteres.`)
    .max(max, `${label}: use no máximo ${max} caracteres.`);
const createSchema = z.object({
  assigneeId: idSchema,
  productType: text(2, 60, 'Tipo do produto'),
  productBrand: text(2, 60, 'Marca'),
  productModel: text(2, 60, 'Modelo'),
  serialNumber: z
    .string()
    .trim()
    .max(60, 'Número de série: use no máximo 60 caracteres.')
    .nullish()
    .transform((value) => value || null),
  reportedDefect: text(10, 500, 'Defeito relatado'),
  customerName: text(2, 100, 'Nome do cliente'),
  customerPhone: text(8, 20, 'Telefone').regex(
    /^[0-9 ()+-]+$/,
    'Telefone: use apenas dígitos, espaço, parênteses, hífen e +.',
  ),
});
const attachmentSchema = z.object({
  kind: z.enum(['PDF', 'IMAGEM']),
  mime: z.string(),
  data: z.instanceof(Buffer),
  size: z.number().int().positive('O tamanho do pedido é inválido.'),
  originalName: z.string().optional(),
});
const assessmentSchema = z.object({ assessment: text(10, 1000, 'Avaliação') });
const conclusionSchema = z.object({ conclusion: text(10, 1000, 'Relatório de conclusão') });
const listSchema = z.object({
  status: z.enum(statuses).optional(),
  assigneeId: idSchema.optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new AppError(
      'Confira os campos informados. ' +
        (result.error.issues.find((issue) =>
          ['custom', 'too_small', 'too_big', 'invalid_format'].includes(issue.code),
        )?.message ?? 'Valor inválido.'),
    );
  return result.data;
}
const safePage = (value: unknown) =>
  typeof value === 'number' ? Math.max(1, Math.min(100000, Math.trunc(value) || 1)) : 1;

async function workOrderActor(tx: Tx, actorId: string) {
  const user = await actor(tx, actorId);
  // Read the module's permission without expanding the shared authentication DTO.
  const current = await tx.user.findFirst({
    where: {
      id: user.id,
      organizationId: user.organizationId,
      active: true,
      mustChangePassword: false,
      organization: { active: true },
    },
    select: {
      role: true,
      podeAbrirOS: true,
      teamId: true,
      team: { select: { key: true, active: true } },
    },
  });
  if (!current) throw new AppError('Sua sessão não permite esta operação. Entre novamente.', 401);
  if (current.role === 'GESTOR') throw new AppError('OS não encontrada.', 404);
  return { ...user, ...current };
}
type Viewer = Awaited<ReturnType<typeof workOrderActor>>;
const isMaintenance = (user: Viewer) =>
  user.role === 'TI' && user.team?.key === 'MANUTENCAO' && user.team.active;
function readScope(user: Viewer): Prisma.WorkOrderWhereInput {
  return {
    organizationId: user.organizationId,
    ...(user.role !== 'ADMIN' &&
      !isMaintenance(user) && {
        OR: [{ openedById: user.id }, ...(user.role === 'TI' ? [{ assigneeId: user.id }] : [])],
      }),
  };
}
const orderInclude = {
  openedBy: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true, team: { select: { key: true, name: true } } } },
  attachment: {
    select: { id: true, kind: true, mime: true, size: true, originalName: true, createdAt: true },
  },
} as const satisfies Prisma.WorkOrderInclude;

async function mutation<T>(actorId: string, run: (tx: Tx, user: Viewer) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    const initial = await workOrderActor(tx, actorId);
    // Queue membership and ordering change together. Serialize this module per organization,
    // then lock the relevant rows; this also handles an initially empty technician queue.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('work-orders'), hashtext(${initial.organizationId}))`;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${initial.id} AND "organizationId"=${initial.organizationId} FOR SHARE`;
    const user = await workOrderActor(tx, actorId);
    return run(tx, user);
  });
}

async function lockedOrder(tx: Tx, user: Viewer, id: string) {
  await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id=${id} AND "organizationId"=${user.organizationId} FOR UPDATE`;
  const order = await tx.workOrder.findFirst({ where: { id, ...readScope(user) } });
  if (!order) throw new AppError('OS não encontrada.', 404);
  return order;
}
function manages(user: Viewer, order: WorkOrder) {
  if (user.role !== 'ADMIN' && !(user.role === 'TI' && order.assigneeId === user.id))
    throw new AppError('Somente o responsável ou um administrador pode realizar esta ação.', 403);
}
function requireStatus(order: WorkOrder, allowed: readonly WorkOrderStatus[]) {
  if (!allowed.includes(order.status))
    throw new AppError('Esta alteração não é permitida na etapa atual da OS.', 409);
}
async function assignee(tx: Tx, organizationId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id} AND "organizationId"=${organizationId} FOR SHARE`;
  const user = await tx.user.findFirst({
    where: {
      id,
      organizationId,
      active: true,
      role: 'TI',
      team: { key: 'MANUTENCAO', active: true, organizationId },
    },
    select: { id: true },
  });
  if (!user) throw new AppError('Selecione um técnico ativo da Manutenção.');
  return user;
}
async function lockedQueue(tx: Tx, organizationId: string, assigneeId: string) {
  return tx.$queryRaw<{ id: string; priorityPosition: number }[]>`
    SELECT id, "priorityPosition" FROM "WorkOrder"
    WHERE "organizationId"=${organizationId} AND "assigneeId"=${assigneeId} AND status<>'CONCLUIDA'
    ORDER BY "priorityPosition", id FOR UPDATE`;
}
async function priority(
  tx: Tx,
  user: Viewer,
  row: { id: string; priorityPosition: number },
  position: number,
) {
  if (row.priorityPosition === position) return;
  const changed = await tx.workOrder.updateMany({
    where: {
      id: row.id,
      organizationId: user.organizationId,
      status: { not: 'CONCLUIDA' },
      priorityPosition: row.priorityPosition,
    },
    data: { priorityPosition: position },
  });
  if (changed.count !== 1)
    throw new AppError('A fila mudou. Atualize a lista e tente novamente.', 409);
  await tx.workOrderEvent.create({
    data: {
      workOrderId: row.id,
      actorId: user.id,
      type: 'PRIORIDADE_ALTERADA',
      note: `Prioridade alterada de ${row.priorityPosition} para ${position}.`,
    },
  });
}
async function compactQueue(tx: Tx, user: Viewer, assigneeId: string) {
  const rows = await lockedQueue(tx, user.organizationId, assigneeId);
  for (const [index, row] of rows.entries()) await priority(tx, user, row, index + 1);
}

async function prepareAttachment(input: WorkOrderAttachmentUpload) {
  const file = parse(attachmentSchema, input);
  if (file.size !== file.data.length) throw new AppError('O tamanho do pedido é inválido.');
  const limit = file.kind === 'PDF' ? MAX_WORK_ORDER_PDF_BYTES : MAX_WORK_ORDER_IMAGE_BYTES;
  if (file.data.length > limit)
    throw new AppError(file.kind === 'PDF' ? 'O PDF passa de 5 MB.' : 'A imagem passa de 4 MB.');
  const originalName =
    file.originalName
      ?.split(/[\\/]/)
      .pop()
      ?.replace(/[^\p{L}\p{N} ._()-]/gu, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 120) || null;
  if (file.kind === 'PDF') {
    if (!file.data.subarray(0, 5).equals(Buffer.from('%PDF-')))
      throw new AppError('Envie um arquivo PDF válido.');
    return {
      kind: file.kind,
      mime: 'application/pdf',
      data: new Uint8Array(file.data),
      size: file.size,
      originalName,
    };
  }
  const photo = await processAuthorizationPhoto(file.data);
  return {
    kind: file.kind,
    mime: photo.mime,
    data: new Uint8Array(photo.data),
    size: photo.size,
    originalName,
  };
}

export async function createWorkOrder(
  actorId: string,
  input: unknown,
  attachment: WorkOrderAttachmentUpload,
): Promise<WorkOrder> {
  const initial = await workOrderActor(db, actorId);
  if (!initial.podeAbrirOS) throw new AppError('OS não encontrada.', 404);
  const data = parse(createSchema, input);
  // Decode outside the transaction; authorization is checked again after acquiring the lock.
  const file = await prepareAttachment(attachment);
  return mutation(actorId, async (tx, user) => {
    if (!user.podeAbrirOS) throw new AppError('OS não encontrada.', 404);
    const technician = await assignee(tx, user.organizationId, data.assigneeId);
    const rows = await lockedQueue(tx, user.organizationId, technician.id);
    return tx.workOrder.create({
      data: {
        ...data,
        organizationId: user.organizationId,
        openedById: user.id,
        priorityPosition: (rows.at(-1)?.priorityPosition ?? 0) + 1,
        attachment: { create: { ...file, organizationId: user.organizationId } },
        events: { create: { actorId: user.id, type: 'CRIADA', toStatus: 'ABERTA' } },
      },
    });
  });
}

export async function listWorkOrders(actorId: string, input: unknown = {}) {
  const user = await workOrderActor(db, actorId);
  if (
    user.role !== 'ADMIN' &&
    !isMaintenance(user) &&
    !user.podeAbrirOS &&
    !(await db.workOrder.count({ where: readScope(user) }))
  )
    throw new AppError('OS não encontrada.', 404);
  const filters = parse(listSchema, input);
  const raw = input && typeof input === 'object' && 'page' in input ? input.page : undefined;
  const page = safePage(raw);
  const where: Prisma.WorkOrderWhereInput = {
    ...readScope(user),
    ...(filters.status && { status: filters.status }),
    ...(filters.assigneeId && { assigneeId: filters.assigneeId }),
  };
  const [items, total] = await db.$transaction(
    [
      db.workOrder.findMany({
        where,
        include: orderInclude,
        orderBy: [{ assigneeId: 'asc' }, { priorityPosition: 'asc' }, { id: 'asc' }],
        take: 20,
        skip: (page - 1) * 20,
      }),
      db.workOrder.count({ where }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return { items, total, page };
}

export async function getWorkOrder(actorId: string, id: string, eventsPage = 1) {
  const user = await workOrderActor(db, actorId);
  const page = safePage(eventsPage);
  const order = await db.workOrder.findFirst({
    where: { id, ...readScope(user) },
    include: {
      ...orderInclude,
      _count: { select: { events: true } },
      events: {
        include: { actor: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        skip: (page - 1) * 20,
      },
    },
  });
  if (!order) throw new AppError('OS não encontrada.', 404);
  return { ...order, events: order.events.reverse(), eventsPage: page };
}

export async function readWorkOrderAttachment(actorId: string, id: string) {
  const user = await workOrderActor(db, actorId);
  const file = await db.workOrderAttachment.findFirst({
    where: { workOrderId: id, organizationId: user.organizationId, workOrder: readScope(user) },
    select: { data: true, mime: true, kind: true, originalName: true },
  });
  if (!file) throw new AppError('Pedido não encontrado.', 404);
  return { ...file, data: Buffer.from(file.data) };
}

async function updateStage(
  tx: Tx,
  user: Viewer,
  order: WorkOrder,
  status: WorkOrderStatus,
  extra: { conclusion?: string; concludedAt?: Date } = {},
) {
  const changed = await tx.workOrder.updateMany({
    where: {
      id: order.id,
      organizationId: user.organizationId,
      status: order.status,
      assigneeId: order.assigneeId,
    },
    data: { status, ...extra },
  });
  if (changed.count !== 1)
    throw new AppError('A OS mudou. Atualize a página e tente novamente.', 409);
  await tx.workOrderEvent.create({
    data: {
      workOrderId: order.id,
      actorId: user.id,
      type: status === 'CONCLUIDA' ? 'CONCLUIDA' : 'ETAPA_ALTERADA',
      fromStatus: order.status,
      toStatus: status,
    },
  });
  return tx.workOrder.findUniqueOrThrow({ where: { id: order.id } });
}
async function transition(actorId: string, id: string, from: WorkOrderStatus, to: WorkOrderStatus) {
  return mutation(actorId, async (tx, user) => {
    const order = await lockedOrder(tx, user, id);
    manages(user, order);
    requireStatus(order, [from]);
    if (
      from === 'EM_AVALIACAO' &&
      !assessmentSchema.safeParse({ assessment: order.assessment }).success
    )
      throw new AppError('Registre a avaliação antes de iniciar a manutenção.');
    return updateStage(tx, user, order, to);
  });
}
export async function startAssessment(actorId: string, id: string) {
  return transition(actorId, id, 'ABERTA', 'EM_AVALIACAO');
}
export async function registerAssessment(actorId: string, id: string, input: unknown) {
  return mutation(actorId, async (tx, user) => {
    const order = await lockedOrder(tx, user, id);
    manages(user, order);
    requireStatus(order, ['EM_AVALIACAO']);
    const data = parse(assessmentSchema, input);
    const changed = await tx.workOrder.updateMany({
      where: {
        id,
        organizationId: user.organizationId,
        status: 'EM_AVALIACAO',
        assigneeId: order.assigneeId,
      },
      data,
    });
    if (changed.count !== 1)
      throw new AppError('A OS mudou. Atualize a página e tente novamente.', 409);
    // Free text stays on the OS. Events must not retain customer information after purging.
    await tx.workOrderEvent.create({
      data: { workOrderId: id, actorId: user.id, type: 'AVALIACAO_REGISTRADA' },
    });
    return tx.workOrder.findUniqueOrThrow({ where: { id } });
  });
}
export async function moveToMaintenance(actorId: string, id: string) {
  return transition(actorId, id, 'EM_AVALIACAO', 'EM_MANUTENCAO');
}
export async function moveToVisit(actorId: string, id: string) {
  return transition(actorId, id, 'EM_MANUTENCAO', 'EM_VISITA_TECNICA');
}
export async function backToMaintenance(actorId: string, id: string) {
  return transition(actorId, id, 'EM_VISITA_TECNICA', 'EM_MANUTENCAO');
}
export async function conclude(actorId: string, id: string, input: unknown) {
  return mutation(actorId, async (tx, user) => {
    const order = await lockedOrder(tx, user, id);
    manages(user, order);
    requireStatus(order, ['EM_MANUTENCAO', 'EM_VISITA_TECNICA']);
    const data = parse(conclusionSchema, input);
    const completed = await updateStage(tx, user, order, 'CONCLUIDA', {
      ...data,
      concludedAt: new Date(),
    });
    await compactQueue(tx, user, order.assigneeId);
    return completed;
  });
}

export async function reorderPriorities(actorId: string, orderedIds: unknown) {
  return mutation(actorId, async (tx, user) => {
    if (user.role !== 'TI')
      throw new AppError('Somente o técnico responsável pode organizar sua fila.', 403);
    const ids = parse(z.array(idSchema), orderedIds);
    const rows = await lockedQueue(tx, user.organizationId, user.id);
    if (!rows.length && ids.length) throw new AppError('Organize somente as suas OS abertas.', 403);
    const positions = new Map(rows.map((row) => [row.id, row]));
    if (
      ids.length !== rows.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !positions.has(id))
    )
      throw new AppError(
        'A lista deve conter todas e somente as suas OS abertas, sem repetição. Atualize a fila.',
        409,
      );
    for (const [index, id] of ids.entries())
      await priority(tx, user, positions.get(id)!, index + 1);
    return tx.workOrder.findMany({
      where: {
        organizationId: user.organizationId,
        assigneeId: user.id,
        status: { not: 'CONCLUIDA' },
      },
      orderBy: [{ priorityPosition: 'asc' }, { id: 'asc' }],
    });
  });
}

export async function reassignWorkOrder(actorId: string, id: string, newAssigneeId: string) {
  return mutation(actorId, async (tx, user) => {
    const order = await lockedOrder(tx, user, id);
    if (user.role !== 'ADMIN' && order.openedById !== user.id)
      throw new AppError(
        'Somente quem abriu a OS ou um administrador pode trocar o responsável.',
        403,
      );
    const target = await assignee(tx, user.organizationId, parse(idSchema, newAssigneeId));
    if (target.id === order.assigneeId) return order;
    const targetRows =
      order.status === 'CONCLUIDA' ? null : await lockedQueue(tx, user.organizationId, target.id);
    const changed = await tx.workOrder.updateMany({
      where: {
        id,
        organizationId: user.organizationId,
        status: order.status,
        assigneeId: order.assigneeId,
      },
      data: {
        assigneeId: target.id,
        ...(targetRows && { priorityPosition: (targetRows.at(-1)?.priorityPosition ?? 0) + 1 }),
      },
    });
    if (changed.count !== 1)
      throw new AppError('A OS mudou. Atualize a página e tente novamente.', 409);
    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        actorId: user.id,
        type: 'ATRIBUIDA',
        note: `Responsável alterado de ${order.assigneeId} para ${target.id}.`,
      },
    });
    if (order.status !== 'CONCLUIDA') await compactQueue(tx, user, order.assigneeId);
    return tx.workOrder.findUniqueOrThrow({ where: { id } });
  });
}

export async function purgeExpiredWorkOrderPersonalData(
  now = new Date(),
  limit = 200,
): Promise<number> {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw new AppError('Data de retenção inválida.');
  const cutoff = new Date(now.getTime() - WORK_ORDER_RETENTION_DAYS * 86400000);
  const take = Math.max(1, Math.min(2000, Math.trunc(limit) || 200));
  const where: Prisma.WorkOrderWhereInput = {
    organizationId: APP_ORGANIZATION_ID,
    status: 'CONCLUIDA',
    concludedAt: { lte: cutoff },
    personalDataPurgedAt: null,
  };
  const candidates = await db.workOrder.findMany({
    where,
    select: { id: true },
    orderBy: [{ concludedAt: 'asc' }, { id: 'asc' }],
    take,
  });
  let purged = 0;
  for (const { id } of candidates) {
    try {
      const removed = await db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "WorkOrder"
          WHERE id=${id} AND "organizationId"=${APP_ORGANIZATION_ID} AND status='CONCLUIDA'
            AND "concludedAt"<=${cutoff} AND "personalDataPurgedAt" IS NULL FOR UPDATE SKIP LOCKED`;
        if (!rows.length) return false;
        const changed = await tx.workOrder.updateMany({
          where: { id, ...where },
          data: {
            customerName: null,
            customerPhone: null,
            // Textos livres podem trazer dados do cliente; são apagados junto com a retenção.
            reportedDefect: null,
            assessment: null,
            conclusion: null,
            personalDataPurgedAt: now,
          },
        });
        if (changed.count !== 1) return false;
        await tx.workOrderAttachment.deleteMany({
          where: { workOrderId: id, organizationId: APP_ORGANIZATION_ID },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: id,
            type: 'DADOS_PESSOAIS_REMOVIDOS',
            actorId: null,
            createdAt: now,
          },
        });
        return true;
      });
      if (removed) purged++;
    } catch {
      // Never log the exception, query parameters, customer details or attachment name.
      console.error('work_order_retention_failed');
    }
  }
  return purged;
}
