import { before, after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../src/lib/config';
import { hashPassword } from '../src/lib/auth-service';
import { teamId } from './fixtures';
import type { TicketPhotoKind, TicketStatus } from '../src/generated/prisma/client';

const now = new Date('2026-12-15T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000);
let uploader: string, otherUploader: string, otherOrganizationId: string;
const ticketIds: string[] = [];

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  otherOrganizationId = (await db.organization.create({ data: { name: `Fotos ${randomUUID()}` } }))
    .id;
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  async function user(org: string) {
    const department = await db.department.create({
      data: { organizationId: org, name: `Fotos ${randomUUID()}` },
    });
    return db.user.create({
      data: {
        organizationId: org,
        departmentId: department.id,
        name: 'Pessoa de teste',
        username: `fotos.${randomUUID().replaceAll('-', '')}`,
        role: 'ADMIN',
        passwordHash,
      },
    });
  }
  uploader = (await user(organizationId)).id;
  otherUploader = (await user(otherOrganizationId)).id;
});

afterEach(async () => {
  await db.$executeRaw`DELETE FROM "TicketPhoto" WHERE "ticketId" = ANY(${ticketIds}::text[])`;
});
after(() => db.$disconnect());

async function ticket(
  status: TicketStatus = 'RESOLVIDO',
  resolvedAt: Date | null = daysAgo(31),
  org = organizationId,
) {
  const result = await db.ticket.create({
    data: {
      organizationId: org,
      teamId: await teamId(org, 'TI'),
      description: 'Problema registrado com foto',
      requesterName: 'Solicitante de teste',
      impact: 'BAIXO',
      status,
      resolvedAt,
      assigneeId: status === 'NOVO' ? null : org === organizationId ? uploader : otherUploader,
      startedAt: status === 'NOVO' ? null : daysAgo(40),
      waitingReason: status === 'AGUARDANDO' ? 'PECA' : null,
    },
  });
  ticketIds.push(result.id);
  return result;
}

async function photoData(
  target: Awaited<ReturnType<typeof ticket>>,
  kind: TicketPhotoKind = 'CHAT',
) {
  const uploadedById = target.organizationId === organizationId ? uploader : otherUploader;
  const comment =
    kind === 'CHAT'
      ? await db.ticketComment.create({
          data: { ticketId: target.id, authorId: uploadedById, content: 'Veja a foto.' },
        })
      : null;
  return {
    organizationId: target.organizationId,
    ticketId: target.id,
    uploadedById,
    commentId: comment?.id ?? null,
    kind,
    mime: 'image/webp',
    size: 1,
    data: Buffer.from([1]),
    createdAt: daysAgo(40),
  };
}

async function purge(at = now, limit?: number) {
  const { purgeChatPhotos } = await import('../src/lib/ticket-photos');
  return purgeChatPhotos(at, limit);
}

test('purga remove foto de chat resolvido há 31 dias e preserva comentário e chamado', async () => {
  const data = await photoData(await ticket());
  const photo = await db.ticketPhoto.create({ data });
  assert.equal(await purge(), 1);
  assert.equal(await db.ticketPhoto.findUnique({ where: { id: photo.id } }), null);
  assert.ok(await db.ticketComment.findUnique({ where: { id: data.commentId! } }));
  assert.ok(await db.ticket.findUnique({ where: { id: data.ticketId } }));
});

test('purga preserva foto de chat resolvido há 29 dias', async () => {
  await db.ticketPhoto.create({ data: await photoData(await ticket('RESOLVIDO', daysAgo(29))) });
  assert.equal(await purge(), 0);
});

test('purga inclui exatamente 30 dias e preserva um milissegundo antes do prazo', async () => {
  await db.ticketPhoto.create({ data: await photoData(await ticket('RESOLVIDO', daysAgo(30))) });
  const recent = await db.ticketPhoto.create({
    data: await photoData(await ticket('RESOLVIDO', new Date(daysAgo(30).getTime() + 1))),
  });
  assert.equal(await purge(), 1);
  assert.ok(await db.ticketPhoto.findUnique({ where: { id: recent.id } }));
});

test('purga nunca remove foto de resolução', async () => {
  const photo = await db.ticketPhoto.create({
    data: await photoData(await ticket('RESOLVIDO', daysAgo(365)), 'RESOLUCAO'),
  });
  assert.equal(await purge(), 0);
  assert.ok(await db.ticketPhoto.findUnique({ where: { id: photo.id } }));
});

test('purga preserva chamados não resolvidos, inclusive reaberto', async () => {
  for (const status of ['NOVO', 'EM_ATENDIMENTO', 'AGUARDANDO'] as const) {
    await db.ticketPhoto.create({ data: await photoData(await ticket(status, null)) });
  }
  const reopened = await ticket();
  await db.ticketPhoto.create({ data: await photoData(reopened) });
  await db.ticket.update({
    where: { id: reopened.id },
    data: { status: 'EM_ATENDIMENTO', resolvedAt: null },
  });
  assert.equal(await purge(), 0);
});

test('nova resolução reinicia o prazo das fotos antigas do chat', async () => {
  const target = await ticket();
  await db.ticketPhoto.create({ data: await photoData(target) });
  await db.ticket.update({ where: { id: target.id }, data: { resolvedAt: daysAgo(1) } });
  assert.equal(await purge(), 0);
});

test('purga não remove fotos de outra organização', async () => {
  await db.ticketPhoto.create({
    data: await photoData(await ticket('RESOLVIDO', daysAgo(31), otherOrganizationId)),
  });
  assert.equal(await purge(), 0);
});

test('purga respeita lote e ordenação estável por data e id', async () => {
  const data = await photoData(await ticket());
  const prefix = randomUUID();
  await db.ticketPhoto.createMany({
    data: ['c', 'a', 'b'].map((suffix) => ({ ...data, id: `${prefix}-${suffix}` })),
  });
  assert.equal(await purge(now, 2), 2);
  assert.deepEqual(
    await db.ticketPhoto.findMany({ where: { ticketId: data.ticketId }, select: { id: true } }),
    [{ id: `${prefix}-c` }],
  );
});

test('purga usa lote padrão de 200 e limita lote máximo a 2000', async () => {
  const data = await photoData(await ticket());
  await db.ticketPhoto.createMany({ data: Array.from({ length: 2201 }, () => ({ ...data })) });
  assert.equal(await purge(), 200);
  assert.equal(await purge(now, 10000), 2000);
  assert.equal(await purge(), 1);
});

test('banco aceita os três MIME permitidos e os limites inclusivos de tamanho', async () => {
  const data = await photoData(await ticket());
  for (const mime of ['image/jpeg', 'image/png', 'image/webp']) {
    for (const size of [1, 2097152]) {
      await db.ticketPhoto.create({ data: { ...data, mime, size } });
    }
  }
});

test('banco rejeita MIME, tamanho e vínculo de comentário inválidos', async () => {
  const data = await photoData(await ticket());
  for (const mime of ['image/gif', 'application/pdf']) {
    await assert.rejects(
      db.ticketPhoto.create({ data: { ...data, mime } }),
      /TicketPhoto_mime_check/,
    );
  }
  for (const size of [0, 2097153]) {
    await assert.rejects(
      db.ticketPhoto.create({ data: { ...data, size } }),
      /TicketPhoto_size_check/,
    );
  }
  await assert.rejects(
    db.ticketPhoto.create({ data: { ...data, commentId: null } }),
    /TicketPhoto_kind_comment_check/,
  );
  await assert.rejects(
    db.ticketPhoto.create({ data: { ...data, kind: 'RESOLUCAO' } }),
    /TicketPhoto_kind_comment_check/,
  );
});

test('trigger rejeita organização, autor e comentário incompatíveis na inclusão e edição', async () => {
  const data = await photoData(await ticket());
  await assert.rejects(
    db.ticketPhoto.create({ data: { ...data, organizationId: otherOrganizationId } }),
    /Organizational reference mismatch/,
  );
  await assert.rejects(
    db.ticketPhoto.create({ data: { ...data, uploadedById: otherUploader } }),
    /Organizational reference mismatch/,
  );
  const otherData = await photoData(await ticket());
  await assert.rejects(
    db.ticketPhoto.create({ data: { ...data, commentId: otherData.commentId } }),
    /Photo comment\/ticket mismatch/,
  );
  const photo = await db.ticketPhoto.create({ data });
  await assert.rejects(
    db.ticketPhoto.update({
      where: { id: photo.id },
      data: { organizationId: otherOrganizationId },
    }),
    /Organization is immutable/,
  );
  const otherTicket = await ticket('NOVO', null, otherOrganizationId);
  await assert.rejects(
    db.ticketPhoto.update({ where: { id: photo.id }, data: { ticketId: otherTicket.id } }),
    /Organizational reference mismatch/,
  );
});

test('FKs preservam chamado, comentário, autor e organização referenciados', async () => {
  const data = await photoData(await ticket());
  await db.ticketPhoto.create({ data });
  for (const deletion of [
    () => db.ticket.delete({ where: { id: data.ticketId } }),
    () => db.ticketComment.delete({ where: { id: data.commentId! } }),
    () => db.user.delete({ where: { id: uploader } }),
    () => db.organization.delete({ where: { id: organizationId } }),
  ]) {
    await assert.rejects(deletion, { code: 'P2003' });
  }
});
