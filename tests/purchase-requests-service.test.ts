import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { db } from '../src/lib/db';
import { AppError } from '../src/lib/errors';
import type { Role } from '../src/generated/prisma/client';
import { syntheticCnpj, teamId } from './fixtures';
import {
  createPurchaseRequest,
  listPurchaseRequests,
  getPurchaseRequest,
  decidePurchaseRequest,
  readPurchaseAttachment,
  type PurchaseAttachmentInput,
} from '../src/lib/purchase-requests';

async function fixture() {
  const organization = await db.organization.create({ data: { name: 'Pedidos serviço' } });
  const organizationId = organization.id;
  const ti = await teamId(organizationId, 'TI');
  const eletrica = await teamId(organizationId, 'ELETRICA');
  const department = await db.department.create({ data: { organizationId, name: 'Manutenção' } });
  const company = await db.company.create({
    data: { organizationId, displayName: 'Filial teste', cnpj: syntheticCnpj() },
  });
  const unit = await db.unit.create({ data: { companyId: company.id, name: 'Depósito' } });
  const user = async (role: Role, team: string | null = null) =>
    db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        name: 'Pessoa de teste',
        username: `pc.${randomBytes(12).toString('hex')}`,
        passwordHash: 'unused-service-test-hash',
        mustChangePassword: false,
        role,
        teamId: team,
      },
    });
  const tech = await user('TI', eletrica);
  const peer = await user('TI', eletrica);
  const otherTeam = await user('TI', ti);
  const admin = await user('ADMIN');
  const manager = await user('GESTOR');
  const employee = await user('FUNCIONARIO');
  const ticket = await db.ticket.create({
    data: {
      organizationId,
      teamId: eletrica,
      companyId: company.id,
      requesterId: employee.id,
      requesterName: employee.name,
      openedByUserId: employee.id,
      description: 'Substituir cabo elétrico danificado.',
      impact: 'BAIXO',
    },
  });
  return { organizationId, company, unit, tech, peer, otherTeam, admin, manager, employee, ticket };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
let local: Fixture, foreign: Fixture;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  local = await fixture();
  foreign = await fixture();
});
after(() => db.$disconnect());

function input(overrides: Record<string, unknown> = {}) {
  return {
    companyId: local.company.id,
    unitId: local.unit.id,
    usageLocation: ' Balcão de entregas ',
    item: ' Cabo elétrico ',
    quantity: '2,500',
    measure: ' m ',
    reason: ' Substituir o cabo danificado. ',
    ticketId: local.ticket.id,
    ...overrides,
  };
}
const failure = (status: number) => (error: unknown) =>
  error instanceof AppError && error.status === status;
const pdf = (data = Buffer.from('%PDF-1.7\norcamento')): PurchaseAttachmentInput => ({
  kind: 'PDF',
  mime: 'application/pdf',
  data,
  size: data.length,
  originalName: 'orcamento.pdf',
});

test('Elétrica cria com equipe/autor/organização do servidor e campos normalizados', async () => {
  const created = await createPurchaseRequest(
    local.tech.id,
    input({
      organizationId: foreign.organizationId,
      requesterId: foreign.tech.id,
      requesterTeamId: foreign.tech.teamId,
      status: 'APROVADO',
    }),
  );
  assert.equal(created.organizationId, local.organizationId);
  assert.equal(created.requesterId, local.tech.id);
  assert.equal(created.requesterTeamId, local.tech.teamId);
  assert.equal(created.quantity.toFixed(3), '2.500');
  assert.equal(created.usageLocation, 'Balcão de entregas');
  assert.equal(created.item, 'Cabo elétrico');
  assert.equal(created.measure, 'm');
  assert.equal(created.reason, 'Substituir o cabo danificado.');
  assert.equal(created.status, 'SOLICITADO');
  assert.equal(created.decidedAt, null);
  assert.equal((await getPurchaseRequest(local.tech.id, created.id)).id, created.id);
  assert.equal((await getPurchaseRequest(local.admin.id, created.id)).id, created.id);
});

test('ADMIN cria sem equipe, unidade, medida, chamado ou anexo', async () => {
  const created = await createPurchaseRequest(
    local.admin.id,
    input({
      unitId: '',
      measure: ' ',
      ticketId: null,
      quantity: 0.001,
    }),
    null,
  );
  assert.equal(created.requesterTeamId, null);
  assert.equal(created.unitId, null);
  assert.equal(created.measure, null);
  assert.equal(created.ticketId, null);
  assert.equal(created.quantity.toString(), '0.001');
  assert.equal((await getPurchaseRequest(local.admin.id, created.id)).attachment, null);
  await assert.rejects(readPurchaseAttachment(local.admin.id, created.id), failure(404));
});

test('técnicos de TI, Frota e Obras também criam pedidos sem depender das equipes habilitadas', async () => {
  for (const key of ['TI', 'FROTA', 'OBRAS'] as const) {
    const team = await teamId(local.organizationId, key);
    const tech = await db.user.create({
      data: {
        organizationId: local.organizationId,
        departmentId: local.tech.departmentId,
        name: 'Técnico de teste',
        username: `pc.${randomBytes(12).toString('hex')}`,
        passwordHash: 'unused-service-test-hash',
        role: 'TI',
        teamId: team,
        mustChangePassword: false,
      },
    });
    const created = await createPurchaseRequest(tech.id, input({ ticketId: null }));
    assert.equal(created.requesterTeamId, team);
    assert.equal((await getPurchaseRequest(tech.id, created.id)).id, created.id);
  }
});

test('outro técnico da mesma equipe, outra equipe e outra organização não leem o pedido/anexo', async () => {
  const created = await createPurchaseRequest(local.tech.id, input(), pdf());
  for (const user of [local.peer, local.otherTeam, foreign.tech, foreign.admin]) {
    await assert.rejects(getPurchaseRequest(user.id, created.id), failure(404));
    await assert.rejects(readPurchaseAttachment(user.id, created.id), failure(404));
    assert.ok(
      !(await listPurchaseRequests(user.id, { page: 1 })).items.some((r) => r.id === created.id),
    );
    await assert.rejects(
      decidePurchaseRequest(user.id, created.id, { decision: 'APROVADO' }),
      failure(404),
    );
  }
});

test('GESTOR e FUNCIONARIO recebem 404 em todas as operações', async () => {
  const created = await createPurchaseRequest(local.tech.id, input(), pdf());
  for (const user of [local.manager, local.employee]) {
    await assert.rejects(createPurchaseRequest(user.id, input()), failure(404));
    await assert.rejects(listPurchaseRequests(user.id, { page: 1 }), failure(404));
    await assert.rejects(getPurchaseRequest(user.id, created.id), failure(404));
    await assert.rejects(readPurchaseAttachment(user.id, created.id), failure(404));
    await assert.rejects(
      decidePurchaseRequest(user.id, created.id, { decision: 'APROVADO' }),
      failure(404),
    );
  }
});

test('ator é relido: desativação, troca obrigatória e organização inativa bloqueiam operações', async () => {
  const created = await createPurchaseRequest(
    foreign.tech.id,
    input({
      companyId: foreign.company.id,
      unitId: foreign.unit.id,
      ticketId: foreign.ticket.id,
    }),
    pdf(),
  );
  async function blocked() {
    await assert.rejects(createPurchaseRequest(foreign.tech.id, input()), failure(401));
    await assert.rejects(listPurchaseRequests(foreign.tech.id, { page: 1 }), failure(401));
    await assert.rejects(getPurchaseRequest(foreign.tech.id, created.id), failure(401));
    await assert.rejects(readPurchaseAttachment(foreign.tech.id, created.id), failure(401));
    await assert.rejects(
      decidePurchaseRequest(foreign.admin.id, created.id, { decision: 'APROVADO' }),
      failure(401),
    );
  }
  try {
    await db.user.updateMany({
      where: { id: { in: [foreign.tech.id, foreign.admin.id] } },
      data: { active: false },
    });
    await blocked();
    await db.user.updateMany({
      where: { id: { in: [foreign.tech.id, foreign.admin.id] } },
      data: { active: true, mustChangePassword: true },
    });
    await blocked();
    await db.user.updateMany({
      where: { id: { in: [foreign.tech.id, foreign.admin.id] } },
      data: { mustChangePassword: false },
    });
    await db.organization.update({
      where: { id: foreign.organizationId },
      data: { active: false },
    });
    await blocked();
  } finally {
    await db.organization.update({ where: { id: foreign.organizationId }, data: { active: true } });
    await db.user.updateMany({
      where: { id: { in: [foreign.tech.id, foreign.admin.id] } },
      data: { active: true, mustChangePassword: false },
    });
  }
});

test('valida atividade/escopo da filial e unidade e associação unidade/filial', async () => {
  const inactive = await db.company.create({
    data: {
      organizationId: local.organizationId,
      displayName: 'Inativa',
      cnpj: syntheticCnpj(),
      active: false,
    },
  });
  const inactiveUnit = await db.unit.create({
    data: { companyId: local.company.id, name: 'Inativa', active: false },
  });
  const another = await db.company.create({
    data: {
      organizationId: local.organizationId,
      displayName: 'Outra',
      cnpj: syntheticCnpj(),
    },
  });
  const anotherUnit = await db.unit.create({ data: { companyId: another.id, name: 'Outra' } });
  for (const overrides of [
    { companyId: inactive.id, unitId: null },
    { companyId: foreign.company.id, unitId: null },
    { companyId: 'inexistente' },
    { unitId: inactiveUnit.id },
    { unitId: anotherUnit.id },
    { unitId: foreign.unit.id },
    { unitId: 'inexistente' },
  ])
    await assert.rejects(createPurchaseRequest(local.tech.id, input(overrides)), failure(400));
});

test('chamado relacionado respeita canSee, inclusive apoio removido e outra organização', async () => {
  await assert.rejects(createPurchaseRequest(local.otherTeam.id, input()), failure(404));
  await assert.rejects(
    createPurchaseRequest(local.tech.id, input({ ticketId: foreign.ticket.id })),
    failure(404),
  );
  await assert.rejects(
    createPurchaseRequest(local.admin.id, input({ ticketId: foreign.ticket.id })),
    failure(404),
  );
  await assert.rejects(
    createPurchaseRequest(local.tech.id, input({ ticketId: 'inexistente' })),
    failure(404),
  );
  const support = await db.ticketParticipant.create({
    data: { ticketId: local.ticket.id, userId: local.otherTeam.id },
  });
  try {
    assert.equal(
      (await createPurchaseRequest(local.otherTeam.id, input())).ticketId,
      local.ticket.id,
    );
  } finally {
    await db.ticketParticipant.delete({
      where: { ticketId_userId: { ticketId: support.ticketId, userId: support.userId } },
    });
  }
  await assert.rejects(createPurchaseRequest(local.otherTeam.id, input()), failure(404));
});

test('valida limites dos campos e quantidade sem arredondamento ou estouro', async () => {
  const invalid: Record<string, unknown>[] = [
    { usageLocation: '  a ' },
    { usageLocation: 'a'.repeat(121) },
    { item: 'a' },
    { item: 'a'.repeat(121) },
    { measure: 'a'.repeat(21) },
    { reason: 'curto' },
    { reason: 'a'.repeat(501) },
    { companyId: '' },
    { companyId: 12 },
    { quantity: 0 },
    { quantity: '-1' },
    { quantity: '0.000' },
    { quantity: '0.0001' },
    { quantity: '1.2345' },
    { quantity: '1000000000' },
    { quantity: 'NaN' },
    { quantity: Infinity },
    { quantity: '1e3' },
    { quantity: '' },
    { quantity: null },
  ];
  for (const overrides of invalid)
    await assert.rejects(createPurchaseRequest(local.tech.id, input(overrides)), failure(400));
  const created = await createPurchaseRequest(
    local.tech.id,
    input({
      quantity: '999999999.999',
      usageLocation: 'a'.repeat(120),
      item: 'ab',
      measure: 'a'.repeat(20),
      reason: 'a'.repeat(500),
    }),
  );
  assert.equal(created.quantity.toString(), '999999999.999');
});

test('lista pagina 20, ordena com desempate e filtra status/filial dentro do escopo', async () => {
  const company = await db.company.create({
    data: {
      organizationId: local.organizationId,
      displayName: 'Paginação',
      cnpj: syntheticCnpj(),
    },
  });
  const ids: string[] = [];
  for (let i = 0; i < 21; i++)
    ids.push(
      (await createPurchaseRequest(local.tech.id, input({ companyId: company.id, unitId: null })))
        .id,
    );
  const other = await createPurchaseRequest(
    local.peer.id,
    input({ companyId: company.id, unitId: null }),
  );
  // Datas empatadas exigem ordem por id para páginas estáveis.
  await db.purchaseRequest.updateMany({
    where: { id: { in: ids } },
    data: { createdAt: new Date('2026-01-01T00:00:00Z') },
  });
  const first = await listPurchaseRequests(local.tech.id, { companyId: company.id, page: 1 });
  const second = await listPurchaseRequests(local.tech.id, { companyId: company.id, page: 2 });
  assert.equal(first.total, 21);
  assert.equal(second.total, 21);
  assert.equal(first.items.length, 20);
  assert.equal(second.items.length, 1);
  assert.equal(new Set([...first.items, ...second.items].map((r) => r.id)).size, 21);
  assert.ok(first.items.every((r) => r.requesterId === local.tech.id));
  assert.equal(
    (await listPurchaseRequests(local.admin.id, { companyId: company.id, page: 1 })).total,
    22,
  );
  await decidePurchaseRequest(local.admin.id, other.id, { decision: 'APROVADO' });
  const approved = await listPurchaseRequests(local.admin.id, {
    companyId: company.id,
    status: 'APROVADO',
    page: 1,
  });
  assert.equal(approved.total, 1);
  assert.equal(approved.items[0].id, other.id);
  assert.equal(
    (
      await listPurchaseRequests(local.tech.id, {
        companyId: company.id,
        status: 'APROVADO',
        page: 1,
      })
    ).total,
    0,
  );
  assert.equal(
    (await listPurchaseRequests(local.admin.id, { companyId: foreign.company.id, page: 1 })).total,
    0,
  );
  await assert.rejects(
    listPurchaseRequests(local.admin.id, { status: 'INVALIDO', page: 1 }),
    failure(400),
  );
  const defaultPage = await listPurchaseRequests(local.tech.id, {
    companyId: company.id,
    page: NaN,
  });
  assert.deepEqual(
    defaultPage.items.map((r) => r.id),
    first.items.map((r) => r.id),
  );
});

test('ADMIN decide, grava autoria/data/nota e decisão final não pode ser sobrescrita', async () => {
  const created = await createPurchaseRequest(local.tech.id, input());
  await assert.rejects(
    decidePurchaseRequest(local.tech.id, created.id, { decision: 'APROVADO' }),
    failure(404),
  );
  const approved = await decidePurchaseRequest(local.admin.id, created.id, {
    decision: 'APROVADO',
    note: ' Pode comprar. ',
  });
  assert.equal(approved.status, 'APROVADO');
  assert.equal(approved.decidedById, local.admin.id);
  assert.ok(approved.decidedAt instanceof Date);
  assert.equal(approved.decisionNote, 'Pode comprar.');
  await assert.rejects(
    decidePurchaseRequest(local.admin.id, created.id, { decision: 'NEGADO', note: 'Sem verba' }),
    failure(409),
  );
  assert.equal((await getPurchaseRequest(local.tech.id, created.id)).decisionNote, 'Pode comprar.');
  const own = await createPurchaseRequest(local.admin.id, input());
  assert.equal(
    (await decidePurchaseRequest(local.admin.id, own.id, { decision: 'APROVADO' })).decisionNote,
    null,
  );
  await assert.rejects(
    decidePurchaseRequest(local.admin.id, 'inexistente', { decision: 'APROVADO' }),
    failure(404),
  );
});

test('negar exige nota de 3 a 500; aprovar permite nota opcional de até 500', async () => {
  const created = await createPurchaseRequest(local.tech.id, input());
  for (const decision of [
    { decision: 'NEGADO' },
    { decision: 'NEGADO', note: '   ' },
    { decision: 'NEGADO', note: 'ab' },
    { decision: 'NEGADO', note: 'a'.repeat(501) },
    { decision: 'APROVADO', note: 'a'.repeat(501) },
    { decision: 'SOLICITADO' },
  ])
    await assert.rejects(decidePurchaseRequest(local.admin.id, created.id, decision), failure(400));
  assert.equal((await getPurchaseRequest(local.tech.id, created.id)).status, 'SOLICITADO');
  const denied = await decidePurchaseRequest(local.admin.id, created.id, {
    decision: 'NEGADO',
    note: ' Sem verba ',
  });
  assert.equal(denied.status, 'NEGADO');
  assert.equal(denied.decisionNote, 'Sem verba');
});

test('duas decisões concorrentes: só uma vence e a outra recebe 409', async () => {
  const created = await createPurchaseRequest(local.tech.id, input());
  const results = await Promise.allSettled([
    decidePurchaseRequest(local.admin.id, created.id, { decision: 'APROVADO', note: 'Aprovação' }),
    decidePurchaseRequest(local.admin.id, created.id, { decision: 'NEGADO', note: 'Sem verba' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const loser = results.find((r) => r.status === 'rejected');
  assert.ok(loser?.status === 'rejected' && failure(409)(loser.reason));
  const winner = results.find((r) => r.status === 'fulfilled');
  assert.ok(winner?.status === 'fulfilled');
  const stored = await getPurchaseRequest(local.tech.id, created.id);
  assert.equal(stored.status, winner.value.status);
  assert.equal(stored.decisionNote, winner.value.decisionNote);
  assert.equal(stored.decidedAt?.getTime(), winner.value.decidedAt?.getTime());
});

test('PDF mantém bytes, sanitiza nome e detalhe/lista só retornam metadados', async () => {
  const attached = pdf();
  attached.originalName = '..\\pasta/orçamento\r\n".pdf';
  const created = await createPurchaseRequest(local.tech.id, input(), attached);
  const read = await readPurchaseAttachment(local.tech.id, created.id);
  assert.deepEqual(Buffer.from(read.data), attached.data);
  assert.equal(read.mime, 'application/pdf');
  assert.equal(read.kind, 'PDF');
  assert.ok(read.originalName && !/[\\/\r\n"]/.test(read.originalName));
  assert.deepEqual(await readPurchaseAttachment(local.admin.id, created.id), read);
  const detail = await getPurchaseRequest(local.tech.id, created.id);
  assert.ok(detail.attachment);
  assert.equal(detail.attachment.size, attached.data.length);
  assert.equal('data' in detail.attachment, false);
  const listed = await listPurchaseRequests(local.tech.id, { page: 1 });
  const row = listed.items.find((r) => r.id === created.id);
  assert.ok(row);
  assert.ok(!('attachment' in row) || !row.attachment || !('data' in row.attachment));
  assert.equal('passwordHash' in detail, false);
});

test('imagem PNG é detectada pelos bytes, convertida a WebP e reduzida a até 1600 px', async () => {
  const data = await sharp({
    create: { width: 2000, height: 1000, channels: 3, background: '#123456' },
  })
    .png()
    .toBuffer();
  const created = await createPurchaseRequest(local.tech.id, input(), {
    kind: 'IMAGEM',
    mime: 'image/png',
    data,
    size: data.length,
    originalName: 'foto.png',
  });
  const attached = await readPurchaseAttachment(local.tech.id, created.id);
  const metadata = await sharp(attached.data).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 800);
  assert.equal(attached.mime, 'image/webp');
  assert.equal(attached.kind, 'IMAGEM');
  assert.equal(
    (await getPurchaseRequest(local.tech.id, created.id)).attachment?.size,
    attached.data.length,
  );
});

test('imagens JPEG e WebP são aceitas e MIME informado não substitui a detecção pelos bytes', async () => {
  const image = sharp({ create: { width: 24, height: 12, channels: 3, background: '#123456' } });
  for (const data of [
    await image.clone().jpeg().toBuffer(),
    await image.clone().webp().toBuffer(),
  ]) {
    const created = await createPurchaseRequest(local.tech.id, input(), {
      kind: 'IMAGEM',
      mime: 'application/octet-stream',
      data,
      size: data.length,
      originalName: 'imagem.pdf',
    });
    const read = await readPurchaseAttachment(local.tech.id, created.id);
    assert.equal(read.mime, 'image/webp');
    assert.equal((await sharp(read.data).metadata()).format, 'webp');
  }
});

test('PDF falso, imagem inválida, tamanho forjado, múltiplos anexos e limites não deixam pedido parcial', async () => {
  const before = await db.purchaseRequest.count({
    where: { organizationId: local.organizationId },
  });
  const invalid = [
    pdf(Buffer.from('<html>não é PDF</html>')),
    pdf(Buffer.alloc(0)),
    pdf(Buffer.alloc(5 * 1024 * 1024 + 1, 65)),
    { ...pdf(), size: 1 },
    { ...pdf(), kind: 'IMAGEM', mime: 'image/webp' },
    {
      kind: 'IMAGEM',
      mime: 'image/webp',
      data: Buffer.alloc(4 * 1024 * 1024 + 1),
      size: 4 * 1024 * 1024 + 1,
    },
    { kind: 'IMAGEM', mime: 'image/webp', data: Buffer.from([255, 216, 255]), size: 3 },
    [pdf(), pdf()],
  ];
  for (const attachment of invalid)
    await assert.rejects(
      createPurchaseRequest(local.tech.id, input(), attachment as PurchaseAttachmentInput),
      failure(400),
    );
  assert.equal(
    await db.purchaseRequest.count({ where: { organizationId: local.organizationId } }),
    before,
  );
  const maximum = Buffer.alloc(5 * 1024 * 1024, 32);
  maximum.write('%PDF-1.7\n');
  const created = await createPurchaseRequest(local.tech.id, input(), pdf(maximum));
  assert.equal(
    (await readPurchaseAttachment(local.tech.id, created.id)).data.length,
    5 * 1024 * 1024,
  );
});

test('anexo é único e uma segunda inserção não substitui o original', async () => {
  const original = pdf();
  const created = await createPurchaseRequest(local.tech.id, input(), original);
  await assert.rejects(
    db.purchaseRequestAttachment.create({
      data: {
        organizationId: local.organizationId,
        requestId: created.id,
        ...pdf(Buffer.from('%PDF-segundo')),
        data: new Uint8Array(Buffer.from('%PDF-segundo')),
      },
    }),
    { code: 'P2002' },
  );
  assert.deepEqual(
    Buffer.from((await readPurchaseAttachment(local.tech.id, created.id)).data),
    original.data,
  );
});
