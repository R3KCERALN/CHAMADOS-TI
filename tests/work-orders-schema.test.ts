import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { db, databasePoolConfig } from '../src/lib/db';
import { Prisma } from '../src/generated/prisma/client';
import {
  ENABLED_TEAM_KEYS,
  TEAM_KEYS,
  teamLabels,
  enabledTeamKeys,
  teamOptions,
} from '../src/lib/teams';
import { teamId } from './fixtures';

const sql = new Client(databasePoolConfig());
type Fixture = Awaited<ReturnType<typeof fixture>>;
let local: Fixture, foreign: Fixture;

async function fixture() {
  const organization = await db.organization.create({ data: { name: 'OS schema teste' } });
  const organizationId = organization.id;
  const team = await teamId(organizationId, 'MANUTENCAO');
  const department = await db.department.create({ data: { organizationId, name: 'Manutenção' } });
  const user = async (role: 'TI' | 'FUNCIONARIO') =>
    db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        role,
        name: 'Pessoa fictícia de teste',
        username: `os.${randomBytes(12).toString('hex')}`,
        passwordHash: 'unused-schema-test-hash',
        teamId: role === 'TI' ? team : null,
      },
    });
  return { organizationId, team, openedBy: await user('FUNCIONARIO'), assignee: await user('TI') };
}

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  await sql.connect();
  local = await fixture();
  foreign = await fixture();
});
after(async () => {
  await sql.end();
  await db.$disconnect();
});

function workOrder(overrides: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}) {
  return db.workOrder.create({
    data: {
      organizationId: local.organizationId,
      openedById: local.openedBy.id,
      assigneeId: local.assignee.id,
      productType: 'Televisor',
      productBrand: 'Marca fictícia',
      productModel: 'Modelo de teste',
      serialNumber: 'SERIE-TESTE',
      reportedDefect: 'O aparelho não liga ao conectar na tomada.',
      customerName: 'Cliente fictício',
      customerPhone: '(91) 90000-0000',
      priorityPosition: 1,
      ...overrides,
    },
  });
}

function attachment(
  workOrderId: string,
  overrides: Partial<Prisma.WorkOrderAttachmentUncheckedCreateInput> = {},
) {
  const data = {
    id: randomUUID(),
    organizationId: local.organizationId,
    workOrderId,
    kind: 'PDF',
    mime: 'application/pdf',
    data: Buffer.from('%PDF-1.7\n'),
    size: 9,
    ...overrides,
  };
  return sql.query(
    `INSERT INTO "WorkOrderAttachment"
    (id, "organizationId", "workOrderId", kind, mime, data, size)
    VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [data.id, data.organizationId, data.workOrderId, data.kind, data.mime, data.data, data.size],
  );
}

test('MANUTENCAO existe nas organizações antigas e novas, preservando as outras equipes', async () => {
  for (const organizationId of [
    'initial-organization',
    local.organizationId,
    foreign.organizationId,
  ]) {
    const teams = await db.team.findMany({
      where: { organizationId },
      select: { key: true, name: true, active: true },
    });
    assert.deepEqual(
      new Set(teams.map((team) => team.key)),
      new Set(['TI', 'ELETRICA', 'FROTA', 'OBRAS', 'MANUTENCAO']),
    );
    assert.deepEqual(
      teams.find((team) => team.key === 'MANUTENCAO'),
      { key: 'MANUTENCAO', name: 'Manutenção', active: true },
    );
  }
});

test('Manutenção pode ser habilitada em teste e continua ausente das opções padrão e de produção', async () => {
  assert.ok(TEAM_KEYS.includes('MANUTENCAO'));
  assert.equal(teamLabels.MANUTENCAO, 'Manutenção');
  assert.equal(ENABLED_TEAM_KEYS.includes('MANUTENCAO'), false);
  assert.deepEqual(
    (await teamOptions(db, local.organizationId, { NODE_ENV: 'test', APP_ENV: 'test' })).map(
      (team) => team.key,
    ),
    ['TI', 'ELETRICA'],
  );
  assert.deepEqual(
    (
      await teamOptions(db, local.organizationId, {
        NODE_ENV: 'test',
        APP_ENV: 'test',
        ENABLED_TEAMS_OVERRIDE: 'MANUTENCAO',
      })
    ).map((team) => team.key),
    ['MANUTENCAO'],
  );
  assert.equal(
    enabledTeamKeys({
      NODE_ENV: 'production',
      APP_ENV: 'production',
      ENABLED_TEAMS_OVERRIDE: 'MANUTENCAO',
    }).includes('MANUTENCAO'),
    false,
  );
});

test('podeAbrirOS começa falso e pode ser marcado por pessoa', async () => {
  assert.equal(local.openedBy.podeAbrirOS, false);
  assert.equal(local.assignee.podeAbrirOS, false);
  const marked = await db.user.update({
    where: { id: local.openedBy.id },
    data: { podeAbrirOS: true },
  });
  assert.equal(marked.podeAbrirOS, true);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: local.assignee.id } })).podeAbrirOS,
    false,
  );
});

test('OS preserva produto, cliente, responsáveis, prioridade e estado inicial', async () => {
  const created = await workOrder();
  assert.equal(created.organizationId, local.organizationId);
  assert.equal(created.openedById, local.openedBy.id);
  assert.equal(created.assigneeId, local.assignee.id);
  assert.equal(created.productType, 'Televisor');
  assert.equal(created.productBrand, 'Marca fictícia');
  assert.equal(created.productModel, 'Modelo de teste');
  assert.equal(created.serialNumber, 'SERIE-TESTE');
  assert.equal(created.customerName, 'Cliente fictício');
  assert.equal(created.customerPhone, '(91) 90000-0000');
  assert.equal(created.status, 'ABERTA');
  assert.equal(created.priorityPosition, 1);
  assert.equal(created.assessment, null);
  assert.equal(created.conclusion, null);
  assert.equal(created.concludedAt, null);
  assert.equal(created.personalDataPurgedAt, null);
  assert.ok(created.createdAt instanceof Date);
  assert.ok(created.updatedAt instanceof Date);
});

test('CHECK mantém etapa e concludedAt coerentes e exige prioridade positiva', async () => {
  const created = await workOrder();
  await assert.rejects(
    sql.query(`UPDATE "WorkOrder" SET status='CONCLUIDA' WHERE id=$1`, [created.id]),
    {
      code: '23514',
      constraint: 'WorkOrder_concluded_status',
    },
  );
  for (const status of ['ABERTA', 'EM_AVALIACAO', 'EM_MANUTENCAO', 'EM_VISITA_TECNICA'] as const) {
    await assert.rejects(
      sql.query(`UPDATE "WorkOrder" SET status=$1, "concludedAt"=CURRENT_TIMESTAMP WHERE id=$2`, [
        status,
        created.id,
      ]),
      {
        code: '23514',
        constraint: 'WorkOrder_concluded_status',
      },
    );
    assert.equal((await workOrder({ status })).status, status);
  }
  for (const position of [0, -1])
    await assert.rejects(
      sql.query(`UPDATE "WorkOrder" SET "priorityPosition"=$1 WHERE id=$2`, [position, created.id]),
      {
        code: '23514',
        constraint: 'WorkOrder_priority_positive',
      },
    );
  const concluded = await workOrder({
    status: 'CONCLUIDA',
    concludedAt: new Date(),
    assessment: 'Avaliação técnica registrada.',
    conclusion: 'Aparelho reparado e testado.',
  });
  assert.ok(concluded.concludedAt instanceof Date);
});

test('CHECK mantém cliente e telefone juntos e permite remoção dos dois para retenção', async () => {
  const created = await workOrder();
  for (const [name, phone] of [
    [null, '900000000'],
    ['Cliente fictício', null],
    ['', '900000000'],
    ['Cliente fictício', '  '],
  ])
    await assert.rejects(
      sql.query(`UPDATE "WorkOrder" SET "customerName"=$1, "customerPhone"=$2 WHERE id=$3`, [
        name,
        phone,
        created.id,
      ]),
      {
        code: '23514',
        constraint: 'WorkOrder_customer_pair',
      },
    );
  const concluded = await workOrder({
    status: 'CONCLUIDA',
    concludedAt: new Date(),
    conclusion: 'Concluída para testar retenção.',
  });
  const purged = await db.workOrder.update({
    where: { id: concluded.id },
    data: { customerName: null, customerPhone: null, personalDataPurgedAt: new Date() },
  });
  assert.equal(purged.customerName, null);
  assert.equal(purged.customerPhone, null);
  assert.ok(purged.personalDataPurgedAt instanceof Date);
});

test('OS recusa responsáveis de outra organização e organização imutável em INSERT e UPDATE', async () => {
  for (const [openedById, assigneeId] of [
    [foreign.openedBy.id, local.assignee.id],
    [local.openedBy.id, foreign.assignee.id],
  ])
    await assert.rejects(
      sql.query(
        `INSERT INTO "WorkOrder"
      (id, "organizationId", "openedById", "assigneeId", "productType", "productBrand", "productModel", "reportedDefect", "priorityPosition", "updatedAt")
      VALUES ($1,$2,$3,$4,'Televisor','Marca fictícia','Modelo de teste','Não liga ao conectar na tomada.',1,CURRENT_TIMESTAMP)`,
        [randomUUID(), local.organizationId, openedById, assigneeId],
      ),
      { code: '23514', message: 'Organizational reference mismatch' },
    );
  const created = await workOrder();
  for (const [column, value, message] of [
    ['openedById', foreign.openedBy.id, 'Organizational reference mismatch'],
    ['assigneeId', foreign.assignee.id, 'Organizational reference mismatch'],
    ['organizationId', foreign.organizationId, 'Organization is immutable'],
  ])
    await assert.rejects(
      sql.query(`UPDATE "WorkOrder" SET "${column}"=$1 WHERE id=$2`, [value, created.id]),
      { code: '23514', message },
    );
});

test('anexo aceita PDF e WebP, confere mime/tamanho/bytes e limita a um por OS', async () => {
  for (const overrides of [
    {},
    { kind: 'IMAGEM', mime: 'image/webp', data: Buffer.from('RIFFxxxxWEBP'), size: 12 },
    { data: Buffer.alloc(5242880), size: 5242880 },
  ] satisfies Partial<Prisma.WorkOrderAttachmentUncheckedCreateInput>[]) {
    const created = await workOrder();
    await attachment(created.id, overrides);
    const stored = await db.workOrderAttachment.findUniqueOrThrow({
      where: { workOrderId: created.id },
    });
    assert.equal(stored.size, stored.data.length);
    await assert.rejects(attachment(created.id), {
      code: '23505',
      constraint: 'WorkOrderAttachment_workOrderId_key',
    });
  }
  const created = await workOrder();
  for (const [overrides, constraint] of [
    [{ mime: 'image/webp' }, 'WorkOrderAttachment_mime'],
    [{ kind: 'IMAGEM', mime: 'application/pdf' }, 'WorkOrderAttachment_mime'],
    [{ kind: 'IMAGEM', mime: 'image/png' }, 'WorkOrderAttachment_mime'],
    [{ mime: 'text/html' }, 'WorkOrderAttachment_mime'],
    [{ data: Buffer.alloc(0), size: 0 }, 'WorkOrderAttachment_size'],
    [{ data: Buffer.alloc(5242881), size: 5242881 }, 'WorkOrderAttachment_size'],
    [{ size: 8 }, 'WorkOrderAttachment_data_size'],
  ] satisfies [Partial<Prisma.WorkOrderAttachmentUncheckedCreateInput>, string][])
    await assert.rejects(attachment(created.id, overrides), { code: '23514', constraint });
});

test('anexo não cruza organizações em INSERT/UPDATE e pode ser apagado na retenção', async () => {
  const created = await workOrder();
  const other = await workOrder({
    organizationId: foreign.organizationId,
    openedById: foreign.openedBy.id,
    assigneeId: foreign.assignee.id,
  });
  await assert.rejects(attachment(other.id), {
    code: '23514',
    message: 'Organizational reference mismatch',
  });
  await attachment(created.id);
  await assert.rejects(
    sql.query(`UPDATE "WorkOrderAttachment" SET "workOrderId"=$1 WHERE "workOrderId"=$2`, [
      other.id,
      created.id,
    ]),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
  await assert.rejects(
    sql.query(`UPDATE "WorkOrderAttachment" SET "organizationId"=$1 WHERE "workOrderId"=$2`, [
      foreign.organizationId,
      created.id,
    ]),
    { code: '23514', message: 'Organization is immutable' },
  );
  await db.workOrderAttachment.delete({ where: { workOrderId: created.id } });
  assert.ok(await db.workOrder.findUnique({ where: { id: created.id } }));
});

test('eventos preservam etapas e permitem evento de retenção sem ator fictício', async () => {
  const created = await workOrder();
  for (const type of [
    'CRIADA',
    'ETAPA_ALTERADA',
    'ATRIBUIDA',
    'PRIORIDADE_ALTERADA',
    'AVALIACAO_REGISTRADA',
    'CONCLUIDA',
    'DADOS_PESSOAIS_REMOVIDOS',
  ] as const) {
    const event = await db.workOrderEvent.create({
      data: {
        workOrderId: created.id,
        type,
        actorId: type === 'DADOS_PESSOAIS_REMOVIDOS' ? null : local.assignee.id,
        fromStatus: 'EM_MANUTENCAO',
        toStatus: 'CONCLUIDA',
        note: 'Evento técnico de teste.',
      },
    });
    assert.equal(event.type, type);
    assert.equal(event.fromStatus, 'EM_MANUTENCAO');
    assert.equal(event.toStatus, 'CONCLUIDA');
    assert.equal(event.actorId, type === 'DADOS_PESSOAIS_REMOVIDOS' ? null : local.assignee.id);
  }
});

test('evento recusa ator cruzado e mudança para OS de outra organização mesmo sem ator', async () => {
  const created = await workOrder();
  const other = await workOrder({
    organizationId: foreign.organizationId,
    openedById: foreign.openedBy.id,
    assigneeId: foreign.assignee.id,
  });
  await assert.rejects(
    sql.query(
      `INSERT INTO "WorkOrderEvent" (id, "workOrderId", "actorId", type) VALUES ($1,$2,$3,'CRIADA')`,
      [randomUUID(), created.id, foreign.assignee.id],
    ),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
  const event = await db.workOrderEvent.create({
    data: { workOrderId: created.id, actorId: local.assignee.id, type: 'CRIADA' },
  });
  await assert.rejects(
    sql.query(`UPDATE "WorkOrderEvent" SET "actorId"=$1 WHERE id=$2`, [
      foreign.assignee.id,
      event.id,
    ]),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
  await db.workOrderEvent.update({ where: { id: event.id }, data: { actorId: null } });
  await assert.rejects(
    sql.query(`UPDATE "WorkOrderEvent" SET "workOrderId"=$1 WHERE id=$2`, [other.id, event.id]),
    { code: '23514', message: 'Organizational reference mismatch' },
  );
});

test('FKs RESTRICT preservam a OS, os responsáveis, os eventos e a organização', async () => {
  const created = await workOrder();
  await attachment(created.id);
  const event = await db.workOrderEvent.create({
    data: { workOrderId: created.id, actorId: local.assignee.id, type: 'CRIADA' },
  });
  for (const [table, id] of [
    ['WorkOrder', created.id],
    ['User', local.openedBy.id],
    ['User', local.assignee.id],
    ['Organization', local.organizationId],
  ])
    await assert.rejects(sql.query(`DELETE FROM "${table}" WHERE id=$1`, [id]), { code: '23503' });
  assert.ok(await db.workOrderEvent.findUnique({ where: { id: event.id } }));
});
