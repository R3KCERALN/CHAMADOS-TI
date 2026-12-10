import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createECDH } from 'node:crypto';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword, login, logout, changePassword } from '../src/lib/auth-service';
import { saveSubscription, removeSubscription } from '../src/lib/push-subscriptions';
import { queueEventNotifications, recordTicketEvent } from '../src/lib/ticket-events';
import { dispatchPushBatch } from '../src/lib/push-worker';
import { operationalRevision } from '../src/lib/live-updates';
import { validPushEndpoint } from '../src/lib/push-config';
import { ticketReturnTo } from '../src/lib/return-to';
import * as service from '../src/lib/services';
import { syntheticCnpj, teamId } from './fixtures';
import type { Role } from '../src/generated/prisma/client';
const org = APP_ORGANIZATION_ID;
let employee: string, tech: string, support: string, other: string, admin: string, foreign: string;
let company: string, department: string, hash: string, tiTeam: string, eletricaTeam: string;
let eletricista: string, eletricista2: string;
const sessions = new Map<string, string>();
const password = process.env.TEST_PASSWORD!;
function subscription() {
  const key = createECDH('prime256v1');
  key.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(16).toString('hex')}`,
    expirationTime: null,
    keys: {
      p256dh: key.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
}
async function person(
  role: Role,
  organizationId = org,
  departmentId = department,
  team: 'TI' | 'ELETRICA' = 'TI',
) {
  const user = await db.user.create({
    data: {
      organizationId,
      departmentId,
      role,
      name: `Push ${role}`,
      username: `push.${randomBytes(6).toString('hex')}`,
      passwordHash: hash,
      mustChangePassword: false,
      ...(role === 'TI' && { teamId: await teamId(organizationId, team) }),
      primaryCompanyId: organizationId === org ? company : null,
    },
  });
  return user.id;
}
async function subscribe(id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  const session = await login(user.username, password);
  sessions.set(id, session.token);
  const input = subscription();
  const row = await saveSubscription(id, session.token, input);
  return { ...row, input };
}
const open = () =>
  service.createTicket(employee, {
    description: 'Problema confidencial não deve aparecer no push',
    impact: 'PARCIAL',
    teamId: tiTeam,
  });
async function makeDue() {
  await db.pushDelivery.updateMany({
    where: { status: 'PENDING' },
    data: { availableAt: new Date(0) },
  });
}
async function recipients(ticketId: string, type: string) {
  return (
    await db.pushDelivery.findMany({
      where: { event: { ticketId, type: type as 'CRIADO' } },
      include: { subscription: true },
    })
  )
    .map((d) => d.subscription.userId)
    .sort();
}
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  tiTeam = await teamId(org, 'TI');
  eletricaTeam = await teamId(org, 'ELETRICA');
  company = (
    await db.company.create({
      data: { organizationId: org, displayName: 'Filial Push', cnpj: syntheticCnpj() },
    })
  ).id;
  department = (
    await db.department.create({
      data: { organizationId: org, name: 'Push ' + randomBytes(4).toString('hex') },
    })
  ).id;
  hash = await hashPassword(password);
  [employee, tech, support, other, admin] = await Promise.all(
    (['FUNCIONARIO', 'TI', 'TI', 'FUNCIONARIO', 'ADMIN'] as Role[]).map((r) => person(r)),
  );
  [eletricista, eletricista2] = await Promise.all([
    person('TI', org, department, 'ELETRICA'),
    person('TI', org, department, 'ELETRICA'),
  ]);
  for (const id of [employee, tech, support, other, admin, eletricista, eletricista2])
    await subscribe(id);
  const foreignOrg = await db.organization.create({ data: { name: 'Outro cliente push' } });
  const dept = await db.department.create({
    data: { name: 'Outro', organizationId: foreignOrg.id },
  });
  foreign = await person('TI', foreignOrg.id, dept.id);
});
after(() => db.$disconnect());
test('subscription exige sessão do próprio usuário, rejeita mass assignment e suporta vários dispositivos', async () => {
  await assert.rejects(
    saveSubscription(employee, sessions.get(tech)!, subscription()),
    /Sessão inválida/,
  );
  await assert.rejects(
    saveSubscription(employee, sessions.get(employee)!, { ...subscription(), userId: tech }),
  );
  await assert.rejects(
    saveSubscription(employee, sessions.get(employee)!, {
      ...subscription(),
      organizationId: 'outro',
    }),
  );
  const input = subscription();
  const first = await saveSubscription(employee, sessions.get(employee)!, input);
  const again = await saveSubscription(employee, sessions.get(employee)!, input);
  assert.equal(first.id, again.id);
  const ticket = await open();
  await service.claimTicket(tech, ticket.id);
  await service.addComment(tech, ticket.id, 'Aviso para os dois dispositivos');
  assert.deepEqual(await recipients(ticket.id, 'COMENTARIO'), [employee, employee]);
  const row = await db.pushSubscription.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(row.userId, employee);
  assert.equal(row.organizationId, org);
  await assert.rejects(saveSubscription(tech, sessions.get(tech)!, input), /outra conta/);
  await removeSubscription(tech, { endpoint: input.endpoint });
  assert.ok(await db.pushSubscription.findUnique({ where: { id: first.id } }));
  await removeSubscription(employee, { endpoint: input.endpoint });
});
test('subscription não aceita endpoints arbitrários, HTTP, credenciais ou chaves inválidas', async () => {
  for (const endpoint of [
    'http://fcm.googleapis.com/x',
    'https://127.0.0.1/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://user@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:444/x',
  ])
    assert.equal(validPushEndpoint(endpoint), false);
  await assert.rejects(
    saveSubscription(employee, sessions.get(employee)!, {
      ...subscription(),
      keys: { p256dh: 'a', auth: 'a' },
    }),
  );
});
test('novo chamado normal notifica só os técnicos da equipe; autor, ADMIN e outra Organization não recebem', async () => {
  const ticket = await open();
  assert.equal(ticket.teamId, tiTeam);
  assert.deepEqual(await recipients(ticket.id, 'CRIADO'), [support, tech].sort());
  const own = await service.createTicket(tech, {
    description: 'Solicitação do próprio TI',
    impact: 'BAIXO',
    teamId: tiTeam,
    companyId: company,
  });
  assert.deepEqual(await recipients(own.id, 'CRIADO'), [support]);
});
test('chamado elétrico notifica só a Elétrica; mover avisa a nova equipe', async () => {
  const electric = await service.createTicket(employee, {
    description: 'Tomada em curto',
    impact: 'PARCIAL',
    teamId: eletricaTeam,
  });
  assert.deepEqual(await recipients(electric.id, 'CRIADO'), [eletricista, eletricista2].sort());
  const moved = await open();
  assert.deepEqual(await recipients(moved.id, 'CRIADO'), [support, tech].sort());
  await service.claimTicket(tech, moved.id);
  await service.moveTicketTeam(tech, moved.id, eletricaTeam);
  assert.deepEqual(
    await recipients(moved.id, 'EQUIPE_ALTERADA'),
    [eletricista, eletricista2].sort(),
  );
  await service.claimTicket(eletricista, moved.id);
  await service.moveTicketTeam(eletricista, moved.id, tiTeam);
  assert.deepEqual(
    await recipients(moved.id, 'EQUIPE_ALTERADA'),
    [eletricista, eletricista2, support, tech].sort(),
  );
});
test('atendimento rápido registrado ou textual não alerta toda a equipe nem cria conta', async () => {
  for (const textual of [false, true]) {
    const count = await db.user.count();
    const ticket = await service.createTicket(
      tech,
      {
        description: 'Atendimento rápido',
        impact: 'BAIXO',
        companyId: company,
        quick: true,
        requesterName: textual ? 'Operador caixa' : undefined,
      },
      textual ? undefined : employee,
    );
    assert.deepEqual(await recipients(ticket.id, 'CRIADO'), []);
    if (textual) {
      await service.addComment(tech, ticket.id, 'Atendimento concluído');
      await service.changeStatus(tech, ticket.id, {
        status: 'RESOLVIDO',
        note: 'Serviço concluído no teste.',
        complexity: 'BAIXA',
      });
      assert.deepEqual(await recipients(ticket.id, 'COMENTARIO'), []);
      assert.deepEqual(await recipients(ticket.id, 'RESOLVIDO'), []);
      assert.equal(await db.user.count(), count);
    }
  }
});
test('transferência, apoio, comentários e resolução usam destinatários corretos', async () => {
  const ticket = await open();
  await service.claimTicket(tech, ticket.id);
  await service.setSupport(tech, ticket.id, support, true);
  assert.deepEqual(await recipients(ticket.id, 'APOIO_ADICIONADO'), [support]);
  await service.addComment(employee, ticket.id, 'Ainda preciso de ajuda');
  assert.deepEqual(await recipients(ticket.id, 'COMENTARIO'), [support, tech].sort());
  await service.setSupport(tech, ticket.id, support, false);
  await service.assignTicket(tech, ticket.id, support);
  assert.deepEqual(await recipients(ticket.id, 'RESPONSAVEL_ALTERADO'), [support]);
  await service.addComment(support, ticket.id, 'Vamos verificar');
  const comments = await recipients(ticket.id, 'COMENTARIO');
  assert.ok(comments.includes(employee));
  await service.changeStatus(support, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.deepEqual(await recipients(ticket.id, 'RESOLVIDO'), [employee]);
});
for (const scenario of ['pending', 'tech', 'admin', 'confirmed'] as const) {
  test(`push de resolução usa a confirmação no despacho: ${scenario}`, async () => {
    await makeDue();
    while (await dispatchPushBatch(async () => {})) {
      /* drain earlier fixtures */
    }
    const requester = scenario === 'tech' ? tech : scenario === 'admin' ? admin : employee;
    const ticket = await service.createTicket(requester, {
      description: 'Descrição confidencial da resolução',
      impact: 'BAIXO',
      companyId: company,
      teamId: tiTeam,
    });
    await service.claimTicket(support, ticket.id);
    await service.changeStatus(support, ticket.id, {
      status: 'RESOLVIDO',
      complexity: 'BAIXA',
      note: 'Relatório confidencial da resolução.',
    });
    if (scenario === 'confirmed') await service.confirmResolution(employee, ticket.id);
    const event = await db.ticketEvent.findFirstOrThrow({
      where: { ticketId: ticket.id, type: 'RESOLVIDO' },
    });
    const sent: string[] = [];
    await makeDue();
    while (
      await dispatchPushBatch(async (_, payload) => {
        if (JSON.parse(payload).tag === event.id) sent.push(payload);
      })
    ) {
      /* drain */
    }
    assert.equal(sent.length, 1);
    const payload = JSON.parse(sent[0]);
    assert.equal(
      payload.title.split(' · ')[1],
      scenario === 'pending' ? 'Chamado resolvido, confirme' : 'Chamado resolvido',
    );
    assert.deepEqual(Object.keys(payload).sort(), ['body', 'tag', 'title', 'url']);
    assert.equal(payload.body, 'Filial Push');
    assert.equal(payload.url, `/notificacoes/${ticket.id}`);
    assert.ok(!sent[0].includes(ticket.description));
    assert.ok(!sent[0].includes('Relatório confidencial'));
    assert.ok(!sent[0].includes('Push FUNCIONARIO'));
    assert.ok(!sent[0].includes('Push TI'));
    assert.ok(!sent[0].includes('Push ADMIN'));
  });
}
test('enfileiramento é idempotente por evento e dispositivo', async () => {
  const ticket = await open();
  const event = await db.ticketEvent.findFirstOrThrow({
    where: { ticketId: ticket.id, type: 'CRIADO' },
  });
  await db.$transaction((tx) => queueEventNotifications(tx, event));
  await db.$transaction((tx) => queueEventNotifications(tx, event));
  assert.equal(await db.pushDelivery.count({ where: { eventId: event.id } }), 2);
});
test('rollback não produz revisão nem push e dispatch não vê evento ainda sem commit', async () => {
  await makeDue();
  await dispatchPushBatch(async () => {});
  while (await dispatchPushBatch(async () => {})) {
    /* drain fixtures */
  }
  const ticket = await open();
  await makeDue();
  while (await dispatchPushBatch(async () => {})) {
    /* drain creation */
  }
  const revision = await operationalRevision(tech);
  const count = await db.pushDelivery.count();
  await assert.rejects(
    db.$transaction(async (tx) => {
      await recordTicketEvent(tx, {
        data: { ticketId: ticket.id, actorId: tech, type: 'COMENTARIO' },
      });
      let sends = 0;
      await dispatchPushBatch(async () => {
        sends++;
      });
      assert.equal(sends, 0);
      throw new Error('rollback proposital');
    }),
    /rollback proposital/,
  );
  assert.equal(await operationalRevision(tech), revision);
  assert.equal(await db.pushDelivery.count(), count);
});
test('revisão operacional muda em todos os eventos, somente no escopo permitido', async () => {
  const unrelated = await operationalRevision(other),
    outside = await operationalRevision(foreign);
  let previous = await operationalRevision(tech);
  const changed = async () => {
    const current = await operationalRevision(tech);
    assert.notEqual(current, previous);
    previous = current;
  };
  const own = await operationalRevision(employee);
  const ticket = await open();
  await changed();
  await service.claimTicket(tech, ticket.id);
  await changed();
  await service.setSupport(tech, ticket.id, support, true);
  await changed();
  await service.setSupport(tech, ticket.id, support, false);
  await changed();
  await service.assignTicket(tech, ticket.id, support);
  await changed();
  await service.addComment(employee, ticket.id, 'Comentário');
  await changed();
  await service.changeStatus(support, ticket.id, {
    status: 'AGUARDANDO',
    waitingReason: 'USUARIO',
  });
  await changed();
  await service.changeStatus(support, ticket.id, { status: 'EM_ATENDIMENTO' });
  await changed();
  await service.changeStatus(support, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await changed();
  assert.notEqual(await operationalRevision(employee), own);
  assert.equal(await operationalRevision(other), unrelated);
  assert.equal(await operationalRevision(foreign), outside);
});
test('banco rejeita subscription e entrega de Organization incompatível', async () => {
  const foreignUser = await db.user.findUniqueOrThrow({ where: { id: foreign } });
  const input = subscription();
  await assert.rejects(
    db.pushSubscription.create({
      data: {
        userId: foreign,
        organizationId: org,
        endpoint: input.endpoint,
        endpointHash: randomBytes(32).toString('hex'),
        ...input.keys,
        sessionHash: 'irrelevante',
      },
    }),
  );
  const sub = await db.pushSubscription.create({
    data: {
      userId: foreign,
      organizationId: foreignUser.organizationId,
      endpoint: input.endpoint,
      endpointHash: randomBytes(32).toString('hex'),
      ...input.keys,
      sessionHash: 'irrelevante',
    },
  });
  const ticket = await open();
  const event = await db.ticketEvent.findFirstOrThrow({ where: { ticketId: ticket.id } });
  await assert.rejects(
    db.pushDelivery.create({ data: { eventId: event.id, subscriptionId: sub.id } }),
  );
  assert.ok(!(await recipients(ticket.id, 'CRIADO')).includes(foreign));
});
test('dispatcher concorrente envia uma vez, payload mínimo, e 410 desativa subscription', async () => {
  await makeDue();
  while (await dispatchPushBatch(async () => {})) {
    /* drain earlier fixtures */
  }
  const ticket = await open();
  await makeDue();
  const sent: string[] = [];
  const sender = async (_: unknown, payload: string) => {
    sent.push(payload);
  };
  await Promise.all([dispatchPushBatch(sender), dispatchPushBatch(sender)]);
  assert.equal(sent.length, 2);
  for (const payload of sent) {
    assert.ok(!payload.includes(ticket.description));
    assert.ok(!payload.includes('requester'));
    assert.equal(JSON.parse(payload).body, 'Filial Push');
    assert.equal(JSON.parse(payload).url, `/notificacoes/${ticket.id}`);
  }
  assert.equal(await dispatchPushBatch(sender), 0);
  await open();
  await makeDue();
  await dispatchPushBatch(async () => {
    throw { statusCode: 410 };
  });
  assert.equal(
    await db.pushSubscription.count({ where: { userId: { in: [tech, support] }, active: true } }),
    0,
  );
  for (const id of [tech, support])
    await db.pushSubscription.updateMany({ where: { userId: id }, data: { active: true } });
});
test('falha transitória agenda retry limitado e mudança de permissão cancela envio', async () => {
  await open();
  await makeDue();
  await dispatchPushBatch(async () => {
    throw { statusCode: 503 };
  });
  const pending = await db.pushDelivery.findMany({ where: { status: 'PENDING' } });
  assert.equal(pending.length, 2);
  assert.ok(pending.every((p) => p.attempts === 1 && p.availableAt > new Date()));
  await db.pushDelivery.updateMany({
    where: { status: 'PENDING' },
    data: { attempts: 4, availableAt: new Date(0) },
  });
  await dispatchPushBatch(async () => {
    throw { statusCode: 503 };
  });
  assert.equal(await db.pushDelivery.count({ where: { status: 'PENDING' } }), 0);
  await open();
  await makeDue();
  await db.user.update({ where: { id: tech }, data: { active: false } });
  let sends = 0;
  await dispatchPushBatch(async () => {
    sends++;
  });
  assert.equal(sends, 1);
  await db.user.update({ where: { id: tech }, data: { active: true } });
});
test('dispatcher cancela entrega quando o destinatário perde acesso pela equipe', async () => {
  await makeDue();
  while (await dispatchPushBatch(async () => {})) {
    /* drain earlier fixtures */
  }
  const ticket = await open();
  await makeDue();
  while (await dispatchPushBatch(async () => {})) {
    /* drain creation */
  }
  await service.claimTicket(tech, ticket.id);
  await service.setSupport(tech, ticket.id, eletricista, true);
  assert.deepEqual(await recipients(ticket.id, 'APOIO_ADICIONADO'), [eletricista]);
  await service.setSupport(tech, ticket.id, eletricista, false);
  await db.pushDelivery.updateMany({
    where: { event: { ticketId: ticket.id, type: 'APOIO_ADICIONADO' } },
    data: { availableAt: new Date(0) },
  });
  const sent: string[] = [];
  while (await dispatchPushBatch(async (_, payload) => void sent.push(payload))) {
    /* drain */
  }
  assert.deepEqual(sent, []);
  const delivery = await db.pushDelivery.findFirstOrThrow({
    where: { event: { ticketId: ticket.id, type: 'APOIO_ADICIONADO' } },
  });
  assert.equal(delivery.status, 'CANCELLED');
});
test('logout remove só os dispositivos da sessão; troca de senha desativa os demais', async () => {
  const user = await person('TI');
  const first = await subscribe(user);
  const token1 = sessions.get(user)!;
  const second = await subscribe(user);
  await logout(token1);
  assert.equal(await db.pushSubscription.count({ where: { id: first.id } }), 0);
  assert.equal(await db.pushSubscription.count({ where: { id: second.id, active: true } }), 1);
  await changePassword(user, password, 'nova-senha-push');
  assert.equal(await db.pushSubscription.count({ where: { id: second.id, active: true } }), 0);
});
test('registro concorrente com logout não deixa dispositivo vinculado à sessão encerrada', async () => {
  const id = await person('TI');
  await subscribe(id);
  const token = sessions.get(id)!;
  await Promise.allSettled([saveSubscription(id, token, subscription()), logout(token)]);
  assert.equal(await db.pushSubscription.count({ where: { userId: id } }), 0);
});
test('retorno do login aceita somente chamado local, sem open redirect', () => {
  assert.equal(ticketReturnTo('/chamados/abc123'), '/chamados/abc123');
  for (const path of [
    'https://evil.example',
    '//evil.example',
    '/admin/usuarios',
    '/chamados/../admin',
    'javascript:alert(1)',
  ])
    assert.equal(ticketReturnTo(path), '/');
});

test('queda ao mínimo enfileira um aviso para técnicos das duas equipes, gestor e ADMIN, sem o autor e sem funcionário', async () => {
  const { randomUUID } = await import('node:crypto');
  const stock = await import('../src/lib/stock-service');
  const ids = [
    await person('TI'),
    await person('TI', org, department, 'ELETRICA'),
    await person('GESTOR'),
    await person('ADMIN'),
    await person('FUNCIONARIO'),
  ];
  const subs = await Promise.all(ids.map(subscribe));
  const { item } = await stock.createItem(ids[3], {
    kind: 'MATERIAL',
    name: 'Cabo push ' + randomUUID(),
    teamId: tiTeam,
    unit: 'METRO',
    minimum: '2',
    initialQuantity: '3',
    requestId: randomUUID(),
  });
  await stock.adjustCount(ids[3], item.id, {
    counted: '2',
    reason: 'Contagem física',
    requestId: randomUUID(),
  });
  const alert = await db.stockAlert.findFirstOrThrow({ where: { itemId: item.id } });
  const jobs = await db.pushDelivery.findMany({
    where: { stockAlertId: alert.id },
    include: { subscription: true },
  });
  for (let i = 0; i < ids.length; i++)
    assert.equal(
      jobs.some((j) => j.subscriptionId === subs[i].id),
      i < 3,
    );
  await stock.adjustCount(ids[3], item.id, {
    counted: '1',
    reason: 'Contagem física',
    requestId: randomUUID(),
  });
  assert.equal(await db.stockAlert.count({ where: { itemId: item.id } }), 1);
  const sent: { title: string; body: string; url: string }[] = [];
  for (let i = 0; i < 20; i++) {
    if (
      !(await dispatchPushBatch(async (_sub, payload) => {
        sent.push(JSON.parse(payload));
      }))
    )
      break;
  }
  const payloads = sent.filter((p) => p.title === 'Material acabando' && p.body === item.name);
  assert.ok(payloads.length >= 3);
  assert.ok(
    payloads.every(
      (p) => p.url === '/estoque?aba=acabando' && !JSON.stringify(p).includes('Push TI'),
    ),
  );
  const ticket = await open();
  assert.ok(!(await recipients(ticket.id, 'CRIADO')).includes(ids[2]));
  const results = await Promise.allSettled([
    stock.markReplenishmentRequested(ids[0], alert.id),
    stock.markReplenishmentRequested(ids[2], alert.id),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const requested = await db.stockAlert.findUniqueOrThrow({ where: { id: alert.id } });
  assert.ok(requested.requestedAt);
  assert.ok(requested.requestedById);
});
test('entrada ou desativação antes do envio cancela o aviso pendente', async () => {
  const { randomUUID } = await import('node:crypto');
  const stock = await import('../src/lib/stock-service');
  const author = await person('ADMIN'),
    recipient = await person('TI');
  const sub = await subscribe(recipient);
  for (const disable of [false, true]) {
    const { item } = await stock.createItem(author, {
      kind: 'MATERIAL',
      name: 'Cancelamento ' + randomUUID(),
      teamId: tiTeam,
      unit: 'METRO',
      minimum: '2',
      requestId: randomUUID(),
    });
    const alert = await db.stockAlert.findFirstOrThrow({ where: { itemId: item.id } });
    assert.equal(
      await db.pushDelivery.count({ where: { stockAlertId: alert.id, subscriptionId: sub.id } }),
      1,
    );
    if (disable) await stock.deactivateItem(author, item.id, 'Fora de linha');
    else await stock.addEntry(author, item.id, { quantity: '5', requestId: randomUUID() });
    for (let i = 0; i < 20; i++) if (!(await dispatchPushBatch(async () => {}))) break;
    assert.equal(
      (
        await db.pushDelivery.findFirstOrThrow({
          where: { stockAlertId: alert.id, subscriptionId: sub.id },
        })
      ).status,
      'CANCELLED',
    );
  }
});

// Create via ADMIN and set the persisted requester to isolate notification gates from creation.
async function managerTicket(manager: string) {
  const ticket = await service.createTicket(admin, {
    description: 'Solicitação confidencial do gestor.',
    impact: 'BAIXO',
    teamId: tiTeam,
    companyId: company,
  });
  const requester = await db.user.findUniqueOrThrow({ where: { id: manager } });
  return db.ticket.update({
    where: { id: ticket.id },
    data: { requesterId: manager, requesterName: requester.name },
  });
}

test('push de chamado do GESTOR inclui só o solicitante e preserva destinatários técnicos e ADMIN', async () => {
  const manager = await person('GESTOR');
  const otherManager = await person('GESTOR');
  for (const id of [manager, otherManager]) await subscribe(id);
  const employeeTicket = await open();
  const ticket = await managerTicket(manager);
  const createdRecipients = await recipients(ticket.id, 'CRIADO');
  assert.deepEqual(createdRecipients, await recipients(employeeTicket.id, 'CRIADO'));
  for (const id of [tech, support]) assert.ok(createdRecipients.includes(id));
  for (const id of [admin, manager, otherManager, employee])
    assert.ok(!createdRecipients.includes(id));
  await service.claimTicket(admin, ticket.id);
  await service.setSupport(admin, ticket.id, tech, true);
  await service.addComment(manager, ticket.id, 'Preciso de ajuda.');
  assert.deepEqual(await recipients(ticket.id, 'COMENTARIO'), [admin, tech].sort());
  await service.addComment(tech, ticket.id, 'Estamos verificando.');
  assert.deepEqual(await recipients(ticket.id, 'COMENTARIO'), [admin, tech, manager].sort());
  await service.changeStatus(admin, ticket.id, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Serviço concluído no teste.',
  });
  assert.deepEqual(await recipients(ticket.id, 'RESOLVIDO'), [manager]);
  assert.ok(!(await recipients(ticket.id, 'RESOLVIDO')).includes(otherManager));
  assert.ok(!(await recipients(ticket.id, 'RESOLVIDO')).includes(employee));
});

test('operationalRevision do GESTOR usa revisão do usuário e ignora eventos alheios', async () => {
  const manager = await person('GESTOR');
  const otherManager = await person('GESTOR');
  const before = await operationalRevision(manager);
  const otherBefore = await operationalRevision(otherManager);
  await open();
  assert.equal(await operationalRevision(manager), before);
  const ticket = await managerTicket(manager);
  const ownBefore = await operationalRevision(manager);
  await service.addComment(tech, ticket.id, 'Atualização do próprio chamado.');
  const ownAfter = await operationalRevision(manager);
  assert.notEqual(ownAfter, ownBefore);
  const user = await db.user.findUniqueOrThrow({ where: { id: manager } });
  assert.equal(ownAfter.split(':')[0], String(user.ticketRevision));
  assert.equal(await operationalRevision(otherManager), otherBefore);
  await open();
  assert.equal(await operationalRevision(manager), ownAfter);
});

test('dispatcher canRead permite o GESTOR solicitante e cancela outro GESTOR e FUNCIONARIO', async () => {
  await makeDue();
  while (await dispatchPushBatch(async () => {})) {
    /* drain earlier fixtures */
  }
  const manager = await person('GESTOR');
  const otherManager = await person('GESTOR');
  const ownSub = await subscribe(manager);
  const otherSub = await subscribe(otherManager);
  const employeeSub = await db.pushSubscription.findFirstOrThrow({
    where: { userId: employee, active: true },
  });
  const ticket = await managerTicket(manager);
  const event = await db.ticketEvent.create({
    data: { ticketId: ticket.id, actorId: tech, type: 'COMENTARIO' },
  });
  // Persist stale/overbroad outbox deliveries: dispatch must independently recheck read scope.
  await db.pushDelivery.createMany({
    data: [ownSub.id, otherSub.id, employeeSub.id].map((subscriptionId) => ({
      eventId: event.id,
      subscriptionId,
    })),
  });
  await makeDue();
  const sent: string[] = [];
  while (
    await dispatchPushBatch(async (sub, payload) => {
      if (JSON.parse(payload).tag === event.id) sent.push(sub.endpoint);
    })
  ) {
    /* drain */
  }
  assert.deepEqual(sent, [ownSub.input.endpoint]);
  const jobs = await db.pushDelivery.findMany({
    where: { eventId: event.id },
    include: { subscription: true },
  });
  assert.equal(jobs.length, 3);
  for (const job of jobs)
    assert.equal(job.status, job.subscription.userId === manager ? 'SENT' : 'CANCELLED');
});
