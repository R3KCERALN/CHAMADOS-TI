import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { db } from '../src/lib/db';
import { hashPassword } from '../src/lib/auth-service';
import { AppError } from '../src/lib/errors';
import { listTicketHistory } from '../src/lib/ticket-history';
import { syntheticCnpj, teamId } from './fixtures';
import type { Role, TicketStatus } from '../src/generated/prisma/client';

const token = () => randomBytes(6).toString('hex');
const period = { periodo: 'personalizado', inicio: '2026-12-01', fim: '2026-12-31' };
const at = (date: string) => new Date(date);
let organizationId: string, otherOrg: string, companyId: string, departmentId: string;
let ti: string, eletrica: string, categoryId: string, passwordHash: string;
let admin: string, tech: string, principal: string, employee: string, manager: string;
let own: string, current: string, removedAfter: string, removedBefore: string, unrelated: string;
let sameTeam: string, both: string, foreignTicket: string, foreignTech: string;

async function user(role: Role, team: string | null = null) {
  return (
    await db.user.create({
      data: {
        organizationId,
        departmentId,
        primaryCompanyId: companyId,
        name: `Pessoa ${role}`,
        username: `hist.${token()}`,
        role,
        teamId: team,
        passwordHash,
        mustChangePassword: false,
      },
    })
  ).id;
}

async function ticket(
  assigneeId: string,
  options: {
    teamId?: string;
    status?: TicketStatus;
    resolvedAt?: Date;
    createdAt?: Date;
  } = {},
) {
  return db.ticket.create({
    data: {
      organizationId,
      teamId: options.teamId ?? eletrica,
      assigneeId,
      companyId,
      departmentId,
      categoryId: (options.teamId ?? eletrica) === eletrica ? categoryId : null,
      requesterId: employee,
      requesterName: 'Nome privado do solicitante',
      openedByUserId: employee,
      description: 'Descrição do atendimento. '.repeat(20),
      impact: 'BAIXO',
      status: options.status ?? 'RESOLVIDO',
      createdAt: options.createdAt ?? at('2026-01-01T12:00:00Z'),
      startedAt: options.createdAt ?? at('2026-01-01T12:00:00Z'),
      resolvedAt:
        !options.status || options.status === 'RESOLVIDO'
          ? (options.resolvedAt ?? at('2026-12-20T12:00:00Z'))
          : null,
    },
  });
}

async function support(ticketId: string, active: boolean, removedAt = '2026-12-21T12:00:00Z') {
  await db.ticketEvent.create({
    data: {
      ticketId,
      actorId: principal,
      type: 'APOIO_ADICIONADO',
      targetUserId: tech,
      createdAt: at('2026-12-10T12:00:00Z'),
      note: 'Nota privada do evento',
    },
  });
  if (active) await db.ticketParticipant.create({ data: { ticketId, userId: tech } });
  else
    await db.ticketEvent.create({
      data: {
        ticketId,
        actorId: principal,
        type: 'APOIO_REMOVIDO',
        targetUserId: tech,
        createdAt: at(removedAt),
      },
    });
}

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  organizationId = (await db.organization.create({ data: { name: `Histórico ${token()}` } })).id;
  otherOrg = (await db.organization.create({ data: { name: `Outra ${token()}` } })).id;
  ti = await teamId(organizationId, 'TI');
  eletrica = await teamId(organizationId, 'ELETRICA');
  departmentId = (await db.department.create({ data: { organizationId, name: `Hist ${token()}` } }))
    .id;
  companyId = (
    await db.company.create({
      data: {
        organizationId,
        displayName: 'Filial de teste',
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  categoryId = (
    await db.category.create({
      data: {
        organizationId,
        teamId: eletrica,
        name: 'Categoria de teste',
      },
    })
  ).id;
  passwordHash = await hashPassword('123456');
  admin = await user('ADMIN');
  tech = await user('TI', ti);
  principal = await user('TI', eletrica);
  employee = await user('FUNCIONARIO');
  manager = await user('GESTOR');
  own = (await ticket(tech, { teamId: ti })).id;
  // Participação atual sem evento legado também deve entrar no histórico.
  current = (await ticket(principal)).id;
  await db.ticketParticipant.create({ data: { ticketId: current, userId: tech } });
  removedAfter = (await ticket(principal)).id;
  await support(removedAfter, false);
  removedBefore = (await ticket(principal)).id;
  await support(removedBefore, false, '2026-12-11T12:00:00Z');
  unrelated = (await ticket(principal)).id;
  // Visibilidade coletiva da equipe não deve transformar o histórico em uma fila da equipe.
  await ticket(await user('TI', ti), { teamId: ti });
  sameTeam = (await ticket(tech, { teamId: ti })).id;
  await db.ticket.update({ where: { id: sameTeam }, data: { assigneeId: await user('TI', ti) } });
  await support(sameTeam, false);
  both = (await ticket(tech, { teamId: ti })).id;
  await support(both, true);
  // Ter sido responsável antes de uma transferência não equivale a resolver o chamado.
  await db.ticketEvent.create({
    data: {
      ticketId: unrelated,
      actorId: tech,
      type: 'ASSUMIDO',
      targetUserId: tech,
    },
  });
  // TicketParticipant e eventos não podem ultrapassar a fronteira de organização.
  foreignTech = (
    await db.user.create({
      data: {
        organizationId: otherOrg,
        teamId: await teamId(otherOrg, 'TI'),
        role: 'TI',
        departmentId: (
          await db.department.create({ data: { organizationId: otherOrg, name: 'Outro setor' } })
        ).id,
        name: 'Outro técnico',
        username: `hist.${token()}`,
        passwordHash,
        mustChangePassword: false,
      },
    })
  ).id;
  foreignTicket = (
    await db.ticket.create({
      data: {
        organizationId: otherOrg,
        teamId: await teamId(otherOrg, 'TI'),
        assigneeId: foreignTech,
        description: 'Registro de outra organização',
        requesterName: 'Outro solicitante',
        impact: 'BAIXO',
        status: 'RESOLVIDO',
        startedAt: at('2026-01-01T12:00:00Z'),
        resolvedAt: at('2026-12-20T12:00:00Z'),
      },
    })
  ).id;
});
after(() => db.$disconnect());

test('TI recebe somente resoluções próprias, apoio atual e apoio histórico, sem duplicatas', async () => {
  const result = await listTicketHistory(tech, period);
  assert.equal(result.page, 1);
  assert.equal(result.total, 6);
  assert.deepEqual(
    new Set(result.items.map((item) => item.id)),
    new Set([own, current, removedAfter, removedBefore, sameTeam, both]),
  );
  const byId = new Map(result.items.map((item) => [item.id, item]));
  assert.equal(byId.get(own)!.role, 'RESPONSAVEL');
  assert.equal(byId.get(both)!.role, 'RESPONSAVEL');
  for (const id of [current, removedAfter, removedBefore, sameTeam])
    assert.equal(byId.get(id)!.role, 'APOIO');
  assert.equal(byId.get(current)!.canOpen, true);
  assert.equal(byId.get(own)!.canOpen, true);
  assert.equal(byId.get(removedAfter)!.canOpen, false);
  assert.equal(byId.get(removedBefore)!.canOpen, false);
  assert.equal(byId.get(sameTeam)!.canOpen, true);
  assert.ok(!byId.has(unrelated));
});

test('apoio removido recebe só dados básicos resumidos, sem solicitante, notas ou relações privadas', async () => {
  const { items } = await listTicketHistory(tech, period);
  const item = items.find((row) => row.id === removedAfter)!;
  const original = await db.ticket.findUniqueOrThrow({ where: { id: removedAfter } });
  assert.deepEqual(item, {
    id: removedAfter,
    number: original.number,
    description: original.description.slice(0, 200) + '…',
    category: { id: categoryId, name: 'Categoria de teste' },
    resolvedAt: at('2026-12-20T12:00:00Z'),
    assignee: null,
    role: 'APOIO',
    canOpen: false,
  });
  assert.ok(
    items.every(
      (row) => !('requesterName' in row) && !('waitingNote' in row) && !('events' in row),
    ),
  );
});

test('ADMIN filtra responsável, apoio atual e removido; TI não pode selecionar outro histórico', async () => {
  const all = await listTicketHistory(admin, { ...period, organizationId: otherOrg });
  assert.ok(all.items.some((item) => item.id === unrelated));
  assert.ok(!all.items.some((item) => item.id === foreignTicket));
  assert.ok(all.items.every((item) => item.canOpen));
  const filtered = await listTicketHistory(admin, { ...period, technician: tech });
  assert.equal(filtered.total, 6);
  assert.equal(filtered.items.find((item) => item.id === removedBefore)!.role, 'APOIO');
  assert.equal(filtered.items.find((item) => item.id === own)!.role, 'RESPONSAVEL');
  const personal = await listTicketHistory(tech, { ...period, technician: principal });
  assert.deepEqual(
    personal.items.map((item) => item.id),
    filtered.items.map((item) => item.id),
  );
  await assert.rejects(
    listTicketHistory(admin, { ...period, technician: foreignTech }),
    (error) => error instanceof AppError && error.status === 404,
  );
});

for (const role of ['GESTOR', 'FUNCIONARIO'] as const) {
  test(`${role} recebe 404 no histórico operacional`, async () => {
    await assert.rejects(
      listTicketHistory(role === 'GESTOR' ? manager : employee, period),
      (error) => error instanceof AppError && error.status === 404,
    );
  });
}

test('ator é relido: conta desativada ou organização inativa perde o acesso', async () => {
  const disabled = await user('TI', ti);
  await db.user.update({ where: { id: disabled }, data: { active: false } });
  await assert.rejects(
    listTicketHistory(disabled, period),
    (e) => e instanceof AppError && e.status === 401,
  );
  await db.organization.update({ where: { id: otherOrg }, data: { active: false } });
  try {
    await assert.rejects(
      listTicketHistory(foreignTech, period),
      (e) => e instanceof AppError && e.status === 401,
    );
  } finally {
    await db.organization.update({ where: { id: otherOrg }, data: { active: true } });
  }
});

test('hoje, 30 dias e personalizado usam resolvedAt com início inclusivo e fim exclusivo', async (t) => {
  const datedTech = await user('TI', ti);
  const beforeStart = await ticket(datedTech, {
    teamId: ti,
    resolvedAt: at('2026-11-27T02:59:59.999Z'),
  });
  const start = await ticket(datedTech, { teamId: ti, resolvedAt: at('2026-11-27T03:00:00Z') });
  const yesterday = await ticket(datedTech, {
    teamId: ti,
    resolvedAt: at('2026-12-26T02:59:59.999Z'),
  });
  const today = await ticket(datedTech, { teamId: ti, resolvedAt: at('2026-12-26T03:00:00Z') });
  // Criado hoje, mas resolvido fora do período: não pode entrar por createdAt.
  const end = await ticket(datedTech, {
    teamId: ti,
    createdAt: at('2026-12-26T04:00:00Z'),
    resolvedAt: at('2026-12-27T03:00:00Z'),
  });
  const open = await ticket(datedTech, {
    teamId: ti,
    status: 'EM_ATENDIMENTO',
  });
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-26T12:00:00Z') });
  const daily = await listTicketHistory(datedTech, { periodo: 'hoje' });
  assert.deepEqual(
    daily.items.map((item) => item.id),
    [today.id],
  );
  const monthly = await listTicketHistory(datedTech, { periodo: '30dias' });
  assert.equal(monthly.total, 3);
  assert.ok(monthly.items.some((item) => item.id === start.id));
  assert.ok(monthly.items.some((item) => item.id === yesterday.id));
  assert.ok(!monthly.items.some((item) => [beforeStart.id, end.id, open.id].includes(item.id)));
  const custom = await listTicketHistory(datedTech, {
    periodo: 'personalizado',
    inicio: '2026-12-26',
    fim: '2026-12-26',
  });
  assert.deepEqual(
    custom.items.map((item) => item.id),
    [today.id],
  );
});

test('período inválido, data impossível, intervalo invertido e mais de cinco anos são recusados', async () => {
  for (const input of [
    { periodo: 'inexistente' },
    { periodo: 'personalizado', inicio: '2026-02-30', fim: '2026-03-01' },
    { periodo: 'personalizado', inicio: '2026-12-20', fim: '2026-12-01' },
    { periodo: 'personalizado', inicio: '2020-01-01', fim: '2026-12-01' },
    { periodo: 'personalizado', inicio: '', fim: '' },
  ])
    await assert.rejects(
      listTicketHistory(tech, input),
      (error) => error instanceof AppError && error.status === 400,
    );
});

test('paginação tem 20 linhas, ordem decrescente estável e normaliza página inválida', async () => {
  const pagedTech = await user('TI', ti);
  const ids: string[] = [];
  for (let day = 1; day <= 21; day++)
    ids.push(
      (
        await ticket(pagedTech, {
          teamId: ti,
          resolvedAt: at(`2026-12-${String(day).padStart(2, '0')}T12:00:00Z`),
        })
      ).id,
    );
  const first = await listTicketHistory(pagedTech, { ...period, page: '0' });
  assert.equal(first.page, 1);
  assert.equal(first.total, 21);
  assert.deepEqual(
    first.items.map((item) => item.id),
    ids.slice(1).reverse(),
  );
  const second = await listTicketHistory(pagedTech, { ...period, page: '2' });
  assert.equal(second.page, 2);
  assert.equal(second.total, 21);
  assert.deepEqual(
    second.items.map((item) => item.id),
    [ids[0]],
  );
  assert.equal((await listTicketHistory(pagedTech, { ...period, page: 'inválida' })).page, 1);
  assert.equal((await listTicketHistory(pagedTech, { ...period, page: '3' })).items.length, 0);
});
