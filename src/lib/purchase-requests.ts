import { z } from 'zod';
import {
  Prisma,
  type PurchaseAttachmentKind,
  type PurchaseRequest,
} from '../generated/prisma/client';
import { actor } from './access';
import { db } from './db';
import { AppError } from './errors';
import { canSee } from './services';
import { processAuthorizationPhoto } from './stock-photo';

export const MAX_PURCHASE_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_PURCHASE_IMAGE_BYTES = 4 * 1024 * 1024;

export type PurchaseAttachmentInput = {
  kind: PurchaseAttachmentKind;
  mime: 'application/pdf' | 'image/webp';
  data: Buffer;
  size: number;
  originalName?: string;
};

type Tx = Prisma.TransactionClient;
// Uploads podem trazer o MIME original; o tipo persistido da Task 1 continua canônico.
type PurchaseAttachmentUpload = Omit<PurchaseAttachmentInput, 'mime'> & { mime: string };

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use no máximo ${max} caracteres.`)
    .nullish()
    .transform((value) => value || null);
const quantityMessage = 'Informe uma quantidade maior que zero, com até 3 casas decimais.';
const requestSchema = z.object({
  companyId: z.string().trim().min(1, 'Selecione uma filial.').max(100, 'Filial inválida.'),
  unitId: optionalText(100),
  usageLocation: z
    .string()
    .trim()
    .min(3, 'Informe o local de uso (mínimo de 3 caracteres).')
    .max(120, 'Use no máximo 120 caracteres para o local de uso.'),
  item: z
    .string()
    .trim()
    .min(2, 'Informe o item (mínimo de 2 caracteres).')
    .max(120, 'Use no máximo 120 caracteres para o item.'),
  quantity: z
    .union([z.string(), z.number()])
    .transform((value) => String(value).trim())
    .refine((value) => /^\d{1,9}([.,]\d{1,3})?$/.test(value), quantityMessage)
    .transform((value) => new Prisma.Decimal(value.replace(',', '.')))
    .refine((value) => value.gt(0), quantityMessage),
  measure: optionalText(20),
  reason: z
    .string()
    .trim()
    .min(10, 'Informe o motivo (mínimo de 10 caracteres).')
    .max(500, 'Use no máximo 500 caracteres para o motivo.'),
  ticketId: optionalText(100),
});
const listSchema = z.object({
  status: z.enum(['SOLICITADO', 'APROVADO', 'NEGADO']).optional(),
  companyId: optionalText(100),
  page: z.number().optional(),
});
const decisionSchema = z
  .object({
    decision: z.enum(['APROVADO', 'NEGADO']),
    note: optionalText(500),
  })
  .refine((value) => value.decision !== 'NEGADO' || (value.note?.length ?? 0) >= 3, {
    message: 'Explique a negativa (de 3 a 500 caracteres).',
    path: ['note'],
  });
const attachmentSchema = z.object({
  kind: z.enum(['PDF', 'IMAGEM']),
  mime: z.string(),
  data: z.instanceof(Buffer),
  size: z.number().int().positive('O tamanho do anexo é inválido.'),
  originalName: z.string().optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new AppError(
      'Confira os campos informados. ' +
        (result.error.issues.find(
          (issue) =>
            issue.code === 'custom' || issue.code === 'too_small' || issue.code === 'too_big',
        )?.message ?? 'Valor inválido.'),
    );
  return result.data;
}

async function purchaseActor(tx: Tx, actorId: string, adminOnly = false) {
  const user = await actor(tx, actorId);
  if (user.role !== 'ADMIN' && (adminOnly || user.role !== 'TI'))
    throw new AppError('Pedido não encontrado.', 404);
  return user;
}

function readScope(
  user: Awaited<ReturnType<typeof purchaseActor>>,
): Prisma.PurchaseRequestWhereInput {
  return {
    organizationId: user.organizationId,
    ...(user.role !== 'ADMIN' && { requesterId: user.id }),
  };
}

// Nunca selecionar os bytes nos resultados de lista/detalhe.
const requestInclude = {
  attachment: {
    select: { id: true, kind: true, mime: true, size: true, originalName: true, createdAt: true },
  },
  company: { select: { id: true, displayName: true } },
  unit: { select: { id: true, name: true } },
  requester: { select: { id: true, name: true } },
  requesterTeam: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  ticket: { select: { id: true, number: true } },
} as const satisfies Prisma.PurchaseRequestInclude;

async function prepareAttachment(input: PurchaseAttachmentUpload) {
  const file = parse(attachmentSchema, input);
  if (file.size !== file.data.length) throw new AppError('O tamanho do anexo é inválido.');
  const limit = file.kind === 'PDF' ? MAX_PURCHASE_PDF_BYTES : MAX_PURCHASE_IMAGE_BYTES;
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
      size: file.data.length,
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

export async function createPurchaseRequest(
  actorId: string,
  input: unknown,
  attachment?: PurchaseAttachmentUpload | null,
): Promise<PurchaseRequest> {
  // Processamento de imagem fora da transação; o ator é relido antes de gravar.
  await purchaseActor(db, actorId);
  const data = parse(requestSchema, input);
  const file = attachment == null ? null : await prepareAttachment(attachment);
  return db.$transaction(async (tx) => {
    const user = await purchaseActor(tx, actorId);
    const company = await tx.company.findFirst({
      where: { id: data.companyId, organizationId: user.organizationId, active: true },
      select: { id: true },
    });
    if (!company) throw new AppError('Filial não encontrada ou inativa.');
    if (data.unitId) {
      const unit = await tx.unit.findFirst({
        where: { id: data.unitId, companyId: company.id, active: true },
        select: { id: true },
      });
      if (!unit) throw new AppError('Unidade não encontrada ou inativa nesta filial.');
    }
    if (data.ticketId) {
      await tx.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${data.ticketId} AND "organizationId" = ${user.organizationId} FOR UPDATE`;
      const ticket = await tx.ticket.findFirst({
        where: { id: data.ticketId, organizationId: user.organizationId },
        include: { participants: { select: { userId: true } } },
      });
      if (!ticket || !canSee(user, ticket)) throw new AppError('Chamado não encontrado.', 404);
    }
    return tx.purchaseRequest.create({
      data: {
        ...data,
        organizationId: user.organizationId,
        requesterId: user.id,
        requesterTeamId: user.role === 'TI' ? user.teamId : null,
        ...(file && { attachment: { create: { ...file, organizationId: user.organizationId } } }),
      },
    });
  });
}

export async function listPurchaseRequests(actorId: string, input: unknown = {}) {
  const user = await purchaseActor(db, actorId);
  // Mantém a mesma normalização de página dos demais serviços.
  const raw = input && typeof input === 'object' && 'page' in input ? input.page : undefined;
  const page = typeof raw === 'number' ? Math.max(1, Math.min(100000, Math.trunc(raw) || 1)) : 1;
  const filters = parse(listSchema, { ...(input && typeof input === 'object' ? input : {}), page });
  const where: Prisma.PurchaseRequestWhereInput = {
    ...readScope(user),
    ...(filters.status && { status: filters.status }),
    ...(filters.companyId && { companyId: filters.companyId }),
  };
  const [items, total] = await db.$transaction(
    [
      db.purchaseRequest.findMany({
        where,
        include: requestInclude,
        take: 20,
        skip: (page - 1) * 20,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.purchaseRequest.count({ where }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return { items, total };
}

export async function getPurchaseRequest(actorId: string, id: string) {
  const user = await purchaseActor(db, actorId);
  const request = await db.purchaseRequest.findFirst({
    where: { id, ...readScope(user) },
    include: requestInclude,
  });
  if (!request) throw new AppError('Pedido não encontrado.', 404);
  return request;
}

export async function decidePurchaseRequest(actorId: string, id: string, input: unknown) {
  return db.$transaction(async (tx) => {
    const user = await purchaseActor(tx, actorId, true);
    const data = parse(decisionSchema, input);
    await tx.$queryRaw`SELECT id FROM "PurchaseRequest" WHERE id = ${id} AND "organizationId" = ${user.organizationId} FOR UPDATE`;
    const request = await tx.purchaseRequest.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!request) throw new AppError('Pedido não encontrado.', 404);
    if (request.status !== 'SOLICITADO') throw new AppError('Este pedido já foi decidido.', 409);
    const changed = await tx.purchaseRequest.updateMany({
      where: { id, organizationId: user.organizationId, status: 'SOLICITADO' },
      data: {
        status: data.decision,
        decisionNote: data.note,
        decidedById: user.id,
        decidedAt: new Date(),
      },
    });
    if (changed.count !== 1) throw new AppError('Este pedido já foi decidido.', 409);
    return tx.purchaseRequest.findUniqueOrThrow({ where: { id } });
  });
}

export async function readPurchaseAttachment(actorId: string, requestId: string) {
  const user = await purchaseActor(db, actorId);
  const attachment = await db.purchaseRequestAttachment.findFirst({
    where: { requestId, organizationId: user.organizationId, request: readScope(user) },
    select: { data: true, mime: true, kind: true, originalName: true },
  });
  if (!attachment) throw new AppError('Anexo não encontrado.', 404);
  return attachment;
}
