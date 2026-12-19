import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { db, databasePoolConfig } from '../src/lib/db';
import { Prisma } from '../src/generated/prisma/client';
import { syntheticCnpj, teamId } from './fixtures';

const sql = new Client(databasePoolConfig());
type Fixture = Awaited<ReturnType<typeof fixture>>;
let local: Fixture, foreign: Fixture, secondCompanyId: string, secondUnitId: string;

async function fixture() {
  const organization = await db.organization.create({ data: { name: 'Pedidos de teste' } });
  const organizationId = organization.id;
  const team = await teamId(organizationId, 'ELETRICA');
  const department = await db.department.create({ data: { organizationId, name: 'Manutenção' } });
  const company = await db.company.create({
    data: { organizationId, displayName: 'Filial de teste', cnpj: syntheticCnpj() },
  });
  const unit = await db.unit.create({ data: { companyId: company.id, name: 'Depósito' } });
  const user = await db.user.create({
    data: {
      organizationId,
      departmentId: department.id,
      name: 'Técnico de teste',
      username: `purchase.${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      passwordHash: 'unused-schema-test-hash',
      role: 'TI',
      teamId: team,
    },
  });
  const admin = await db.user.create({
    data: {
      organizationId,
      departmentId: department.id,
      name: 'Administrador de teste',
      username: `purchase.${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      passwordHash: 'unused-schema-test-hash',
      role: 'ADMIN',
    },
  });
  const ticket = await db.ticket.create({
    data: {
      organizationId,
      teamId: team,
      companyId: company.id,
      requesterId: user.id,
      requesterName: user.name,
      openedByUserId: user.id,
      description: 'Chamado relacionado ao pedido de teste.',
      impact: 'BAIXO',
    },
  });
  return { organizationId, team, company, unit, user, admin, ticket };
}

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  await sql.connect();
  local = await fixture();
  foreign = await fixture();
  secondCompanyId = (
    await db.company.create({
      data: {
        organizationId: local.organizationId,
        displayName: 'Outra filial',
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  secondUnitId = (
    await db.unit.create({ data: { companyId: secondCompanyId, name: 'Outra unidade' } })
  ).id;
});
after(async () => {
  await sql.end();
  await db.$disconnect();
});

function request(overrides: Partial<Prisma.PurchaseRequestUncheckedCreateInput> = {}) {
  return db.purchaseRequest.create({
    data: {
      organizationId: local.organizationId,
      requesterId: local.user.id,
      requesterTeamId: local.team,
      companyId: local.company.id,
      unitId: local.unit.id,
      usageLocation: 'Balcão de entregas',
      item: 'Cabo elétrico',
      quantity: '2.500',
      measure: 'm',
      reason: 'Substituir o cabo danificado.',
      ticketId: local.ticket.id,
      ...overrides,
    },
  });
}

function attachment(
  requestId: string,
  overrides: Partial<Prisma.PurchaseRequestAttachmentUncheckedCreateInput> = {},
) {
  const data = {
    id: randomUUID(),
    organizationId: local.organizationId,
    requestId,
    kind: 'PDF',
    mime: 'application/pdf',
    data: Buffer.from('%PDF-1.7\n'),
    size: 9,
    ...overrides,
  };
  return sql.query(
    `INSERT INTO "PurchaseRequestAttachment"
      ("id", "organizationId", "requestId", "kind", "mime", "data", "size")
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [data.id, data.organizationId, data.requestId, data.kind, data.mime, data.data, data.size],
  );
}

test('pedido preserva quantidade decimal, vínculos e status inicial; ADMIN não tem equipe', async () => {
  const created = await request();
  assert.equal(created.status, 'SOLICITADO');
  assert.equal(created.quantity.toFixed(3), '2.500');
  assert.equal(created.decidedById, null);
  assert.equal(created.decidedAt, null);
  assert.equal(created.decisionNote, null);
  assert.equal(created.requesterTeamId, local.team);
  assert.equal(created.ticketId, local.ticket.id);
  assert.ok(created.createdAt instanceof Date);
  assert.ok(created.updatedAt instanceof Date);
  const adminRequest = await request({
    requesterId: local.admin.id,
    requesterTeamId: null,
    unitId: null,
    measure: null,
    ticketId: null,
    quantity: '0.001',
  });
  assert.equal(adminRequest.requesterTeamId, null);
  assert.equal(adminRequest.quantity.toFixed(3), '0.001');
});

test('CHECK recusa quantidade zero ou negativa', async () => {
  const created = await request();
  for (const quantity of ['0', '-0.001'])
    await assert.rejects(
      sql.query('UPDATE "PurchaseRequest" SET "quantity"=$1 WHERE "id"=$2', [quantity, created.id]),
      { code: '23514', constraint: 'PurchaseRequest_quantity_positive' },
    );
});

test('CHECK mantém status, autor e data de decisão coerentes e exige nota ao negar', async () => {
  const created = await request();
  const now = new Date();
  for (const [status, decidedById, decidedAt, decisionNote, constraint] of [
    ['SOLICITADO', local.admin.id, now, null, 'PurchaseRequest_decision'],
    ['SOLICITADO', local.admin.id, null, null, 'PurchaseRequest_decision'],
    ['SOLICITADO', null, now, null, 'PurchaseRequest_decision'],
    ['SOLICITADO', null, null, 'Ainda sem decisão', 'PurchaseRequest_decision'],
    ['APROVADO', null, null, null, 'PurchaseRequest_decision'],
    ['APROVADO', local.admin.id, null, null, 'PurchaseRequest_decision'],
    ['APROVADO', null, now, null, 'PurchaseRequest_decision'],
    ['NEGADO', null, null, 'Sem verba', 'PurchaseRequest_decision'],
    ['NEGADO', local.admin.id, now, null, 'PurchaseRequest_denial_note'],
    ['NEGADO', local.admin.id, now, '', 'PurchaseRequest_denial_note'],
    ['NEGADO', local.admin.id, now, '   ', 'PurchaseRequest_denial_note'],
    ['NEGADO', local.admin.id, now, 'ab', 'PurchaseRequest_denial_note'],
    ['NEGADO', local.admin.id, now, 'a'.repeat(501), 'PurchaseRequest_denial_note'],
  ])
    await assert.rejects(
      sql.query(
        `UPDATE "PurchaseRequest" SET "status"=$1, "decidedById"=$2,
          "decidedAt"=$3, "decisionNote"=$4 WHERE "id"=$5`,
        [status, decidedById, decidedAt, decisionNote, created.id],
      ),
      { code: '23514', constraint },
    );
  for (const decision of [
    { status: 'APROVADO', decisionNote: null },
    { status: 'APROVADO', decisionNote: 'Pode comprar' },
    { status: 'NEGADO', decisionNote: 'Sem verba' },
  ] as const) {
    const decided = await request({ ...decision, decidedById: local.admin.id, decidedAt: now });
    assert.equal(decided.status, decision.status);
    assert.equal(decided.decisionNote, decision.decisionNote);
  }
});

test('trigger recusa vínculos de outra organização e unidade de outra filial em UPDATE', async () => {
  const created = await request();
  for (const [column, value, message] of [
    ['companyId', foreign.company.id, 'Organizational reference mismatch'],
    ['requesterId', foreign.user.id, 'Organizational reference mismatch'],
    ['requesterTeamId', foreign.team, 'Organizational reference mismatch'],
    ['ticketId', foreign.ticket.id, 'Organizational reference mismatch'],
    ['unitId', foreign.unit.id, 'Unit/company mismatch'],
    ['unitId', secondUnitId, 'Unit/company mismatch'],
    ['organizationId', foreign.organizationId, 'Organization is immutable'],
  ])
    await assert.rejects(
      sql.query(`UPDATE "PurchaseRequest" SET "${column}"=$1 WHERE "id"=$2`, [value, created.id]),
      { code: '23514', message },
    );
  await assert.rejects(
    sql.query(
      `UPDATE "PurchaseRequest" SET "status"='APROVADO', "decidedById"=$1,
        "decidedAt"=CURRENT_TIMESTAMP WHERE "id"=$2`,
      [foreign.admin.id, created.id],
    ),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
});

test('trigger também protege INSERT de pedido contra filial de outra organização', async () => {
  await assert.rejects(
    sql.query(
      `INSERT INTO "PurchaseRequest" ("id", "organizationId", "requesterId", "companyId",
        "usageLocation", "item", "quantity", "reason", "updatedAt")
       VALUES ($1, $2, $3, $4, 'Caixa 1', 'Cabo', 1, 'Trocar cabo danificado', CURRENT_TIMESTAMP)`,
      [randomUUID(), local.organizationId, local.user.id, foreign.company.id],
    ),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
});

test('anexo aceita PDF ou WebP, confere mime/tamanho/bytes e limita a um arquivo por pedido', async () => {
  for (const overrides of [
    {},
    { kind: 'IMAGEM', mime: 'image/webp', data: Buffer.from('RIFFxxxxWEBP'), size: 12 },
    { data: Buffer.alloc(5242880), size: 5242880 },
  ] satisfies Partial<Prisma.PurchaseRequestAttachmentUncheckedCreateInput>[]) {
    const created = await request();
    await attachment(created.id, overrides);
    const stored = await db.purchaseRequestAttachment.findUniqueOrThrow({
      where: { requestId: created.id },
    });
    assert.equal(stored.size, stored.data.length);
    await assert.rejects(attachment(created.id), {
      code: '23505',
      constraint: 'PurchaseRequestAttachment_requestId_key',
    });
  }
  const created = await request();
  for (const [overrides, constraint] of [
    [{ mime: 'image/webp' }, 'PurchaseRequestAttachment_mime'],
    [{ kind: 'IMAGEM', mime: 'application/pdf' }, 'PurchaseRequestAttachment_mime'],
    [{ kind: 'IMAGEM', mime: 'image/png' }, 'PurchaseRequestAttachment_mime'],
    [{ mime: 'text/html' }, 'PurchaseRequestAttachment_mime'],
    [{ data: Buffer.alloc(0), size: 0 }, 'PurchaseRequestAttachment_size'],
    [{ data: Buffer.alloc(5242881), size: 5242881 }, 'PurchaseRequestAttachment_size'],
    [{ size: 8 }, 'PurchaseRequestAttachment_data_size'],
  ] satisfies [Partial<Prisma.PurchaseRequestAttachmentUncheckedCreateInput>, string][])
    await assert.rejects(attachment(created.id, overrides), { code: '23514', constraint });
});

test('anexo não cruza organizações em INSERT ou UPDATE; sua organização é imutável', async () => {
  const created = await request();
  const foreignRequest = await request({
    organizationId: foreign.organizationId,
    requesterId: foreign.user.id,
    requesterTeamId: foreign.team,
    companyId: foreign.company.id,
    unitId: foreign.unit.id,
    ticketId: foreign.ticket.id,
  });
  await assert.rejects(attachment(foreignRequest.id), {
    code: '23514',
    message: 'Organizational reference mismatch',
  });
  await attachment(created.id);
  await assert.rejects(
    sql.query('UPDATE "PurchaseRequestAttachment" SET "requestId"=$1 WHERE "requestId"=$2', [
      foreignRequest.id,
      created.id,
    ]),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
  await assert.rejects(
    sql.query('UPDATE "PurchaseRequestAttachment" SET "organizationId"=$1 WHERE "requestId"=$2', [
      foreign.organizationId,
      created.id,
    ]),
    { code: '23514', message: 'Organization is immutable' },
  );
});

test('FKs RESTRICT preservam o pedido, anexo e referências históricas', async () => {
  const created = await request();
  await attachment(created.id);
  for (const [table, id] of [
    ['PurchaseRequest', created.id],
    ['User', local.user.id],
    ['Company', local.company.id],
    ['Unit', local.unit.id],
    ['Team', local.team],
    ['Ticket', local.ticket.id],
    ['Organization', local.organizationId],
  ])
    await assert.rejects(sql.query(`DELETE FROM "${table}" WHERE "id"=$1`, [id]), {
      code: '23503',
    });
  assert.ok(await db.purchaseRequest.findUnique({ where: { id: created.id } }));
});
