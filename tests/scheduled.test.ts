import { after, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { db } from '../src/lib/db';
import { stockFixture } from './stock-fixtures';
import { syntheticCnpj, teamId } from './fixtures';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { createTicket, claimTicket, changeStatus } from '../src/lib/services';
import { createItem, recordOffTicketUse } from '../src/lib/stock-service';
import { reviewAuthorization } from '../src/lib/stock-review';
import { processAuthorizationPhoto } from '../src/lib/stock-photo';
import { dispatchPushBatch } from '../src/lib/push-worker';
import { scheduledAuthorized, runScheduledMaintenance } from '../src/lib/scheduled-run';
import { GET } from '../src/app/api/operacao/agendada/route';
after(() => db.$disconnect());
test('agendamento recusa segredo ausente, curto ou incorreto', async () => {
  const s = 'k'.repeat(40);
  for (const [header, secret] of [
    [null, s],
    ['Bearer ', ''],
    ['Bearer ', undefined],
    [`Bearer ${s.slice(1)}`, s],
    [`bearer ${s}`, s],
    [`Bearer ${'x'.repeat(31)}`, 'x'.repeat(31)],
  ]) {
    assert.equal(scheduledAuthorized(header ?? null, secret ?? undefined), false);
  }
  assert.equal(scheduledAuthorized(`Bearer ${s}`, s), true);
  const response = await GET(new Request('http://localhost/api/operacao/agendada'));
  assert.equal(response.status, 401);
  assert.equal(await response.text(), '');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('rodada respeita orçamento e drena lotes disponíveis', async () => {
  let calls = 0;
  const first = await runScheduledMaintenance({
    dispatch: async () => {
      calls++;
      return 5;
    },
    budgetMs: 0,
  });
  assert.equal(calls, 1);
  assert.equal(first.pushJobs, 5);
  calls = 0;
  await runScheduledMaintenance({ dispatch: async () => (++calls < 3 ? 5 : 0) });
  assert.equal(calls, 3);
});
test('rodada envia outbox, expira foto e lease impede envio concorrente duplicado', async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  // Other integration files share this disposable database; drain their pending fixtures.
  await runScheduledMaintenance({ dispatch: () => dispatchPushBatch(async () => {}) });
  const f = await stockFixture();
  const sub = await db.pushSubscription.create({
    data: {
      userId: f.admin,
      organizationId: f.organizationId,
      endpointHash: randomUUID(),
      sessionHash: 'fake-test-session',
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      p256dh: 'fake-test-key',
      auth: 'fake-test-auth',
    },
  });
  const { item } = await createItem(f.keeper, {
    kind: 'MATERIAL',
    name: randomUUID(),
    teamId: f.ti,
    unit: 'METRO',
    initialQuantity: '2',
    requestId: randomUUID(),
  });
  const photo = await processAuthorizationPhoto(
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
      .png()
      .toBuffer(),
  );
  const movement = await recordOffTicketUse(
    f.tech,
    { itemId: item.id, quantity: '1', requestId: randomUUID() },
    photo,
  );
  await reviewAuthorization(f.manager, movement.id, { outcome: 'CONFERIDA' });
  const alert = await db.stockAlert.create({
    data: { itemId: item.id, organizationId: f.organizationId },
  });
  const delivery = await db.pushDelivery.create({
    data: { subscriptionId: sub.id, stockAlertId: alert.id },
  });
  let sent = 0;
  const fake = async () => {
    sent++;
  };
  await Promise.all([dispatchPushBatch(fake), dispatchPushBatch(fake)]);
  assert.equal(sent, 1);
  // The replay must already be eligible, independently of client/database clock precision.
  await db.pushDelivery.update({
    where: { id: delivery.id },
    data: { status: 'PENDING', availableAt: new Date(0) },
  });
  const result = await runScheduledMaintenance({
    dispatch: () => dispatchPushBatch(fake),
    now: new Date(Date.now() + 367 * 86400000),
  });
  assert.ok(result.pushJobs >= 1);
  assert.ok(result.photosPurged >= 1);
  assert.ok(result.databaseBytes > 0);
  assert.equal(
    (await db.pushDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status,
    'SENT',
  );
  assert.equal(await db.stockPhoto.count({ where: { movementId: movement.id } }), 0);
});
test('rodada fecha chamado vencido e informa os contadores da confirmação', async () => {
  const f = await stockFixture();
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: 'Filial ' + randomUUID().slice(0, 8),
      cnpj: syntheticCnpj(),
    },
  });
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: company.id } });
  const ticket = await createTicket(f.employee, {
    description: 'Chamado do portal.',
    impact: 'BAIXO',
    companyId: company.id,
    teamId: f.ti,
  });
  await claimTicket(f.tech, ticket.id);
  await changeStatus(f.tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).confirmationStatus,
    'PENDENTE',
  );
  const result = await runScheduledMaintenance({
    dispatch: async () => 0,
    now: new Date(Date.now() + 4 * 86400000),
  });
  assert.equal(typeof result.confirmationReminders, 'number');
  assert.ok(result.confirmationsClosed >= 1);
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).confirmationStatus,
    'AUTOMATICA',
  );
});
test('falha da varredura de confirmação não impede o despacho, a limpeza e o expurgo', async () => {
  // Prisma's client cannot be spied on with node:test, so swap the method by hand.
  const delegate = db.ticket as unknown as { findMany: unknown };
  const original = delegate.findMany;
  delegate.findMany = () => Promise.reject(new Error('falha simulada'));
  const log = mock.method(console, 'error', () => {});
  let dispatched = 0;
  try {
    const result = await runScheduledMaintenance({
      dispatch: async () => {
        dispatched++;
        return 0;
      },
    });
    assert.equal(result.confirmationsClosed, 0);
    assert.equal(result.confirmationReminders, 0);
    assert.ok(result.databaseBytes > 0);
  } finally {
    delegate.findMany = original;
    log.mock.restore();
  }
  assert.equal(dispatched, 1);
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    [['confirmation_sweep_failed']],
  );
});

for (const fails of [false, true]) {
  test(
    fails
      ? 'falha da purga de fotos do chat não impede o push nem o expurgo de fotos do estoque'
      : 'rodada informa a quantidade de fotos do chat expurgadas',
    async () => {
      const client = db as unknown as {
        $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
      };
      const original = client.$executeRaw;
      client.$executeRaw = async (query, ...values) => {
        if (query.join('').includes('DELETE FROM "TicketPhoto"')) {
          if (fails) throw new Error('falha simulada');
          return 3;
        }
        return original.call(db, query, ...values);
      };
      const log = mock.method(console, 'error', () => {});
      let dispatched = 0;
      try {
        const result = await runScheduledMaintenance({
          dispatch: async () => (++dispatched === 1 ? 2 : 0),
        });
        assert.equal(result.chatPhotosPurged, fails ? 0 : 3);
        assert.equal(result.pushJobs, 2);
        assert.equal(dispatched, 2);
        assert.equal(typeof result.photosPurged, 'number');
        assert.ok(result.databaseBytes > 0);
        assert.deepEqual(
          log.mock.calls.map((c) => c.arguments),
          fails ? [['chat_photo_purge_failed']] : [],
        );
      } finally {
        client.$executeRaw = original;
        log.mock.restore();
      }
    },
  );
}

test('rodada informa contador da retenção de OS e usa a data recebida', async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  const organizationId = APP_ORGANIZATION_ID;
  const department = await db.department.create({
    data: { organizationId, name: `Retenção ${randomUUID()}` },
  });
  const user = await db.user.create({
    data: {
      organizationId,
      departmentId: department.id,
      name: 'Técnico fictício de retenção',
      username: `os.cron.${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      role: 'TI',
      teamId: await teamId(organizationId, 'MANUTENCAO'),
      passwordHash: 'unused-scheduled-test-hash',
    },
  });
  // A fixed past date isolates this candidate from fixtures created by other test files.
  const now = new Date('2000-06-01T12:00:00Z');
  const order = await db.workOrder.create({
    data: {
      organizationId,
      openedById: user.id,
      assigneeId: user.id,
      productType: 'Televisor',
      productBrand: 'Marca fictícia',
      productModel: 'Modelo de teste',
      reportedDefect: 'Aparelho não liga na tomada.',
      customerName: 'Cliente fictício',
      customerPhone: '(91) 90000-0000',
      priorityPosition: 1,
      status: 'CONCLUIDA',
      concludedAt: new Date(now.getTime() - 61 * 86400000),
      attachment: {
        create: {
          organizationId,
          kind: 'PDF',
          mime: 'application/pdf',
          data: new Uint8Array(Buffer.from('%PDF-1.7\n')),
          size: 9,
        },
      },
    },
  });
  const result = await runScheduledMaintenance({ dispatch: async () => 0, now });
  assert.equal(result.workOrderPersonalDataPurged, 1);
  const purged = await db.workOrder.findUniqueOrThrow({
    where: { id: order.id },
    include: { attachment: true, events: true },
  });
  assert.equal(purged.customerName, null);
  assert.equal(purged.customerPhone, null);
  assert.equal(purged.attachment, null);
  assert.equal(purged.personalDataPurgedAt?.getTime(), now.getTime());
  assert.equal(
    purged.events.filter((event) => event.type === 'DADOS_PESSOAIS_REMOVIDOS').length,
    1,
  );
});

test('falha da retenção de OS não impede confirmações, push, limpeza nem expurgo de fotos', async () => {
  const delegate = db.workOrder as unknown as { findMany: unknown };
  const original = delegate.findMany;
  delegate.findMany = () => Promise.reject(new Error('falha simulada'));
  const log = mock.method(console, 'error', () => {});
  let dispatched = 0;
  try {
    const result = await runScheduledMaintenance({
      dispatch: async () => (++dispatched === 1 ? 2 : 0),
    });
    assert.equal(result.workOrderPersonalDataPurged, 0);
    assert.equal(result.pushJobs, 2);
    assert.equal(dispatched, 2);
    assert.equal(typeof result.confirmationsClosed, 'number');
    assert.equal(typeof result.confirmationReminders, 'number');
    assert.equal(typeof result.photosPurged, 'number');
    assert.equal(typeof result.chatPhotosPurged, 'number');
    assert.ok(result.databaseBytes > 0);
    assert.deepEqual(
      log.mock.calls.map((call) => call.arguments),
      [['work_order_personal_data_purge_failed']],
    );
  } finally {
    delegate.findMany = original;
    log.mock.restore();
  }
});
