import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../src/lib/db';
import { hashPassword } from '../src/lib/auth-service';
import { AppError } from '../src/lib/errors';
import { addComment } from '../src/lib/services';
import {
  addCommentWithPhotos,
  attachResolutionPhotos,
  readTicketPhoto,
} from '../src/lib/ticket-photos';
import { syntheticCnpj, teamId } from './fixtures';
import type { Role, TicketStatus } from '../src/generated/prisma/client';
import type { ProcessedPhoto } from '../src/lib/stock-photo';

let org: string, otherOrg: string, department: string, company: string, ti: string;
let requester: string, otherRequester: string, tech: string, colleague: string;
let support: string, otherTeamTech: string, admin: string, manager: string, foreign: string;

const photo = (): ProcessedPhoto => {
  const data = Buffer.from('foto já processada');
  return { data, mime: 'image/webp', size: data.length };
};
const errorStatus = (status: number) => (error: unknown) =>
  error instanceof AppError && error.status === status;

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  org = (await db.organization.create({ data: { name: `Fotos ${randomUUID()}` } })).id;
  otherOrg = (await db.organization.create({ data: { name: `Outra ${randomUUID()}` } })).id;
  department = (await db.department.create({ data: { organizationId: org, name: 'Manutenção' } }))
    .id;
  company = (
    await db.company.create({
      data: { organizationId: org, displayName: 'Filial de teste', cnpj: syntheticCnpj() },
    })
  ).id;
  ti = await teamId(org, 'TI');
  const eletrica = await teamId(org, 'ELETRICA');
  const otherDepartment = (
    await db.department.create({ data: { organizationId: otherOrg, name: 'Outro setor' } })
  ).id;
  const passwordHash = await hashPassword('123456');
  async function person(role: Role, team: string | null = null, organizationId = org) {
    return (
      await db.user.create({
        data: {
          organizationId,
          departmentId: organizationId === org ? department : otherDepartment,
          primaryCompanyId: organizationId === org ? company : null,
          name: 'Pessoa de teste',
          username: `foto.${randomUUID().replaceAll('-', '')}`,
          role,
          teamId: team,
          passwordHash,
          mustChangePassword: false,
        },
      })
    ).id;
  }
  requester = await person('FUNCIONARIO');
  otherRequester = await person('FUNCIONARIO');
  tech = await person('TI', ti);
  colleague = await person('TI', ti);
  support = await person('TI', eletrica);
  otherTeamTech = await person('TI', eletrica);
  admin = await person('ADMIN');
  manager = await person('GESTOR');
  foreign = await person('ADMIN', null, otherOrg);
});
after(() => db.$disconnect());

async function ticket(status: TicketStatus = 'EM_ATENDIMENTO') {
  return db.ticket.create({
    data: {
      organizationId: org,
      teamId: ti,
      companyId: company,
      requesterId: requester,
      requesterName: 'Solicitante de teste',
      openedByUserId: requester,
      assigneeId: status === 'NOVO' ? null : tech,
      startedAt: status === 'NOVO' ? null : new Date(),
      status,
      resolvedAt: status === 'RESOLVIDO' ? new Date() : null,
      waitingReason: status === 'AGUARDANDO' ? 'PECA' : null,
      description: 'Impressora com problema',
      impact: 'BAIXO',
      participants: { create: { userId: support } },
    },
  });
}

const counts = async (ticketId: string) => ({
  comments: await db.ticketComment.count({ where: { ticketId } }),
  photos: await db.ticketPhoto.count({ where: { ticketId } }),
  events: await db.ticketEvent.count({ where: { ticketId } }),
});

test('comentário grava texto aparado, três fotos CHAT e evento vinculado', async () => {
  const target = await ticket();
  const comment = await addCommentWithPhotos(requester, target.id, '  Veja o defeito.  ', [
    photo(),
    photo(),
    photo(),
  ]);
  assert.equal(comment.content, 'Veja o defeito.');
  assert.equal(comment.authorId, requester);
  assert.equal(comment.ticketId, target.id);
  const photos = await db.ticketPhoto.findMany({ where: { commentId: comment.id } });
  assert.equal(photos.length, 3);
  for (const stored of photos) {
    assert.equal(stored.organizationId, org);
    assert.equal(stored.ticketId, target.id);
    assert.equal(stored.uploadedById, requester);
    assert.equal(stored.kind, 'CHAT');
    assert.equal(stored.mime, 'image/webp');
    assert.equal(stored.size, photo().size);
    assert.deepEqual(Buffer.from(stored.data), photo().data);
  }
  const events = await db.ticketEvent.findMany({ where: { ticketId: target.id } });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'COMENTARIO');
  assert.equal(events[0].actorId, requester);
  assert.deepEqual(events[0].metadata, { commentId: comment.id });
});

test('comentário só com foto recebe texto padrão, porque a constraint exige texto', async () => {
  const target = await ticket();
  const comment = await addCommentWithPhotos(requester, target.id, ' \n ', [photo()]);
  assert.equal(comment.content, 'Foto enviada.');
  assert.deepEqual(await counts(target.id), { comments: 1, photos: 1, events: 1 });
});

test('comentário só de texto funciona no serviço novo e no addComment existente', async () => {
  const target = await ticket();
  const content = 'a'.repeat(3000);
  assert.equal((await addCommentWithPhotos(requester, target.id, content, [])).content, content);
  assert.equal((await addComment(requester, target.id, '  Sem foto.  ')).content, 'Sem foto.');
  assert.deepEqual(await counts(target.id), { comments: 2, photos: 0, events: 2 });
});

test('comentário vazio, texto acima de 3000 e quarto arquivo não deixam registros', async () => {
  const target = await ticket();
  await assert.rejects(addCommentWithPhotos(requester, target.id, '  ', []));
  await assert.rejects(addCommentWithPhotos(requester, target.id, 'a'.repeat(3001), [photo()]));
  await assert.rejects(
    addCommentWithPhotos(requester, target.id, 'Veja.', [photo(), photo(), photo(), photo()]),
  );
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 0, events: 0 });
});

test('solicitante, equipe, apoio e ADMIN podem comentar e ler fotos', async () => {
  const target = await ticket();
  for (const actorId of [requester, tech, colleague, support, admin]) {
    const comment = await addCommentWithPhotos(actorId, target.id, 'Foto.', [photo()]);
    const stored = await db.ticketPhoto.findFirstOrThrow({ where: { commentId: comment.id } });
    for (const viewer of [requester, tech, colleague, support, admin]) {
      const result = await readTicketPhoto(viewer, target.id, stored.id);
      assert.ok(Buffer.isBuffer(result.data));
      assert.deepEqual(result, { data: photo().data, mime: 'image/webp' });
    }
  }
});

test('outra equipe, outro solicitante, GESTOR e outra organização recebem 404', async () => {
  const target = await ticket();
  const comment = await addCommentWithPhotos(requester, target.id, 'Foto.', [photo()]);
  const stored = await db.ticketPhoto.findFirstOrThrow({ where: { commentId: comment.id } });
  for (const actorId of [otherTeamTech, otherRequester, manager, foreign]) {
    await assert.rejects(readTicketPhoto(actorId, target.id, stored.id), errorStatus(404));
    await assert.rejects(
      addCommentWithPhotos(actorId, target.id, 'Intrusão.', [photo()]),
      errorStatus(404),
    );
    await assert.rejects(attachResolutionPhotos(actorId, target.id, [photo()]), errorStatus(404));
  }
  assert.deepEqual(await counts(target.id), { comments: 1, photos: 1, events: 1 });
});

test('apoio removido perde imediatamente a leitura e o envio', async () => {
  const target = await ticket();
  const comment = await addCommentWithPhotos(support, target.id, 'Foto.', [photo()]);
  const stored = await db.ticketPhoto.findFirstOrThrow({ where: { commentId: comment.id } });
  await db.ticketParticipant.delete({
    where: { ticketId_userId: { ticketId: target.id, userId: support } },
  });
  await assert.rejects(readTicketPhoto(support, target.id, stored.id), errorStatus(404));
  await assert.rejects(
    addCommentWithPhotos(support, target.id, 'Outra.', [photo()]),
    errorStatus(404),
  );
});

test('GESTOR recebe 404 mesmo sendo o solicitante do chamado', async () => {
  const target = await ticket('RESOLVIDO');
  const comment = await addCommentWithPhotos(requester, target.id, 'Foto.', [photo()]);
  const stored = await db.ticketPhoto.findFirstOrThrow({ where: { commentId: comment.id } });
  await db.ticket.update({ where: { id: target.id }, data: { requesterId: manager } });
  await assert.rejects(readTicketPhoto(manager, target.id, stored.id), errorStatus(404));
  await assert.rejects(
    addCommentWithPhotos(manager, target.id, 'Foto.', [photo()]),
    errorStatus(404),
  );
  await assert.rejects(attachResolutionPhotos(manager, target.id, [photo()]), errorStatus(404));
});

test('foto de outro chamado, foto inexistente e chamado inexistente recebem 404', async () => {
  const target = await ticket();
  const other = await ticket();
  const comment = await addCommentWithPhotos(requester, target.id, 'Foto.', [photo()]);
  const stored = await db.ticketPhoto.findFirstOrThrow({ where: { commentId: comment.id } });
  await assert.rejects(readTicketPhoto(admin, other.id, stored.id), errorStatus(404));
  await assert.rejects(readTicketPhoto(admin, target.id, randomUUID()), errorStatus(404));
  await assert.rejects(readTicketPhoto(admin, randomUUID(), stored.id), errorStatus(404));
  await assert.rejects(
    addCommentWithPhotos(admin, randomUUID(), 'Foto.', [photo()]),
    errorStatus(404),
  );
  await assert.rejects(attachResolutionPhotos(admin, randomUUID(), [photo()]), errorStatus(404));
});

test('ator desativado, com troca de senha pendente ou organização inativa recebe 401', async () => {
  const target = await ticket();
  const comment = await addCommentWithPhotos(requester, target.id, 'Foto.', [photo()]);
  const stored = await db.ticketPhoto.findFirstOrThrow({ where: { commentId: comment.id } });
  for (const data of [{ active: false }, { mustChangePassword: true }]) {
    await db.user.update({ where: { id: colleague }, data });
    try {
      await assert.rejects(readTicketPhoto(colleague, target.id, stored.id), errorStatus(401));
      await assert.rejects(
        addCommentWithPhotos(colleague, target.id, 'Foto.', [photo()]),
        errorStatus(401),
      );
      await assert.rejects(
        attachResolutionPhotos(colleague, target.id, [photo()]),
        errorStatus(401),
      );
    } finally {
      await db.user.update({
        where: { id: colleague },
        data: { active: true, mustChangePassword: false },
      });
    }
  }
  await db.organization.update({ where: { id: org }, data: { active: false } });
  try {
    await assert.rejects(readTicketPhoto(admin, target.id, stored.id), errorStatus(401));
    await assert.rejects(
      addCommentWithPhotos(admin, target.id, 'Foto.', [photo()]),
      errorStatus(401),
    );
    await assert.rejects(attachResolutionPhotos(admin, target.id, [photo()]), errorStatus(401));
  } finally {
    await db.organization.update({ where: { id: org }, data: { active: true } });
  }
});

test('responsável e ADMIN anexam até três fotos de resolução com evento e sem comentário', async () => {
  const target = await ticket('RESOLVIDO');
  assert.equal(await attachResolutionPhotos(tech, target.id, [photo(), photo()]), 2);
  assert.equal(await attachResolutionPhotos(admin, target.id, [photo()]), 1);
  const photos = await db.ticketPhoto.findMany({ where: { ticketId: target.id } });
  assert.equal(photos.length, 3);
  assert.deepEqual(photos.map((p) => p.uploadedById).sort(), [tech, tech, admin].sort());
  for (const stored of photos) {
    assert.equal(stored.kind, 'RESOLUCAO');
    assert.equal(stored.commentId, null);
    assert.equal(stored.organizationId, org);
    assert.deepEqual(await readTicketPhoto(requester, target.id, stored.id), {
      data: photo().data,
      mime: 'image/webp',
    });
  }
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 3, events: 2 });
  const events = await db.ticketEvent.findMany({
    where: { ticketId: target.id },
    orderBy: { sequence: 'asc' },
  });
  assert.deepEqual(
    events.map((e) => ({ type: e.type, metadata: e.metadata })),
    [
      { type: 'COMENTARIO', metadata: { kind: 'RESOLUCAO', count: 2 } },
      { type: 'COMENTARIO', metadata: { kind: 'RESOLUCAO', count: 1 } },
    ],
  );
});

test('equipe sem responsabilidade, apoio e solicitante não anexam resolução', async () => {
  const target = await ticket('RESOLVIDO');
  for (const actorId of [colleague, support, requester])
    await assert.rejects(attachResolutionPhotos(actorId, target.id, [photo()]), errorStatus(403));
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 0, events: 0 });
});

test('resolução exige chamado RESOLVIDO inclusive para ADMIN', async () => {
  for (const status of ['NOVO', 'EM_ATENDIMENTO', 'AGUARDANDO'] as const) {
    const target = await ticket(status);
    // NOVO ainda não tem responsável; nesse estado somente ADMIN passa pelo gate de gestão.
    for (const actorId of status === 'NOVO' ? [admin] : [tech, admin])
      await assert.rejects(attachResolutionPhotos(actorId, target.id, [photo()]), errorStatus(409));
    assert.deepEqual(await counts(target.id), { comments: 0, photos: 0, events: 0 });
  }
});

test('resolução recusa lote vazio, quatro arquivos e total acima de três sem escrita parcial', async () => {
  const target = await ticket('RESOLVIDO');
  await assert.rejects(attachResolutionPhotos(tech, target.id, []));
  await assert.rejects(
    attachResolutionPhotos(tech, target.id, [photo(), photo(), photo(), photo()]),
  );
  await attachResolutionPhotos(tech, target.id, [photo(), photo()]);
  await assert.rejects(attachResolutionPhotos(tech, target.id, [photo(), photo()]));
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 2, events: 1 });
  await attachResolutionPhotos(tech, target.id, [photo()]);
  await assert.rejects(attachResolutionPhotos(tech, target.id, [photo()]));
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 3, events: 2 });
});

test('fotos de chat não consomem o limite de resolução', async () => {
  const target = await ticket('RESOLVIDO');
  await addCommentWithPhotos(requester, target.id, '', [photo(), photo(), photo()]);
  assert.equal(await attachResolutionPhotos(tech, target.id, [photo(), photo(), photo()]), 3);
  assert.deepEqual(await counts(target.id), { comments: 1, photos: 6, events: 2 });
});

test('envios simultâneos de resolução não ultrapassam três fotos', async () => {
  const target = await ticket('RESOLVIDO');
  await attachResolutionPhotos(tech, target.id, [photo(), photo()]);
  const results = await Promise.allSettled([
    attachResolutionPhotos(tech, target.id, [photo()]),
    attachResolutionPhotos(admin, target.id, [photo()]),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.ok(rejected?.status === 'rejected' && rejected.reason instanceof AppError);
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 3, events: 2 });
});

test('falha ao persistir foto desfaz comentário e lote sem gerar evento', async () => {
  const target = await ticket();
  await assert.rejects(
    addCommentWithPhotos(requester, target.id, 'Foto.', [photo(), { ...photo(), size: 0 }]),
    /TicketPhoto_size_check/,
  );
  assert.deepEqual(await counts(target.id), { comments: 0, photos: 0, events: 0 });
  const resolved = await ticket('RESOLVIDO');
  await assert.rejects(
    attachResolutionPhotos(tech, resolved.id, [photo(), { ...photo(), size: 0 }]),
    /TicketPhoto_size_check/,
  );
  assert.deepEqual(await counts(resolved.id), { comments: 0, photos: 0, events: 0 });
});

test('comentário com foto gera outbox para o responsável sem incluir bytes no evento', async () => {
  const target = await ticket();
  const subscription = await db.pushSubscription.create({
    data: {
      organizationId: org,
      userId: tech,
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      endpointHash: randomUUID(),
      p256dh: 'chave-de-teste',
      auth: 'auth-de-teste',
      sessionHash: randomUUID(),
    },
  });
  try {
    const comment = await addCommentWithPhotos(requester, target.id, '', [photo()]);
    const event = await db.ticketEvent.findFirstOrThrow({ where: { ticketId: target.id } });
    assert.deepEqual(event.metadata, { commentId: comment.id });
    const deliveries = await db.pushDelivery.findMany({ where: { eventId: event.id } });
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].subscriptionId, subscription.id);
  } finally {
    await db.pushSubscription.delete({ where: { id: subscription.id } });
  }
});
