import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { syntheticCnpj, teamId } from './fixtures';
import { db } from '../src/lib/db';
import { hashPassword } from '../src/lib/auth-service';
import { AppError } from '../src/lib/errors';
import { buildReportModel } from '../src/lib/report-service';
import type { Role } from '../src/generated/prisma/client';

const id = () => randomBytes(8).toString('hex');
const now = new Date('2026-10-01T12:00:00Z');
const allBlocks = {
  periodo: 'personalizado',
  inicio: '2026-09-01',
  fim: '2026-09-30',
  bloco: ['resumo', 'tempos', 'esperas', 'chamados', 'pendencias'],
};
const at = (iso: string) => new Date(iso);

let org: string, otherOrg: string;
let companyId: string, departmentId: string;
let manager: string, tech: string, tech2: string, employee: string;
let tiTeam: string, eletrica: string, otherTeam: string;
let elUser: string, otherUser: string;

const user = async (role: Role, team: string | null, name: string, orgId = org) =>
  (
    await db.user.create({
      data: {
        name,
        username: `rel.${id()}`,
        role,
        organizationId: orgId,
        departmentId,
        primaryCompanyId: companyId,
        passwordHash: await hashPassword('123456'),
        mustChangePassword: false,
        teamId: team,
      },
    })
  ).id;

type Fixture = {
  team?: string;
  assignee?: string | null;
  createdAt: Date;
  resolvedAt?: Date | null;
  status?: 'NOVO' | 'EM_ATENDIMENTO' | 'AGUARDANDO' | 'RESOLVIDO';
  origin?: 'PORTAL' | 'ATENDIMENTO_RAPIDO';
  complexity?: 'BAIXA' | 'MEDIA' | 'ALTA' | 'CRITICA' | null;
  description?: string;
  note?: boolean;
  orgId?: string;
  assumedAt?: Date;
};

// Cria chamado direto no banco com datas controladas; eventos só do que o teste precisa.
async function ticket(f: Fixture) {
  const status = f.status ?? 'RESOLVIDO';
  const created = await db.ticket.create({
    data: {
      organizationId: f.orgId ?? org,
      description: f.description ?? 'Impressora parada na recepção',
      impact: 'BAIXO',
      teamId: f.team ?? tiTeam,
      requesterName: 'Solicitante de teste',
      status,
      origin: f.origin ?? 'PORTAL',
      assigneeId: f.assignee ?? null,
      startedAt: f.assignee ? (f.assumedAt ?? f.createdAt) : null,
      createdAt: f.createdAt,
      resolvedAt: status === 'RESOLVIDO' ? (f.resolvedAt ?? f.createdAt) : null,
      complexity: f.complexity ?? null,
    },
  });
  if (f.assignee)
    await db.ticketEvent.create({
      data: {
        ticketId: created.id,
        type: 'ASSUMIDO',
        actorId: f.assignee,
        targetUserId: f.assignee,
        createdAt: f.assumedAt ?? f.createdAt,
      },
    });
  // Chamados de outra organização não recebem eventos: o ator do evento é desta organização.
  if (status === 'RESOLVIDO' && !f.orgId)
    await db.ticketEvent.create({
      data: {
        ticketId: created.id,
        type: 'RESOLVIDO',
        actorId: f.assignee ?? manager,
        fromStatus: 'EM_ATENDIMENTO',
        toStatus: 'RESOLVIDO',
        note: f.note === false ? null : 'Troca do módulo e teste de conexão',
        createdAt: f.resolvedAt ?? f.createdAt,
      },
    });
  return created;
}

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  org = (await db.organization.create({ data: { name: `Relatório ${id()}` } })).id;
  otherOrg = (await db.organization.create({ data: { name: `Outra ${id()}` } })).id;
  tiTeam = await teamId(org, 'TI');
  eletrica = await teamId(org, 'ELETRICA');
  otherTeam = await teamId(otherOrg, 'TI');
  departmentId = (await db.department.create({ data: { organizationId: org, name: `Rel ${id()}` } })).id;
  companyId = (
    await db.company.create({
      data: { organizationId: org, displayName: `Local ${id()}`, cnpj: syntheticCnpj() },
    })
  ).id;
  manager = await user('GESTOR', null, 'Gestora de teste');
  tech = await user('TI', tiTeam, 'Técnica Ana');
  tech2 = await user('TI', tiTeam, 'Técnico Bruno');
  employee = await user('FUNCIONARIO', null, 'Funcionário de teste');
  elUser = await user('TI', eletrica, 'Técnico Elétrica');
  // Outra organização precisa de departamento, local e técnico próprios (triggers isolam).
  const otherDept = (await db.department.create({ data: { organizationId: otherOrg, name: `Rel ${id()}` } })).id;
  const otherCompany = (
    await db.company.create({
      data: { organizationId: otherOrg, displayName: `Local ${id()}`, cnpj: syntheticCnpj() },
    })
  ).id;
  otherUser = (
    await db.user.create({
      data: {
        name: 'Técnico de outra organização',
        username: `rel.${id()}`,
        role: 'TI',
        organizationId: otherOrg,
        departmentId: otherDept,
        primaryCompanyId: otherCompany,
        passwordHash: await hashPassword('123456'),
        mustChangePassword: false,
        teamId: otherTeam,
      },
    })
  ).id;
});

after(() => db.$disconnect());

test('TI e FUNCIONARIO não geram o relatório', async () => {
  await assert.rejects(
    buildReportModel(tech, allBlocks, now),
    (e) => e instanceof AppError && e.status === 403,
  );
  await assert.rejects(
    buildReportModel(employee, allBlocks, now),
    (e) => e instanceof AppError && e.status === 403,
  );
});

test('equipe de outra organização é recusada sem vazar dados', async () => {
  await assert.rejects(
    buildReportModel(manager, { ...allBlocks, equipe: otherTeam }, now),
    (e) => e instanceof AppError && e.status === 400 && e.message === 'Equipe não encontrada.',
  );
});

test('chamado de outra organização não entra no resumo', async () => {
  await ticket({
    orgId: otherOrg,
    team: otherTeam,
    assignee: otherUser,
    createdAt: at('2026-09-10T12:00:00Z'),
    resolvedAt: at('2026-09-11T12:00:00Z'),
  });
  const model = await buildReportModel(manager, { ...allBlocks, bloco: ['resumo'] }, now);
  assert.equal(model.summary?.resolved, 0);
});

test('resolvido fora do período não entra no resumo', async () => {
  await ticket({
    createdAt: at('2026-08-10T12:00:00Z'),
    resolvedAt: at('2026-08-15T12:00:00Z'),
    assignee: tech,
  });
  const model = await buildReportModel(manager, { ...allBlocks, bloco: ['resumo'] }, now);
  assert.equal(model.summary?.resolved, 0);
});

test('espera que começa antes do período entra só com a parte recortada', async () => {
  const created = await ticket({
    createdAt: at('2026-08-20T12:00:00Z'),
    assignee: tech,
    status: 'EM_ATENDIMENTO',
  });
  // AGUARDANDO em 25/08 e retomada em 05/09; resolução em 10/09. No período vale de 01/09 00:00 Belém até 05/09.
  await db.ticketEvent.create({
    data: {
      ticketId: created.id,
      type: 'AGUARDANDO',
      actorId: tech,
      fromStatus: 'EM_ATENDIMENTO',
      toStatus: 'AGUARDANDO',
      waitingReason: 'PECA',
      note: 'Aguardando a peça',
      createdAt: at('2026-08-25T12:00:00Z'),
    },
  });
  await db.ticketEvent.create({
    data: {
      ticketId: created.id,
      type: 'RETOMADO',
      actorId: tech,
      fromStatus: 'AGUARDANDO',
      toStatus: 'EM_ATENDIMENTO',
      createdAt: at('2026-09-05T12:00:00Z'),
    },
  });
  await db.ticket.update({
    where: { id: created.id },
    data: { status: 'RESOLVIDO', resolvedAt: at('2026-09-10T12:00:00Z') },
  });
  await db.ticketEvent.create({
    data: {
      ticketId: created.id,
      type: 'RESOLVIDO',
      actorId: tech,
      fromStatus: 'EM_ATENDIMENTO',
      toStatus: 'RESOLVIDO',
      note: 'Peça instalada e testada',
      createdAt: at('2026-09-10T12:00:00Z'),
    },
  });
  const model = await buildReportModel(
    manager,
    { ...allBlocks, bloco: ['esperas'], opcao: ['explicacao'] },
    now,
  );
  const wait = model.waits?.find((w) => w.ticket === created.number);
  assert.equal(wait?.seconds, 4 * 86400 + 9 * 3600);
});

test('chamado resolvido sem categoria, complexidade ou nota aparece como indisponível', async () => {
  await ticket({
    createdAt: at('2026-09-12T12:00:00Z'),
    resolvedAt: at('2026-09-13T12:00:00Z'),
    assignee: tech,
    complexity: null,
    note: false,
    description: 'Sem nota',
  });
  const model = await buildReportModel(
    manager,
    { ...allBlocks, bloco: ['chamados'], opcao: ['descricao', 'solucao', 'complexidade'] },
    now,
  );
  const row = model.resolved?.flatMap((g) => g.tickets).find((t) => t.description === 'Sem nota');
  assert.equal(row?.complexity, null);
  assert.equal(row?.solution, null);
  assert.equal(row?.category, null);
});

test('duração inválida não entra na média e tempo sem amostra fica nulo', async () => {
  await ticket({
    createdAt: at('2026-09-20T12:00:00Z'),
    resolvedAt: at('2026-09-19T12:00:00Z'),
    assignee: tech2,
  });
  const model = await buildReportModel(manager, { ...allBlocks, bloco: ['resumo', 'tempos'] }, now);
  const card = model.cards?.find((c) => c.tech === 'Técnico Bruno');
  assert.equal(card?.meanResolution, null);
  const times = model.resolutionTimes?.find((r) => r.tech === 'Técnico Bruno');
  assert.equal(times?.all, null);
});

test('tempo para assumir negativo não entra e fica sem amostra', async () => {
  const late = await user('TI', tiTeam, 'Técnica Atrasada');
  await ticket({
    createdAt: at('2026-09-22T12:00:00Z'),
    resolvedAt: at('2026-09-23T12:00:00Z'),
    assignee: late,
    assumedAt: at('2026-09-21T12:00:00Z'),
  });
  const model = await buildReportModel(manager, { ...allBlocks, bloco: ['tempos'] }, now);
  const row = model.assume?.find((a) => a.tech === 'Técnica Atrasada');
  assert.equal(row?.n, 0);
  assert.equal(row?.mean, null);
});

test('equipe filtra pela equipe atual do chamado', async () => {
  await ticket({
    team: eletrica,
    team: eletrica,
    assignee: elUser,
    createdAt: at('2026-09-14T12:00:00Z'),
    resolvedAt: at('2026-09-15T12:00:00Z'),
  });
  const model = await buildReportModel(
    manager,
    { ...allBlocks, bloco: ['resumo'], equipe: eletrica },
    now,
  );
  assert.equal(model.summary?.resolved, 1);
  assert.equal(model.team, 'Elétrica');
});

test('lista acima do limite é cortada e avisa', async () => {
  const model = await buildReportModel(
    manager,
    { ...allBlocks, bloco: ['chamados'], opcao: ['descricao'] },
    now,
    { maxRows: 2 },
  );
  assert.equal(model.resolved?.flatMap((g) => g.tickets).length, 2);
  assert.ok(model.notices.some((n) => n.startsWith('Lista de chamados cortada')));
});
