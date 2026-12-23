import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Role } from '../src/generated/prisma/client';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { AppError } from '../src/lib/errors';
import { teamId } from './fixtures';
import {
  createWorkOrder,
  listWorkOrders,
  getWorkOrder,
  startAssessment,
  registerAssessment,
  moveToMaintenance,
  moveToVisit,
  backToMaintenance,
  conclude,
  reorderPriorities,
  reassignWorkOrder,
  readWorkOrderAttachment,
  purgeExpiredWorkOrderPersonalData,
  type WorkOrderAttachmentInput,
} from '../src/lib/work-orders';

async function fixture(organizationId?: string) {
  organizationId ??= (await db.organization.create({ data: { name: 'OS serviço teste' } })).id;
  const maintenance = await teamId(organizationId, 'MANUTENCAO');
  const ti = await teamId(organizationId, 'TI');
  const department = await db.department.create({
    data: { organizationId, name: `OS ${randomBytes(6).toString('hex')}` },
  });
  const user = (role: Role, team: string | null = null, podeAbrirOS = false) =>
    db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        role,
        teamId: team,
        podeAbrirOS,
        name: 'Pessoa de teste',
        username: `os.svc.${randomBytes(12).toString('hex')}`,
        passwordHash: 'unused-service-test-hash',
        mustChangePassword: false,
      },
    });
  return {
    organizationId,
    maintenance,
    user,
    opener: await user('FUNCIONARIO', null, true),
    employee: await user('FUNCIONARIO'),
    otherOpener: await user('FUNCIONARIO', null, true),
    tech: await user('TI', maintenance),
    peer: await user('TI', maintenance),
    outsider: await user('TI', ti),
    admin: await user('ADMIN'),
    manager: await user('GESTOR', null, true),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
let local: Fixture, foreign: Fixture;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  local = await fixture(APP_ORGANIZATION_ID);
  foreign = await fixture();
});
after(() => db.$disconnect());

function input(overrides: Record<string, unknown> = {}) {
  return {
    assigneeId: local.tech.id,
    productType: ' Televisor ',
    productBrand: ' Marca fictícia ',
    productModel: ' Modelo de teste ',
    serialNumber: ' SERIE-TESTE ',
    reportedDefect: ' Não liga ao conectar na tomada. ',
    customerName: ' Cliente fictício OS ',
    customerPhone: ' +55 (91) 90000-0000 ',
    ...overrides,
  };
}
const pdf = (data = Buffer.from('%PDF-1.7\npedido')): WorkOrderAttachmentInput => ({
  kind: 'PDF',
  mime: 'application/pdf',
  data,
  size: data.length,
  originalName: 'pedido.pdf',
});
const failure = (status: number) => (error: unknown) =>
  error instanceof AppError && error.status === status;
const create = (overrides: Record<string, unknown> = {}) =>
  createWorkOrder(local.opener.id, input(overrides), pdf());
const events = (id: string) => db.workOrderEvent.findMany({ where: { workOrderId: id } });
const scope = (assigneeId: string) => ({
  organizationId: local.organizationId,
  assigneeId,
  status: { not: 'CONCLUIDA' as const },
});
async function queue(assigneeId: string) {
  return db.workOrder.findMany({
    where: scope(assigneeId),
    orderBy: [{ priorityPosition: 'asc' }, { id: 'asc' }],
  });
}
async function contiguous(assigneeId: string) {
  const orders = await queue(assigneeId);
  assert.deepEqual(
    orders.map((order) => order.priorityPosition),
    Array.from({ length: orders.length }, (_, i) => i + 1),
  );
}
async function maintenance(id: string, actorId = local.tech.id) {
  await startAssessment(actorId, id);
  await registerAssessment(actorId, id, { assessment: 'Avaliação técnica válida para o teste.' });
  await moveToMaintenance(actorId, id);
}

test('só a marcação permite abrir, inclusive para FUNCIONARIO, TI de outra equipe e ADMIN', async () => {
  for (const user of [local.admin, local.tech, local.outsider, local.employee])
    await assert.rejects(createWorkOrder(user.id, input(), pdf()), failure(404));
  for (const [role, team] of [
    ['ADMIN', null],
    ['TI', local.outsider.teamId],
    ['FUNCIONARIO', null],
  ] as const) {
    const opener = await local.user(role, team, true);
    assert.equal((await createWorkOrder(opener.id, input(), pdf())).openedById, opener.id);
  }
});

test('GESTOR com marcação não cria, lista, lê, altera ou reatribui OS', async () => {
  const created = await create();
  for (const operation of [
    () => createWorkOrder(local.manager.id, input(), pdf()),
    () => listWorkOrders(local.manager.id, { page: 1 }),
    () => getWorkOrder(local.manager.id, created.id),
    () => readWorkOrderAttachment(local.manager.id, created.id),
    () => startAssessment(local.manager.id, created.id),
    () => reorderPriorities(local.manager.id, [created.id]),
    () => reassignWorkOrder(local.manager.id, created.id, local.peer.id),
  ])
    await assert.rejects(operation(), failure(404));
});

test('criação normaliza campos e grava OS, pedido e evento sem aceitar autoria/estado do cliente', async () => {
  const created = await create({
    organizationId: foreign.organizationId,
    openedById: foreign.opener.id,
    priorityPosition: 999,
    status: 'CONCLUIDA',
    personalDataPurgedAt: new Date(),
  });
  assert.equal(created.organizationId, local.organizationId);
  assert.equal(created.openedById, local.opener.id);
  assert.equal(created.status, 'ABERTA');
  assert.equal(created.productType, 'Televisor');
  assert.equal(created.productBrand, 'Marca fictícia');
  assert.equal(created.productModel, 'Modelo de teste');
  assert.equal(created.serialNumber, 'SERIE-TESTE');
  assert.equal(created.reportedDefect, 'Não liga ao conectar na tomada.');
  assert.equal(created.customerName, 'Cliente fictício OS');
  assert.equal(created.customerPhone, '+55 (91) 90000-0000');
  assert.equal(created.personalDataPurgedAt, null);
  const stored = await readWorkOrderAttachment(local.opener.id, created.id);
  assert.deepEqual(Buffer.from(stored.data), pdf().data);
  const log = await events(created.id);
  assert.equal(log.length, 1);
  assert.equal(log[0].type, 'CRIADA');
  assert.equal(log[0].actorId, local.opener.id);
  await contiguous(local.tech.id);
});

test('valida limites do produto, defeito, nome e caracteres do telefone sem expor dados nos erros', async () => {
  const before = await db.workOrder.count({ where: { openedById: local.opener.id } });
  for (const overrides of [
    { productType: 'a' },
    { productType: 'a'.repeat(61) },
    { productBrand: 'a' },
    { productBrand: 'a'.repeat(61) },
    { productModel: '' },
    { productModel: 'a'.repeat(61) },
    { serialNumber: 'a'.repeat(61) },
    { reportedDefect: 'curto' },
    { reportedDefect: 'a'.repeat(501) },
    { customerName: 'a' },
    { customerName: 'a'.repeat(101) },
    { customerPhone: '1234567' },
    { customerPhone: '1'.repeat(21) },
    { customerPhone: '90000abc' },
    { customerPhone: '<script>nome</script>' },
  ])
    await assert.rejects(
      create(overrides),
      (error) => failure(400)(error) && !(error as Error).message.includes('Cliente fictício OS'),
    );
  assert.equal(await db.workOrder.count({ where: { openedById: local.opener.id } }), before);
  const valid = await create({
    serialNumber: '',
    productType: 'ab',
    productBrand: 'ab',
    productModel: 'ab',
    reportedDefect: 'a'.repeat(500),
    customerName: 'a'.repeat(100),
    customerPhone: '1'.repeat(20),
  });
  assert.equal(valid.serialNumber, null);
});

test('responsável exige usuário ativo TI, Manutenção ativa e mesma organização', async () => {
  const inactive = await local.user('TI', local.maintenance);
  await db.user.update({ where: { id: inactive.id }, data: { active: false } });
  for (const id of [
    local.admin.id,
    local.employee.id,
    local.outsider.id,
    foreign.tech.id,
    inactive.id,
    'inexistente',
  ])
    await assert.rejects(create({ assigneeId: id }), failure(400));
  const offTeam = await fixture();
  await db.team.update({ where: { id: offTeam.maintenance }, data: { active: false } });
  await assert.rejects(
    createWorkOrder(offTeam.opener.id, input({ assigneeId: offTeam.tech.id }), pdf()),
    failure(400),
  );
});

test('pedido é obrigatório, único, limitado e validado pelos bytes; erro não deixa OS parcial', async () => {
  const before = await db.workOrder.count({ where: { openedById: local.opener.id } });
  for (const file of [
    null,
    undefined,
    [pdf(), pdf()],
    pdf(Buffer.from('<html>falso</html>')),
    pdf(Buffer.alloc(0)),
    { ...pdf(), size: 1 },
    pdf(Buffer.alloc(5 * 1024 * 1024 + 1)),
    {
      kind: 'IMAGEM',
      mime: 'image/webp',
      data: Buffer.alloc(4 * 1024 * 1024 + 1),
      size: 4 * 1024 * 1024 + 1,
    },
    { kind: 'IMAGEM', mime: 'image/webp', data: Buffer.from([255, 216, 255]), size: 3 },
  ])
    await assert.rejects(
      createWorkOrder(local.opener.id, input(), file as WorkOrderAttachmentInput),
      failure(400),
    );
  assert.equal(await db.workOrder.count({ where: { openedById: local.opener.id } }), before);
  const bytes = Buffer.alloc(5 * 1024 * 1024, 32);
  bytes.write('%PDF-1.7\n');
  const created = await createWorkOrder(local.opener.id, input(), pdf(bytes));
  assert.equal(
    (await readWorkOrderAttachment(local.opener.id, created.id)).data.length,
    bytes.length,
  );
  await assert.rejects(
    db.workOrderAttachment.create({
      data: {
        ...pdf(),
        data: new Uint8Array(pdf().data),
        organizationId: local.organizationId,
        workOrderId: created.id,
      },
    }),
    { code: 'P2002' },
  );
});

test('JPEG, PNG e WebP são convertidos; MIME e extensão não determinam o tipo; nome é sanitizado', async () => {
  const image = sharp({
    create: { width: 2000, height: 1000, channels: 3, background: '#123456' },
  });
  for (const data of [
    await image.clone().png().toBuffer(),
    await image.clone().jpeg().toBuffer(),
    await image.clone().webp().toBuffer(),
  ]) {
    const created = await createWorkOrder(local.opener.id, input(), {
      kind: 'IMAGEM',
      mime: 'application/octet-stream',
      data,
      size: data.length,
      originalName: '../cliente\r\n".pdf',
    });
    const file = await readWorkOrderAttachment(local.opener.id, created.id);
    const metadata = await sharp(file.data).metadata();
    assert.equal(file.mime, 'image/webp');
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, 1600);
    assert.equal(metadata.height, 800);
    assert.ok(file.originalName && !/[\\/\r\n"]/.test(file.originalName));
  }
});

test('leitura inclui quem abriu, responsável, outro técnico da Manutenção e ADMIN; outros recebem 404', async () => {
  const created = await create();
  for (const user of [local.opener, local.tech, local.peer, local.admin]) {
    const detail = await getWorkOrder(user.id, created.id);
    assert.equal(detail.customerName, 'Cliente fictício OS');
    assert.ok(detail.attachment && !('data' in detail.attachment));
    assert.equal((await readWorkOrderAttachment(user.id, created.id)).mime, 'application/pdf');
  }
  for (const user of [
    local.otherOpener,
    local.employee,
    local.outsider,
    foreign.admin,
    foreign.tech,
  ]) {
    await assert.rejects(getWorkOrder(user.id, created.id), failure(404));
    await assert.rejects(readWorkOrderAttachment(user.id, created.id), failure(404));
  }
  await assert.rejects(getWorkOrder(local.admin.id, 'inexistente'), failure(404));
  await assert.rejects(listWorkOrders(local.employee.id, { page: 1 }), failure(404));
});

test('lista pagina 20, filtra status/responsável sem ampliar acesso e omite bytes', async () => {
  const tech = await local.user('TI', local.maintenance);
  const opener = await local.user('FUNCIONARIO', null, true);
  for (let i = 0; i < 21; i++)
    await createWorkOrder(opener.id, input({ assigneeId: tech.id }), pdf());
  const foreignOwn = await createWorkOrder(
    foreign.opener.id,
    input({ assigneeId: foreign.tech.id }),
    pdf(),
  );
  const first = await listWorkOrders(opener.id, { page: 1 });
  const second = await listWorkOrders(opener.id, { page: 2 });
  assert.equal(first.total, 21);
  assert.equal(first.items.length, 20);
  assert.equal(second.items.length, 1);
  assert.equal(new Set([...first.items, ...second.items].map((order) => order.id)).size, 21);
  assert.ok(first.items.every((order) => !order.attachment || !('data' in order.attachment)));
  const all = await listWorkOrders(local.admin.id, {
    assigneeId: tech.id,
    status: 'ABERTA',
    page: 1,
  });
  assert.equal(all.total, 21);
  const scoped = await listWorkOrders(local.opener.id, { assigneeId: tech.id, page: 1 });
  assert.equal(scoped.total, 0);
  assert.ok(!all.items.some((order) => order.id === foreignOwn.id));
  await assert.rejects(
    listWorkOrders(local.admin.id, { status: 'INVALIDO', page: 1 }),
    failure(400),
  );
});

test('fluxo completo exige avaliação antes da manutenção e permite visita, volta e conclusão', async () => {
  const created = await create();
  assert.equal((await startAssessment(local.tech.id, created.id)).status, 'EM_AVALIACAO');
  await assert.rejects(moveToMaintenance(local.tech.id, created.id), failure(400));
  const assessed = await registerAssessment(local.tech.id, created.id, {
    assessment: '  Defeito elétrico identificado.  ',
  });
  assert.equal(assessed.status, 'EM_AVALIACAO');
  assert.equal(assessed.assessment, 'Defeito elétrico identificado.');
  assert.equal((await moveToMaintenance(local.tech.id, created.id)).status, 'EM_MANUTENCAO');
  assert.equal((await moveToVisit(local.tech.id, created.id)).status, 'EM_VISITA_TECNICA');
  assert.equal((await backToMaintenance(local.tech.id, created.id)).status, 'EM_MANUTENCAO');
  const completed = await conclude(local.tech.id, created.id, {
    conclusion: '  Aparelho reparado e validado.  ',
  });
  assert.equal(completed.status, 'CONCLUIDA');
  assert.equal(completed.conclusion, 'Aparelho reparado e validado.');
  assert.ok(completed.concludedAt instanceof Date);
  const log = await events(created.id);
  assert.deepEqual(
    log.map((event) => event.type).sort(),
    [
      'CRIADA',
      'AVALIACAO_REGISTRADA',
      'ETAPA_ALTERADA',
      'ETAPA_ALTERADA',
      'ETAPA_ALTERADA',
      'ETAPA_ALTERADA',
      'CONCLUIDA',
    ].sort(),
  );
  await contiguous(local.tech.id);
});

test('etapas fora de ordem e alterações após conclusão são recusadas sem eventos extras', async () => {
  const created = await create();
  for (const operation of [
    () =>
      registerAssessment(local.tech.id, created.id, {
        assessment: 'Avaliação válida para testar.',
      }),
    () => moveToMaintenance(local.tech.id, created.id),
    () => moveToVisit(local.tech.id, created.id),
    () => backToMaintenance(local.tech.id, created.id),
    () => conclude(local.tech.id, created.id, { conclusion: 'Relatório válido para testar.' }),
  ])
    await assert.rejects(operation(), failure(409));
  assert.equal((await events(created.id)).length, 1);
  await maintenance(created.id);
  await moveToVisit(local.tech.id, created.id);
  await conclude(local.tech.id, created.id, { conclusion: 'Relatório válido de conclusão.' });
  const count = (await events(created.id)).length;
  for (const operation of [
    () => startAssessment(local.tech.id, created.id),
    () => moveToVisit(local.tech.id, created.id),
    () => backToMaintenance(local.tech.id, created.id),
    () => conclude(local.tech.id, created.id, { conclusion: 'Tentativa de concluir novamente.' }),
  ])
    await assert.rejects(operation(), failure(409));
  assert.equal((await events(created.id)).length, count);
});

test('só responsável e ADMIN alteram etapas; abrir ou pertencer à Manutenção não concede essa ação', async () => {
  const created = await create();
  for (const actor of [local.opener, local.peer])
    await assert.rejects(startAssessment(actor.id, created.id), failure(403));
  await assert.rejects(startAssessment(local.outsider.id, created.id), failure(404));
  assert.equal((await startAssessment(local.admin.id, created.id)).status, 'EM_AVALIACAO');
  for (const actor of [local.opener, local.peer]) {
    await assert.rejects(
      registerAssessment(actor.id, created.id, {
        assessment: 'Avaliação que não deveria ser salva.',
      }),
      failure(403),
    );
    await assert.rejects(moveToMaintenance(actor.id, created.id), failure(403));
  }
  await registerAssessment(local.admin.id, created.id, {
    assessment: 'Avaliação administrativa válida.',
  });
  await moveToMaintenance(local.admin.id, created.id);
  for (const actor of [local.opener, local.peer]) {
    await assert.rejects(moveToVisit(actor.id, created.id), failure(403));
    await assert.rejects(
      conclude(actor.id, created.id, { conclusion: 'Conclusão que não deveria ser salva.' }),
      failure(403),
    );
  }
  await moveToVisit(local.admin.id, created.id);
  await assert.rejects(backToMaintenance(local.peer.id, created.id), failure(403));
  await conclude(local.admin.id, created.id, { conclusion: 'Conclusão administrativa válida.' });
});

test('avaliação e conclusão têm 10 a 1000 caracteres e erro não altera OS nem histórico', async () => {
  const created = await create();
  await startAssessment(local.tech.id, created.id);
  for (const text of ['', 'curto', 'a'.repeat(1001)])
    await assert.rejects(
      registerAssessment(local.tech.id, created.id, { assessment: text }),
      failure(400),
    );
  assert.equal((await getWorkOrder(local.tech.id, created.id)).assessment, null);
  assert.equal((await events(created.id)).length, 2);
  await registerAssessment(local.tech.id, created.id, { assessment: 'a'.repeat(1000) });
  await moveToMaintenance(local.tech.id, created.id);
  for (const text of ['', 'curto', 'a'.repeat(1001)])
    await assert.rejects(conclude(local.tech.id, created.id, { conclusion: text }), failure(400));
  assert.equal((await getWorkOrder(local.tech.id, created.id)).status, 'EM_MANUTENCAO');
  assert.equal(
    (await conclude(local.tech.id, created.id, { conclusion: 'a'.repeat(1000) })).conclusion
      ?.length,
    1000,
  );
});

test('só o responsável reordena o conjunto exato das próprias OS abertas', async () => {
  const tech = await local.user('TI', local.maintenance);
  const one = await create({ assigneeId: tech.id });
  const two = await create({ assigneeId: tech.id });
  const other = await create();
  for (const actor of [local.admin, local.opener, local.peer])
    await assert.rejects(reorderPriorities(actor.id, [two.id, one.id]), failure(403));
  for (const ids of [
    [one.id],
    [one.id, one.id],
    [one.id, two.id, other.id],
    ['inexistente', two.id],
  ])
    await assert.rejects(reorderPriorities(tech.id, ids), failure(409));
  await reorderPriorities(tech.id, [two.id, one.id]);
  assert.deepEqual(
    (await queue(tech.id)).map((order) => order.id),
    [two.id, one.id],
  );
  assert.equal(
    (await events(one.id)).filter((event) => event.type === 'PRIORIDADE_ALTERADA').length,
    1,
  );
  await maintenance(two.id, tech.id);
  await conclude(tech.id, two.id, { conclusion: 'OS concluída para testar ordenação.' });
  await assert.rejects(reorderPriorities(tech.id, [two.id, one.id]), failure(409));
  await contiguous(tech.id);
});

test('concluir e reatribuir recompõem ambas as filas; reatribuição exige ADMIN ou autor', async () => {
  const a = await local.user('TI', local.maintenance),
    b = await local.user('TI', local.maintenance);
  const first = await create({ assigneeId: a.id }),
    second = await create({ assigneeId: a.id });
  await create({ assigneeId: b.id });
  await assert.rejects(reassignWorkOrder(a.id, first.id, b.id), failure(403));
  await assert.rejects(reassignWorkOrder(local.otherOpener.id, first.id, b.id), failure(404));
  await reassignWorkOrder(local.opener.id, first.id, b.id);
  assert.equal((await getWorkOrder(local.opener.id, first.id)).assigneeId, b.id);
  assert.equal((await queue(a.id))[0].priorityPosition, 1);
  assert.equal((await queue(b.id)).at(-1)?.id, first.id);
  await reassignWorkOrder(local.admin.id, second.id, b.id);
  assert.equal((await queue(a.id)).length, 0);
  for (const id of [local.admin.id, local.outsider.id, foreign.tech.id, 'inexistente'])
    await assert.rejects(reassignWorkOrder(local.opener.id, first.id, id), failure(400));
  await contiguous(a.id);
  await contiguous(b.id);
  assert.equal((await events(first.id)).filter((event) => event.type === 'ATRIBUIDA').length, 1);
});

test('reatribuir não concede prioridade ativa a OS concluída nem reabre a OS', async () => {
  const created = await create();
  await maintenance(created.id);
  await conclude(local.tech.id, created.id, { conclusion: 'Aparelho entregue e testado.' });
  const changed = await reassignWorkOrder(local.admin.id, created.id, local.peer.id);
  assert.equal(changed.status, 'CONCLUIDA');
  assert.equal(changed.assigneeId, local.peer.id);
  await contiguous(local.tech.id);
  await contiguous(local.peer.id);
});

test('eventos nunca copiam cliente, telefone, nome do anexo, avaliação ou conclusão', async () => {
  const customerName = 'CLIENTE PRIVADO ÚNICO',
    customerPhone = '+55 (91) 98888-7777';
  const created = await createWorkOrder(local.opener.id, input({ customerName, customerPhone }), {
    ...pdf(),
    originalName: `${customerName}.pdf`,
  });
  await startAssessment(local.tech.id, created.id);
  await registerAssessment(local.tech.id, created.id, {
    assessment: `Contato: ${customerName}, ${customerPhone}.`,
  });
  await moveToMaintenance(local.tech.id, created.id);
  await reassignWorkOrder(local.admin.id, created.id, local.peer.id);
  await conclude(local.peer.id, created.id, {
    conclusion: `Entregue para ${customerName}, telefone ${customerPhone}.`,
  });
  const serialized = JSON.stringify(await events(created.id));
  assert.ok(!serialized.includes(customerName));
  assert.ok(!serialized.includes(customerPhone));
  assert.ok(!serialized.includes('Contato:'));
  assert.ok(!serialized.includes('Entregue para'));
});

test('permissões são relidas: revogar marcação bloqueia abertura e mudar equipe remove leitura coletiva', async () => {
  const opener = await local.user('FUNCIONARIO', null, true);
  const created = await createWorkOrder(opener.id, input(), pdf());
  await db.user.update({ where: { id: opener.id }, data: { podeAbrirOS: false } });
  await assert.rejects(createWorkOrder(opener.id, input(), pdf()), failure(404));
  assert.equal((await getWorkOrder(opener.id, created.id)).id, created.id);
  const peer = await local.user('TI', local.maintenance);
  assert.equal((await getWorkOrder(peer.id, created.id)).id, created.id);
  await db.user.update({ where: { id: peer.id }, data: { teamId: local.outsider.teamId } });
  await assert.rejects(getWorkOrder(peer.id, created.id), failure(404));
});

test('ator inativo, troca obrigatória e organização inativa impedem leitura e mutação', async () => {
  const created = await createWorkOrder(
    foreign.opener.id,
    input({ assigneeId: foreign.tech.id }),
    pdf(),
  );
  for (const data of [{ active: false }, { active: true, mustChangePassword: true }]) {
    await db.user.update({ where: { id: foreign.opener.id }, data });
    await assert.rejects(getWorkOrder(foreign.opener.id, created.id), failure(401));
    await assert.rejects(
      createWorkOrder(foreign.opener.id, input({ assigneeId: foreign.tech.id }), pdf()),
      failure(401),
    );
  }
  await db.user.update({
    where: { id: foreign.opener.id },
    data: { active: true, mustChangePassword: false },
  });
  await db.organization.update({ where: { id: foreign.organizationId }, data: { active: false } });
  try {
    await assert.rejects(readWorkOrderAttachment(foreign.tech.id, created.id), failure(401));
    await assert.rejects(startAssessment(foreign.tech.id, created.id), failure(401));
  } finally {
    await db.organization.update({ where: { id: foreign.organizationId }, data: { active: true } });
  }
});

test('criações concorrentes recebem posições distintas e contíguas', async () => {
  const tech = await local.user('TI', local.maintenance);
  const created = await Promise.all(
    Array.from({ length: 4 }, () => create({ assigneeId: tech.id })),
  );
  assert.deepEqual(
    created.map((order) => order.priorityPosition).sort((a, b) => a - b),
    [1, 2, 3, 4],
  );
  await contiguous(tech.id);
});

test('mudanças de etapa concorrentes só registram uma transição', async () => {
  const created = await create();
  const results = await Promise.allSettled([
    startAssessment(local.tech.id, created.id),
    startAssessment(local.admin.id, created.id),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const rejected = results.find((result) => result.status === 'rejected');
  assert.ok(rejected?.status === 'rejected' && failure(409)(rejected.reason));
  assert.equal(
    (await events(created.id)).filter((event) => event.type === 'ETAPA_ALTERADA').length,
    1,
  );
});

test('reatribuições concorrentes em sentidos opostos preservam as duas filas', async () => {
  const a = await local.user('TI', local.maintenance),
    b = await local.user('TI', local.maintenance);
  const one = await create({ assigneeId: a.id }),
    two = await create({ assigneeId: b.id });
  await Promise.all([
    reassignWorkOrder(local.admin.id, one.id, b.id),
    reassignWorkOrder(local.opener.id, two.id, a.id),
  ]);
  assert.deepEqual(
    (await queue(a.id)).map((order) => order.id),
    [two.id],
  );
  assert.deepEqual(
    (await queue(b.id)).map((order) => order.id),
    [one.id],
  );
  await contiguous(a.id);
  await contiguous(b.id);
});

const purgeNow = new Date('2020-06-01T12:00:00Z');
async function expired(days: number, assigneeId = local.tech.id) {
  const created = await create({ assigneeId });
  return db.workOrder.update({
    where: { id: created.id },
    data: {
      status: 'CONCLUIDA',
      assessment: 'Avaliação válida para testar retenção.',
      conclusion: 'Conclusão válida para testar retenção.',
      concludedAt: new Date(purgeNow.getTime() - days * 86400000),
    },
  });
}

test('retenção apaga nome, telefone e anexo com 45/46 dias, preservando 44 dias, abertas e outra organização', async () => {
  const old = await expired(46),
    boundary = await expired(45),
    recent = await expired(44),
    opened = await create();
  const other = await createWorkOrder(
    foreign.opener.id,
    input({ assigneeId: foreign.tech.id }),
    pdf(),
  );
  await db.workOrder.update({
    where: { id: other.id },
    data: { status: 'CONCLUIDA', concludedAt: new Date('2020-01-01') },
  });
  assert.equal(await purgeExpiredWorkOrderPersonalData(purgeNow, 200), 2);
  for (const order of [old, boundary]) {
    const stored = await getWorkOrder(local.opener.id, order.id);
    assert.equal(stored.customerName, null);
    assert.equal(stored.customerPhone, null);
    assert.equal(stored.attachment, null);
    // Textos livres são apagados junto com os dados pessoais.
    assert.equal(stored.reportedDefect, null);
    assert.equal(stored.assessment, null);
    assert.equal(stored.conclusion, null);
    assert.equal(stored.personalDataPurgedAt?.getTime(), purgeNow.getTime());
    assert.equal(stored.productType, 'Televisor');
    const purged = (await events(order.id)).filter(
      (event) => event.type === 'DADOS_PESSOAIS_REMOVIDOS',
    );
    assert.equal(purged.length, 1);
    assert.equal(purged[0].actorId, null);
    await assert.rejects(readWorkOrderAttachment(local.opener.id, order.id), failure(404));
  }
  for (const order of [recent, opened, other]) {
    const stored = await db.workOrder.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(stored.customerName, 'Cliente fictício OS');
    assert.ok(stored.reportedDefect);
    assert.equal(stored.personalDataPurgedAt, null);
    assert.equal(await db.workOrderAttachment.count({ where: { workOrderId: order.id } }), 1);
  }
  assert.equal(await purgeExpiredWorkOrderPersonalData(purgeNow, 200), 0);
});

test('falha em uma retenção reverte OS/anexo/evento e não impede a próxima OS', async (t) => {
  // Limpa sobras de testes anteriores para que só as OS deste teste sejam candidatas.
  while (await purgeExpiredWorkOrderPersonalData(purgeNow, 2000)) {}
  const one = await expired(48),
    two = await expired(47);
  // Gatilho descartável no banco de testes: a remoção do anexo da primeira OS falha.
  const trigger = `os_retencao_falha_${one.id.replace(/[^a-z0-9]/gi, '').slice(0, 20)}`;
  await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD."workOrderId" = '${one.id}' THEN RAISE EXCEPTION 'falha simulada'; END IF;
      RETURN OLD;
    END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER ${trigger} BEFORE DELETE ON "WorkOrderAttachment"
    FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
  t.mock.method(console, 'error', () => {});
  try {
    assert.equal(await purgeExpiredWorkOrderPersonalData(purgeNow, 200), 1);
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${trigger} ON "WorkOrderAttachment"`);
    await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${trigger}()`);
  }
  const untouched = await db.workOrder.findUniqueOrThrow({ where: { id: one.id } });
  assert.equal(untouched.personalDataPurgedAt, null);
  assert.equal(untouched.customerName, 'Cliente fictício OS');
  assert.equal(await db.workOrderAttachment.count({ where: { workOrderId: one.id } }), 1);
  assert.equal(
    (await events(one.id)).filter((event) => event.type === 'DADOS_PESSOAIS_REMOVIDOS').length,
    0,
  );
  assert.ok((await getWorkOrder(local.opener.id, two.id)).personalDataPurgedAt);
  assert.equal(await purgeExpiredWorkOrderPersonalData(purgeNow, 200), 1);
});

test('retenção respeita limite e chamadas concorrentes não duplicam remoção nem evento', async () => {
  while (await purgeExpiredWorkOrderPersonalData(purgeNow, 2000)) {}
  const orders = [await expired(50), await expired(49), await expired(48)];
  assert.equal(await purgeExpiredWorkOrderPersonalData(purgeNow, 1), 1);
  const counts = await Promise.all([
    purgeExpiredWorkOrderPersonalData(purgeNow, 200),
    purgeExpiredWorkOrderPersonalData(purgeNow, 200),
  ]);
  assert.equal(counts[0] + counts[1], 2);
  for (const order of orders)
    assert.equal(
      (await events(order.id)).filter((event) => event.type === 'DADOS_PESSOAIS_REMOVIDOS').length,
      1,
    );
});
