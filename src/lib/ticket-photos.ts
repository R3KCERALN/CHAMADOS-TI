import { z } from 'zod';
import { db } from './db';
import { APP_ORGANIZATION_ID } from './config';
import { actor } from './access';
import { AppError } from './errors';
import { canSee } from './services';
import { recordTicketEvent } from './ticket-events';
import type { Prisma, TicketComment } from '@/generated/prisma/client';
import type { ProcessedPhoto as ProcessedWebpPhoto } from './stock-photo';

export type ProcessedPhoto = Omit<ProcessedWebpPhoto, 'mime'> & {
  mime: 'image/webp' | 'image/jpeg' | 'image/png';
};

async function visibleTicket(
  tx: Prisma.TransactionClient,
  actorId: string,
  ticketId: string,
  lock = false,
) {
  const user = await actor(tx, actorId);
  if (lock)
    await tx.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticketId} AND "organizationId" = ${user.organizationId} FOR UPDATE`;
  const ticket = await tx.ticket.findFirst({
    where: { id: ticketId, organizationId: user.organizationId },
    include: { participants: { select: { userId: true } } },
  });
  // GESTOR can be a requester in canSee, but has no access to operational photos.
  if (!ticket || user.role === 'GESTOR' || !canSee(user, ticket))
    throw new AppError('Chamado não encontrado.', 404);
  return { user, ticket };
}

function validatePhotoCount(photos: ProcessedPhoto[], minimum: number) {
  if (photos.length < minimum || photos.length > 3)
    throw new AppError(
      minimum === 1 ? 'Envie de 1 a 3 fotos.' : 'Envie no máximo 3 fotos por comentário.',
    );
}

export async function addCommentWithPhotos(
  actorId: string,
  ticketId: string,
  text: string,
  photos: ProcessedPhoto[],
): Promise<TicketComment> {
  validatePhotoCount(photos, 0);
  // A constraint comment_length exige texto; comentário só com foto recebe um texto padrão.
  const typed = z
    .string()
    .trim()
    .max(3000, 'O comentário deve ter no máximo 3000 caracteres.')
    .parse(text);
  if (!typed && !photos.length) throw new AppError('Escreva um comentário ou envie uma foto.');
  const content = typed || 'Foto enviada.';
  return db.$transaction(async (tx) => {
    const { user } = await visibleTicket(tx, actorId, ticketId, true);
    const comment = await tx.ticketComment.create({
      data: { ticketId, authorId: user.id, content },
    });
    if (photos.length)
      await tx.ticketPhoto.createMany({
        data: photos.map((photo) => ({
          data: new Uint8Array(photo.data),
          mime: photo.mime,
          size: photo.size,
          organizationId: user.organizationId,
          ticketId,
          commentId: comment.id,
          kind: 'CHAT',
          uploadedById: user.id,
        })),
      });
    await recordTicketEvent(tx, {
      data: { ticketId, actorId: user.id, type: 'COMENTARIO', metadata: { commentId: comment.id } },
    });
    return comment;
  });
}

export async function attachResolutionPhotos(
  actorId: string,
  ticketId: string,
  photos: ProcessedPhoto[],
): Promise<number> {
  validatePhotoCount(photos, 1);
  return db.$transaction(async (tx) => {
    const { user, ticket } = await visibleTicket(tx, actorId, ticketId, true);
    if (user.role !== 'ADMIN' && (user.role !== 'TI' || ticket.assigneeId !== user.id))
      throw new AppError(
        'Somente o responsável principal ou um administrador pode realizar esta ação.',
        403,
      );
    if (ticket.status !== 'RESOLVIDO')
      throw new AppError('Anexe fotos da resolução somente após resolver o chamado.', 409);
    const count = await tx.ticketPhoto.count({
      where: { ticketId, organizationId: user.organizationId, kind: 'RESOLUCAO' },
    });
    if (count + photos.length > 3)
      throw new AppError('O chamado pode ter no máximo 3 fotos de resolução.');
    await tx.ticketPhoto.createMany({
      data: photos.map((photo) => ({
        data: new Uint8Array(photo.data),
        mime: photo.mime,
        size: photo.size,
        organizationId: user.organizationId,
        ticketId,
        kind: 'RESOLUCAO',
        uploadedById: user.id,
      })),
    });
    await recordTicketEvent(tx, {
      data: {
        ticketId,
        actorId: user.id,
        type: 'COMENTARIO',
        metadata: { kind: 'RESOLUCAO', count: photos.length },
      },
    });
    return photos.length;
  });
}

export async function readTicketPhoto(
  actorId: string,
  ticketId: string,
  photoId: string,
): Promise<{ data: Buffer; mime: string }> {
  const { user } = await visibleTicket(db, actorId, ticketId);
  const photo = await db.ticketPhoto.findFirst({
    where: { id: photoId, ticketId, organizationId: user.organizationId },
    select: { data: true, mime: true },
  });
  if (!photo) throw new AppError('Foto não encontrada.', 404);
  return { data: Buffer.from(photo.data), mime: photo.mime };
}

export async function purgeChatPhotos(now = new Date(), limit = 200): Promise<number> {
  return db.$executeRaw`DELETE FROM "TicketPhoto" WHERE id IN (
    SELECT p.id FROM "TicketPhoto" p
    JOIN "Ticket" t ON t.id=p."ticketId" AND t."organizationId"=p."organizationId"
    WHERE p."organizationId"=${APP_ORGANIZATION_ID} AND p.kind='CHAT'
      AND t.status='RESOLVIDO'
      AND t."resolvedAt" <= ${now}::timestamptz - INTERVAL '30 days'
    ORDER BY p."createdAt", p.id
    LIMIT ${Math.max(1, Math.min(2000, Math.trunc(limit) || 200))})`;
}
