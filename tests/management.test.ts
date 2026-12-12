import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { syntheticCnpj, teamId } from './fixtures';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { db } from '../src/lib/db';
import { hashPassword, login, changePassword } from '../src/lib/auth-service';
import { passwordSchema } from '../src/lib/validation';
import {
  createUser,
  resetPassword,
  saveCategory,
  classifyTicket,
  createTicket,
  claimTicket,
  changeStatus,
  confirmResolution,
  rejectResolution,
  getTicket,
  listTickets,
  moveTicketTeam,
  setSupport,
} from '../src/lib/services';
import { overview, teamReport, technicianDetail, exportRows } from '../src/lib/analytics-service';
import { csvCell, csvRow, csvHeader } from '../src/lib/csv';
import { localMidnight, resolvePeriod } from '../src/lib/period';
import type { Role, EventType, TicketStatus, WaitingReason } from '../src/generated/prisma/client';
const now = new Date('2026-09-18T15:00:00Z');
const period = { periodo: 'personalizado', inicio: '2026-09-01', fim: '2026-09-30' };
let admin: string,
  manager: string,
  tech: string,
  tech2: string,
  employee: string,
  departmentId: string,
  primaryCompanyId: string;
const organizationId = APP_ORGANIZATION_ID;
const id = () => randomBytes(8).toString('hex');
let tiTeam: string;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  tiTeam = await teamId(organizationId, 'TI');
  primaryCompanyId = (
    await db.company.create({
      data: {
        organizationId,
        displayName: 'Local de teste ' + randomBytes(4).toString('hex'),
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  departmentId = (await db.department.create({ data: { organizationId, name: `Base ${id()}` } }))
    .id;
  const hash = await hashPassword('123456');
  [admin, manager, tech, tech2, employee] = await Promise.all(
    (['ADMIN', 'GESTOR', 'TI', 'TI', 'FUNCIONARIO'] as Role[]).map(
      async (role) =>
        (
          await db.user.create({
            data: {
              // Technicians sort first: the team report lists only 20 people ordered by name and the
              // shared test database holds many other active technicians by now.
              name: `${role === 'TI' ? 'Aaa' : 'Pessoa'} ${role} ${id()}`,
              username: `test.${id()}`,
              role,
              organizationId,
              primaryCompanyId,
              departmentId,
              passwordHash: hash,
              mustChangePassword: false,
              ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
            },
          })
        ).id,
    ),
  );
});
after(() => db.$disconnect());
async function fixture(options: { transfer?: boolean; support?: boolean; pending?: boolean } = {}) {
  const department = (
    await db.department.create({ data: { organizationId, name: `Operação ${id()}` } })
  ).id;
  const date = (h: number) => new Date(`2026-09-10T${String(h).padStart(2, '0')}:00:00Z`);
  const ticket = await db.ticket.create({
    data: {
      description: 'Atendimento de teste com períodos conhecidos.',
      organizationId,
      teamId: await teamId(organizationId, 'TI'),
      requesterName: 'Pessoa histórica',
      requesterId: employee,
      departmentId: department,
      impact: 'PARCIAL',
      status: options.pending ? 'AGUARDANDO' : 'RESOLVIDO',
      createdAt: date(12),
      startedAt: date(13),
      resolvedAt: options.pending ? null : date(21),
      assigneeId: options.transfer ? tech2 : tech,
      waitingReason: options.pending ? 'FORNECEDOR' : null,
    },
  });
  const events: {
    type: EventType;
    at: number;
    from?: TicketStatus;
    to?: TicketStatus;
    reason?: WaitingReason;
    target?: string;
  }[] = [
    { type: 'CRIADO', at: 12, to: 'NOVO' },
    { type: 'ASSUMIDO', at: 13, from: 'NOVO', to: 'EM_ATENDIMENTO', target: tech },
    { type: 'AGUARDANDO', at: 14, from: 'EM_ATENDIMENTO', to: 'AGUARDANDO', reason: 'USUARIO' },
    { type: 'RETOMADO', at: 16, from: 'AGUARDANDO', to: 'EM_ATENDIMENTO' },
    { type: 'AGUARDANDO', at: 17, from: 'EM_ATENDIMENTO', to: 'AGUARDANDO', reason: 'FORNECEDOR' },
  ];
  if (!options.pending)
    events.push(
      { type: 'RETOMADO', at: 20, from: 'AGUARDANDO', to: 'EM_ATENDIMENTO' },
      { type: 'RESOLVIDO', at: 21, from: 'EM_ATENDIMENTO', to: 'RESOLVIDO' },
    );
  if (options.transfer) events.push({ type: 'RESPONSAVEL_ALTERADO', at: 18, target: tech2 });
  if (options.support)
    events.push(
      { type: 'APOIO_ADICIONADO', at: 14, target: tech2 },
      { type: 'APOIO_REMOVIDO', at: 16, target: tech2 },
    );
  for (const e of events.sort((a, b) => a.at - b.at))
    await db.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        actorId: e.type === 'CRIADO' ? employee : tech,
        type: e.type,
        createdAt: date(e.at),
        fromStatus: e.from,
        toStatus: e.to,
        waitingReason: e.reason,
        targetUserId: e.target,
      },
    });
  return { ticket, filters: { ...period, department }, date };
}
test('política aceita alfanumérico de seis caracteres e PIN numérico; rejeita menos de seis', () => {
  for (const p of ['allan01', 'senha123', '123456', '456789', '12345678'])
    assert.equal(passwordSchema.parse(p), p);
  for (const p of ['12345', 'abc12', '']) assert.equal(passwordSchema.safeParse(p).success, false);
});
test('senha/PIN de seis funciona em criação, reset e troca obrigatória com Argon2', async () => {
  const user = await createUser(admin, {
    name: 'Teste de senha',
    username: `pin.${id()}`,
    primaryCompanyId,
    departmentId,
    role: 'FUNCIONARIO',
    password: '123456',
  });
  assert.equal((await login(user.username, '123456')).mustChangePassword, true);
  await changePassword(user.id, '123456', 'allan01');
  assert.equal((await login(user.username, 'allan01')).mustChangePassword, false);
  await resetPassword(admin, user.id, '456789');
  assert.equal((await login(user.username, '456789')).mustChangePassword, true);
  await assert.rejects(resetPassword(admin, user.id, '12345'));
  await assert.rejects(changePassword(user.id, '456789', '12345'));
});
test('TI atribui categoria e complexidade com eventos; funcionário não classifica', async () => {
  const category = await saveCategory(admin, { name: `Categoria ${id()}`, teamId: tiTeam });
  const ticket = await createTicket(employee, {
    description: 'Preciso configurar uma impressora.',
    impact: 'BAIXO',
    teamId: tiTeam,
  });
  await assert.rejects(
    classifyTicket(employee, ticket.id, { categoryId: category.id, complexity: 'ALTA' }),
    /permissão/,
  );
  await classifyTicket(tech, ticket.id, { categoryId: category.id, complexity: 'ALTA' });
  const result = await getTicket(tech, ticket.id);
  assert.equal(result.categoryId, category.id);
  assert.equal(result.complexity, 'ALTA');
  assert.equal(result.events.at(-2)?.nextCategoryId, category.id);
  assert.equal(result.events.at(-1)?.nextComplexity, 'ALTA');
  await saveCategory(admin, { id: category.id, name: category.name, active: false });
  assert.equal((await getTicket(tech, ticket.id)).category?.active, false);
  const next = await createTicket(employee, {
    description: 'Outra configuração.',
    impact: 'BAIXO',
    teamId: tiTeam,
  });
  await assert.rejects(
    classifyTicket(tech, next.id, { categoryId: category.id, complexity: 'BAIXA' }),
    /ativa/,
  );
  await assert.rejects(saveCategory(tech, { name: 'Categoria indevida' }), /permissão/);
  await assert.rejects(db.category.delete({ where: { id: category.id } }));
});
test('múltiplas esperas são somadas e excluídas do tempo ativo; média e mediana têm amostra explícita', async () => {
  const { filters } = await fixture();
  const data = await overview(manager, filters, now);
  assert.equal(data.summary.opened, 1);
  assert.equal(data.summary.resolved, 1);
  assert.equal(data.summary.response.median, 3600);
  assert.equal(data.summary.total.median, 9 * 3600);
  assert.equal(data.summary.active.median, 3 * 3600);
  assert.equal(data.summary.active.mean, 3 * 3600);
  assert.equal(data.summary.active.count, 1);
  const rows = await exportRows(manager, filters, now);
  assert.equal(rows[0].waiting_seconds, 5 * 3600);
  assert.equal(rows[0].active_seconds, 3 * 3600);
  assert.equal(rows[0].total_seconds, 9 * 3600);
});
test('motivos de espera contam chamados distintos e somam duração sem perder dados', async () => {
  const { filters } = await fixture();
  const data = await overview(manager, filters, now);
  assert.equal(data.waits.find((r) => r.name === 'USUARIO')?.seconds, 7200);
  assert.equal(data.waits.find((r) => r.name === 'FORNECEDOR')?.seconds, 10800);
  assert.equal(data.waits.find((r) => r.name === 'USUARIO')?.count, 1);
});
test('intervalo AGUARDANDO aberto fecha no instante de consulta e não entra nas medianas de resolvidos', async () => {
  const { filters, date } = await fixture({ pending: true });
  const data = await overview(manager, filters, now);
  const rows = await exportRows(manager, filters, now);
  assert.equal(rows[0].waiting_seconds, 7200 + (now.getTime() - date(17).getTime()) / 1000);
  assert.equal(rows[0].active_seconds, 7200);
  assert.equal(data.summary.active.count, 0);
  assert.equal(data.summary.pending, 1);
  assert.equal(data.summary.waiting, 1);
  const oldPeriod = await overview(
    manager,
    { ...filters, inicio: '2026-08-01', fim: '2026-08-31' },
    now,
  );
  assert.equal(oldPeriod.summary.opened, 0);
  assert.equal(oldPeriod.summary.pending, 1);
});
test('apoio removido permanece histórico e não recebe resolução principal', async () => {
  const { filters, ticket } = await fixture({ support: true });
  const team = await teamReport(manager, filters, now);
  const supporter = team.rows.find((t) => t.id === tech2)!;
  const principal = team.rows.find((t) => t.id === tech)!;
  assert.equal(supporter.support, 1);
  assert.equal(supporter.resolved, 0);
  assert.equal(supporter.principal, 0);
  assert.equal(principal.resolved, 1);
  const detail = await technicianDetail(manager, tech2, filters, now);
  assert.equal(detail.tickets[0].id, ticket.id);
  assert.equal(detail.tickets[0].support, true);
  assert.equal(detail.tickets[0].principal, false);
});
test('transferência preserva participações mas credita resolução apenas ao responsável final', async () => {
  const { filters, ticket } = await fixture({ transfer: true });
  const team = await teamReport(manager, filters, now);
  const first = team.rows.find((t) => t.id === tech)!,
    last = team.rows.find((t) => t.id === tech2)!;
  assert.equal(first.principal, 1);
  assert.equal(first.resolved, 0);
  assert.equal(last.principal, 1);
  assert.equal(last.resolved, 1);
  assert.equal(
    await db.ticketEvent.count({ where: { ticketId: ticket.id, type: 'RESPONSAVEL_ALTERADO' } }),
    1,
  );
  await db.user.update({ where: { id: tech2 }, data: { active: false } });
  assert.ok(
    (await teamReport(manager, filters, now)).rows.some((t) => t.id === tech2 && !t.active),
  );
  await db.user.update({ where: { id: tech2 }, data: { active: true } });
});
test('GESTOR e ADMIN consultam indicadores; TI e funcionário não acessam consultas nem exportação', async () => {
  const { filters } = await fixture();
  assert.ok((await overview(admin, filters, now)).summary);
  assert.ok((await overview(manager, filters, now)).summary);
  for (const user of [tech, employee]) {
    await assert.rejects(overview(user, filters, now), /permissão/);
    await assert.rejects(teamReport(user, filters, now), /permissão/);
    await assert.rejects(technicianDetail(user, tech2, filters, now), /permissão/);
    await assert.rejects(exportRows(user, filters, now), /permissão/);
  }
});
test('filtro de datas separa criação de resolução e CSV usa união sem duplicar', async () => {
  const { filters } = await fixture();
  const empty = await overview(
    manager,
    { ...filters, inicio: '2026-09-11', fim: '2026-09-12' },
    now,
  );
  assert.equal(empty.summary.opened, 0);
  assert.equal(empty.summary.resolved, 0);
  assert.equal(
    (await exportRows(manager, { ...filters, inicio: '2026-09-11', fim: '2026-09-12' }, now))
      .length,
    0,
  );
  assert.equal((await exportRows(manager, filters, now)).length, 1);
  const other = await overview(manager, { ...filters, technician: tech2 }, now);
  assert.equal(other.summary.opened, 0);
  assert.equal((await exportRows(manager, { ...filters, technician: tech2 }, now)).length, 0);
});
test('mediana PostgreSQL não é distorcida por um único ciclo muito longo', async () => {
  const { filters, ticket } = await fixture();
  const dept = filters.department;
  for (const hours of [1, 100])
    await db.ticket.create({
      data: {
        description: 'Ciclo para teste de mediana.',
        organizationId,
        teamId: await teamId(organizationId, 'TI'),
        requesterName: 'Pessoa histórica',
        requesterId: employee,
        departmentId: dept,
        assigneeId: tech,
        status: 'RESOLVIDO',
        impact: 'BAIXO',
        createdAt: ticket.createdAt,
        startedAt: ticket.createdAt,
        resolvedAt: new Date(ticket.createdAt.getTime() + hours * 3600000),
      },
    });
  const data = await overview(manager, filters, now);
  assert.equal(data.summary.total.median, 9 * 3600);
  assert.equal(data.summary.total.mean, (110 * 3600) / 3);
  assert.equal(data.summary.incomplete, 2);
  assert.equal(data.summary.active.count, 1);
});
test('Hoje respeita virada do dia no fuso America/Belem, com fim exclusivo', () => {
  const p = resolvePeriod({ periodo: 'hoje' }, new Date('2026-09-18T02:30:00Z'), 'America/Belem');
  assert.equal(p.from, '2026-09-17');
  assert.equal(p.start.toISOString(), '2026-09-17T03:00:00.000Z');
  assert.equal(p.end.toISOString(), '2026-09-18T03:00:00.000Z');
  const prev = resolvePeriod(
    { periodo: 'anterior' },
    new Date('2026-03-01T04:00:00Z'),
    'America/Belem',
  );
  assert.equal(prev.from, '2026-02-01');
  assert.equal(prev.to, '2026-02-28');
  assert.throws(() =>
    resolvePeriod({ periodo: 'personalizado', inicio: '2026-02-30', fim: '2026-03-01' }, now),
  );
});
test('CSV escapa aspas, separadores, quebras e fórmulas; preserva português', async () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('A;B\nC'), '"A;B\nC"');
  assert.ok(csvCell('  +cmd').startsWith('"\''));
  const { filters } = await fixture();
  const rows = await exportRows(manager, filters, now);
  assert.ok(csvRow(rows[0]).includes('Sem categoria'));
});
test('filtros da fila consultam número, descrição e solicitante no servidor', async () => {
  const t = await createTicket(employee, {
    description: `Busca específica ${id()}`,
    impact: 'BLOQUEADO',
    teamId: tiTeam,
  });
  const result = await listTickets(tech, 'todos', 1, { q: `CS-${t.number}`, impact: 'BLOQUEADO' });
  assert.equal(result.total, 1);
  assert.equal(result.tickets[0].id, t.id);
  assert.equal(
    (await listTickets(tech, 'todos', 1, { q: t.description, impact: 'BAIXO' })).total,
    0,
  );
});
test('timeline e comentários são paginados no servidor', async () => {
  const t = await createTicket(employee, {
    description: 'Paginação de auditoria.',
    impact: 'BAIXO',
    teamId: tiTeam,
  });
  await db.ticketEvent.createMany({
    data: Array.from({ length: 35 }, () => ({
      ticketId: t.id,
      actorId: tech,
      type: 'COMENTARIO' as const,
    })),
  });
  const first = await getTicket(employee, t.id);
  assert.equal(first.events.length, 30);
  assert.equal(first._count.events, 36);
  const second = await getTicket(employee, t.id, 2);
  assert.equal(second.events.length, 6);
  assert.equal(second.events[0].type, 'CRIADO');
});

test('datas civis suportam horário de verão histórico sem deslocar o início do dia', () => {
  assert.equal(
    localMidnight('2018-11-04', 'America/Sao_Paulo').toISOString(),
    '2018-11-04T03:00:00.000Z',
  );
  assert.equal(
    localMidnight('2018-11-05', 'America/Sao_Paulo').toISOString(),
    '2018-11-05T02:00:00.000Z',
  );
});
test('espera recortada ao período mantém apenas a interseção e a idade mantém UTC explícito', async () => {
  const { filters, ticket } = await fixture({ pending: true });
  const narrowed = { ...filters, inicio: '2026-09-11', fim: '2026-09-11' };
  const result = await overview(manager, narrowed, now);
  assert.equal(result.waits.length, 1);
  assert.equal(result.waits[0].name, 'FORNECEDOR');
  assert.equal(result.waits[0].seconds, 86400);
  assert.equal(result.oldest[0].createdAt, ticket.createdAt.toISOString());
  assert.equal(result.summary.pending, 1);
  assert.equal(result.summary.opened, 0);
});
test('filtros combinados e paginação CSV por chave não duplicam chamados', async () => {
  const { filters, ticket } = await fixture();
  const category = await saveCategory(admin, { name: `Exportação ${id()}`, teamId: tiTeam });
  await classifyTicket(tech, ticket.id, { categoryId: category.id, complexity: 'CRITICA' });
  const combined = {
    ...filters,
    category: category.id,
    complexity: 'CRITICA',
    status: 'RESOLVIDO',
    technician: tech,
  };
  assert.equal((await overview(manager, combined, now)).summary.resolved, 1);
  const first = await exportRows(manager, combined, now, 0, 1);
  assert.equal(first.length, 1);
  assert.equal((await exportRows(manager, combined, now, first[0].number, 1)).length, 0);
  assert.equal((await exportRows(manager, { ...combined, complexity: 'BAIXA' }, now)).length, 0);
});

test('fluxo real de atendimento gera tempos confiáveis até a resolução', async () => {
  const ticket = await createTicket(employee, {
    description: 'Validar relógios no fluxo real.',
    impact: 'BAIXO',
    teamId: tiTeam,
  });
  await claimTicket(tech, ticket.id);
  await changeStatus(tech, ticket.id, { status: 'AGUARDANDO', waitingReason: 'USUARIO' });
  await changeStatus(tech, ticket.id, { status: 'EM_ATENDIMENTO' });
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  const instant = new Date();
  const result = await exportRows(manager, { periodo: 'hoje', department: departmentId }, instant);
  const row = result.find((r) => r.number === ticket.number)!;
  const detail = await getTicket(tech, ticket.id);
  assert.notEqual(
    row.active_seconds,
    null,
    JSON.stringify({
      created: detail.createdAt,
      resolved: detail.resolvedAt,
      events: detail.events.map((e) => ({
        type: e.type,
        at: e.createdAt,
        from: e.fromStatus,
        to: e.toStatus,
      })),
    }),
  );
  assert.notEqual(row.waiting_seconds, null);
  assert.ok(
    Math.abs(
      row.total_seconds! -
        row.active_seconds! -
        row.waiting_seconds! -
        (row.first_response!.getTime() - row.createdAt.getTime()) / 1000,
    ) < 0.00001,
  );
});

test('evento final registrado depois de resolvedAt não invalida intervalos antigos', async () => {
  const { filters, ticket } = await fixture();
  await db.ticketEvent.updateMany({
    where: { ticketId: ticket.id, type: 'RESOLVIDO' },
    data: { createdAt: new Date(ticket.resolvedAt!.getTime() + 3) },
  });
  const result = await overview(manager, filters, now);
  assert.equal(result.summary.incomplete, 0);
  assert.equal(result.summary.active.median, 10800);
});
test('fila de novos mostra o mais antigo primeiro; demais filas e funcionário, o mais recente', async () => {
  const marker = `Ordem da fila ${id()}`;
  const created = [];
  for (const n of [1, 2, 3])
    created.push(
      await createTicket(employee, {
        description: `${marker} #${n}`,
        impact: 'BAIXO',
        teamId: tiTeam,
      }),
    );
  const ids = created.map((t) => t.id);
  const order = async (user: string, filter: string) =>
    (await listTickets(user, filter, 1, { q: marker })).tickets.map((t) => t.id);
  assert.deepEqual(await order(tech, 'novos'), ids);
  assert.deepEqual(await order(tech, 'todos'), [...ids].reverse());
  // Funcionário não usa filtros nem a fila: vê os próprios chamados, do mais recente ao mais antigo.
  assert.deepEqual(
    (await order(employee, 'novos')).filter((x) => ids.includes(x)),
    [...ids].reverse(),
  );
});
test('categoria pertence a uma equipe e só classifica chamados dessa equipe', async () => {
  const eletrica = await teamId(organizationId, 'ELETRICA');
  const ti = await teamId(organizationId, 'TI');
  const name = `Fiação ${id()}`;
  const electrical = await saveCategory(admin, { name, teamId: eletrica });
  assert.equal(electrical.teamId, eletrica);
  const sameName = await saveCategory(admin, { name, teamId: ti });
  assert.equal(sameName.teamId, ti);
  await assert.rejects(saveCategory(admin, { name }), /Selecione a equipe/);
  await assert.rejects(saveCategory(admin, { name, teamId: eletrica }), /Category_teamId_name/);
  const renamed = await saveCategory(admin, { id: electrical.id, name: `${name} 2`, teamId: ti });
  assert.equal(renamed.teamId, eletrica);
  const ticket = await createTicket(employee, {
    description: 'Computador sem rede.',
    impact: 'BAIXO',
    teamId: ti,
  });
  await assert.rejects(
    classifyTicket(tech, ticket.id, { categoryId: electrical.id, complexity: null }),
    /Selecione uma categoria ativa/,
  );
  await classifyTicket(tech, ticket.id, { categoryId: sameName.id, complexity: null });
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).categoryId,
    sameName.id,
  );
});

async function teamScenario() {
  const eletrica = await teamId(organizationId, 'ELETRICA');
  const department = (
    await db.department.create({ data: { organizationId, name: `Equipes ${id()}` } })
  ).id;
  const hash = await hashPassword('123456');
  const newUser = async (role: Role, team?: string, deptId = departmentId) =>
    (
      await db.user.create({
        data: {
          name: `Pessoa ${role} ${id()}`,
          username: `test.${id()}`,
          role,
          organizationId,
          primaryCompanyId,
          departmentId: deptId,
          passwordHash: hash,
          mustChangePassword: false,
          teamId: team,
        },
      })
    ).id;
  const requester = await newUser('FUNCIONARIO', undefined, department);
  const [electrician, electrician2] = [
    await newUser('TI', eletrica),
    await newUser('TI', eletrica),
  ];
  const open = (teamId: string, text: string) =>
    createTicket(requester, { description: `${text} ${id()}`, impact: 'BAIXO', teamId });
  return { eletrica, department, requester, electrician, electrician2, open };
}
test('filtro de equipe recorta panorama, chamados e CSV pela equipe atual', async () => {
  const { eletrica, department, open } = await teamScenario();
  const [t1, t2] = [await open(tiTeam, 'Rede'), await open(tiTeam, 'Impressora')];
  await open(eletrica, 'Tomada');
  await claimTicket(tech, t1.id);
  await moveTicketTeam(tech, t1.id, eletrica);
  const input = { periodo: 'hoje', department };
  const instant = new Date();
  assert.equal((await overview(manager, { ...input, team: eletrica }, instant)).summary.opened, 2);
  assert.equal((await overview(manager, { ...input, team: tiTeam }, instant)).summary.opened, 1);
  assert.equal((await overview(manager, input, instant)).summary.opened, 3);
  const rows = await exportRows(manager, { ...input, team: eletrica }, instant);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.team === 'Elétrica'));
  assert.ok(!rows.some((r) => r.number === t2.number));
  assert.equal((await exportRows(manager, input, instant)).length, 3);
  assert.equal(
    (await exportRows(manager, { ...input, team: tiTeam }, instant)).map((r) => r.team)[0],
    'TI',
  );
});
test('tela Equipe com filtro lista os técnicos da equipe e os apoios vindos de fora', async () => {
  const { eletrica, department, electrician, electrician2, open } = await teamScenario();
  const ticket = await open(eletrica, 'Quadro de energia');
  await claimTicket(electrician, ticket.id);
  await setSupport(electrician, ticket.id, tech, true);
  const instant = new Date();
  const report = await teamReport(
    manager,
    { periodo: 'hoje', department, team: eletrica },
    instant,
  );
  const ids = report.rows.map((r) => r.id);
  assert.ok(ids.includes(electrician));
  assert.ok(ids.includes(electrician2));
  assert.ok(ids.includes(tech));
  assert.ok(!ids.includes(tech2));
  assert.ok(!ids.includes(admin));
  assert.equal(report.rows.find((r) => r.id === tech)!.support, 1);
});
test('chamado movido e resolvido mantém tempos confiáveis e a primeira resposta da equipe original', async () => {
  const { eletrica, department, electrician, open } = await teamScenario();
  const ticket = await open(tiTeam, 'Ponto de luz');
  await claimTicket(tech, ticket.id);
  await moveTicketTeam(tech, ticket.id, eletrica);
  await claimTicket(electrician, ticket.id);
  await changeStatus(electrician, ticket.id, { status: 'AGUARDANDO', waitingReason: 'USUARIO' });
  await changeStatus(electrician, ticket.id, { status: 'EM_ATENDIMENTO' });
  await changeStatus(electrician, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  const instant = new Date();
  const input = { periodo: 'hoje', department, team: eletrica };
  const [row] = await exportRows(manager, input, instant);
  assert.equal(row.team, 'Elétrica');
  assert.notEqual(row.waiting_seconds, null);
  assert.notEqual(row.active_seconds, null);
  const first = await db.ticketEvent.findFirstOrThrow({
    where: { ticketId: ticket.id, type: 'ASSUMIDO' },
    orderBy: { sequence: 'asc' },
  });
  assert.equal(row.first_response?.getTime(), first.createdAt.getTime());
  assert.equal((await overview(manager, input, instant)).summary.incomplete, 0);
});
test('CSV tem coluna Equipe logo depois do número', () => {
  assert.ok(csvHeader.startsWith('"Número";"Equipe"'));
});
test('mover de equipe encerra a participação principal de quem era o responsável', async () => {
  const { eletrica, department } = await teamScenario();
  const date = (h: number) => new Date(`2026-09-10T${String(h).padStart(2, '0')}:00:00Z`);
  const ticket = await db.ticket.create({
    data: {
      description: 'Chamado movido para outra equipe.',
      organizationId,
      teamId: eletrica,
      requesterName: 'Pessoa histórica',
      requesterId: employee,
      departmentId: department,
      impact: 'PARCIAL',
      status: 'NOVO',
      createdAt: date(12),
    },
  });
  const events = [
    { type: 'CRIADO', at: 12, to: 'NOVO' },
    { type: 'ASSUMIDO', at: 13, from: 'NOVO', to: 'EM_ATENDIMENTO', target: tech },
    { type: 'EQUIPE_ALTERADA', at: 15, from: 'EM_ATENDIMENTO', to: 'NOVO' },
  ] as const;
  for (const e of events)
    await db.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        actorId: tech,
        type: e.type,
        createdAt: date(e.at),
        fromStatus: 'from' in e ? e.from : undefined,
        toStatus: e.to,
        targetUserId: 'target' in e ? e.target : undefined,
      },
    });
  const principal = async (inicio: string, fim: string, team?: string) =>
    (
      await teamReport(
        manager,
        { periodo: 'personalizado', inicio, fim, department, ...(team && { team }) },
        now,
      )
    ).rows.find((r) => r.id === tech)?.principal;
  assert.equal(await principal('2026-09-10', '2026-09-10'), 1);
  assert.equal(await principal('2026-09-11', '2026-09-12'), 0);
  assert.equal(await principal('2026-09-10', '2026-09-10', eletrica), 1);
  assert.equal(await principal('2026-09-11', '2026-09-12', eletrica), undefined);
});

// Reopened tickets (confirmação dupla): built through the services, read through the screens' functions.
async function reopening() {
  const department = (
    await db.department.create({ data: { organizationId, name: `Reaberto ${id()}` } })
  ).id;
  const requester = (
    await db.user.create({
      data: {
        name: `Solicitante ${id()}`,
        username: `reab.${id()}`,
        role: 'FUNCIONARIO',
        organizationId,
        primaryCompanyId,
        departmentId: department,
        passwordHash: await hashPassword('123456'),
        mustChangePassword: false,
      },
    })
  ).id;
  const open = () =>
    createTicket(requester, {
      description: 'Chamado para testar a reabertura.',
      impact: 'BAIXO',
      teamId: tiTeam,
    });
  const filters = { periodo: 'hoje', department };
  const row = async (number: number) =>
    (await exportRows(manager, filters, new Date())).find((r) => r.number === number)!;
  const view = () => overview(manager, filters, new Date());
  const at = async (ticketId: string, type: EventType, nth = 0) =>
    (await db.ticketEvent.findMany({ where: { ticketId, type }, orderBy: { sequence: 'asc' } }))[
      nth
    ].createdAt.getTime();
  return { department, requester, open, row, view, at, filters };
}
test('chamado recusado volta ao backlog com tempos confiáveis e ativo sem a espera do solicitante', async () => {
  const { requester, open, row, view, at } = await reopening();
  const ticket = await open();
  await claimTicket(tech, ticket.id);
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await rejectResolution(requester, ticket.id, 'Continua com defeito.');
  const reopened = await row(ticket.number);
  assert.equal(reopened.status, 'EM_ATENDIMENTO');
  assert.equal(reopened.resolvedAt, null);
  assert.notEqual(reopened.assignee, null);
  assert.notEqual(reopened.waiting_seconds, null);
  assert.notEqual(reopened.active_seconds, null);
  const firstStretch = (await at(ticket.id, 'RESOLVIDO')) - (await at(ticket.id, 'ASSUMIDO'));
  const secondStretchMax = Date.now() - (await at(ticket.id, 'REABERTO'));
  // The second stretch is still open (up to the query instant); the wait for the requester is not counted.
  assert.ok(reopened.active_seconds! * 1000 >= firstStretch);
  assert.ok(reopened.active_seconds! * 1000 <= firstStretch + secondStretchMax + 1);
  const data = await view();
  assert.equal(data.summary.pending, 1);
  assert.equal(data.summary.attending, 1);
  assert.equal(data.summary.resolved, 0);
  assert.equal(data.summary.incomplete, 0);
});
test('chamado resolvido pela segunda vez conta uma resolução, no segundo resolvedAt, com a soma dos dois trechos', async () => {
  const { requester, open, row, view, at, filters } = await reopening();
  const ticket = await open();
  await claimTicket(tech, ticket.id);
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await rejectResolution(requester, ticket.id, 'Continua com defeito.');
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await confirmResolution(requester, ticket.id);
  const saved = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  assert.equal(saved.resolvedAt!.getTime(), await at(ticket.id, 'RESOLVIDO', 1));
  const resolved = await row(ticket.number);
  assert.equal(resolved.resolvedAt!.getTime(), saved.resolvedAt!.getTime());
  assert.equal(resolved.assignee, (await db.user.findUniqueOrThrow({ where: { id: tech } })).name);
  assert.equal(
    resolved.total_seconds,
    (saved.resolvedAt!.getTime() - saved.createdAt.getTime()) / 1000,
  );
  const stretches =
    (await at(ticket.id, 'RESOLVIDO', 0)) -
    (await at(ticket.id, 'ASSUMIDO')) +
    ((await at(ticket.id, 'RESOLVIDO', 1)) - (await at(ticket.id, 'REABERTO')));
  assert.ok(Math.abs(resolved.active_seconds! - stretches / 1000) < 0.001);
  assert.notEqual(resolved.waiting_seconds, null);
  const data = await view();
  assert.equal(data.summary.resolved, 1);
  assert.equal(data.summary.pending, 0);
  assert.equal(data.summary.incomplete, 0);
  assert.equal(data.summary.total.count, 1);
  assert.equal(data.summary.active.count, 1);
  assert.ok(Math.abs(data.summary.active.median! - stretches / 1000) < 0.001);
  // The technician's report credits exactly one resolution to the final assignee.
  const team = await teamReport(manager, { ...filters, technician: tech }, new Date());
  assert.equal(team.rows.find((r) => r.id === tech)?.resolved, 1);
});
test('chamado recusado que volta NOVO fica no backlog como novo e sem o responsável anterior', async () => {
  const { requester, department, open, row, view } = await reopening();
  const gone = (
    await db.user.create({
      data: {
        name: `Aaa Reaberto ${id()}`,
        username: `reab.${id()}`,
        role: 'TI',
        organizationId,
        teamId: tiTeam,
        departmentId: department,
        passwordHash: await hashPassword('123456'),
        mustChangePassword: false,
      },
    })
  ).id;
  const ticket = await open();
  await claimTicket(gone, ticket.id);
  await changeStatus(gone, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await db.user.update({ where: { id: gone }, data: { active: false } });
  await rejectResolution(requester, ticket.id, 'Continua com defeito.');
  const reopened = await row(ticket.number);
  assert.equal(reopened.status, 'NOVO');
  assert.equal(reopened.assignee, null);
  assert.notEqual(reopened.waiting_seconds, null);
  assert.notEqual(reopened.first_response, null);
  const data = await view();
  assert.equal(data.summary.new, 1);
  assert.equal(data.summary.pending, 1);
  assert.equal(data.summary.resolved, 0);
  assert.equal(data.summary.incomplete, 0);
  const team = await teamReport(manager, { periodo: 'hoje', department }, new Date());
  const previous = team.rows.find((r) => r.id === gone);
  // Sorted first and deactivated, so the report lists it (it kept a historical participation) and shows no portfolio.
  assert.ok(previous);
  assert.equal(previous.principal, 1);
  assert.equal(previous.pending, 0);
  assert.equal(previous.attending, 0);
  assert.equal(previous.resolved, 0);
});
test('chamado PENDENTE de confirmação conta como resolvido e fora do backlog', async () => {
  const { open, row, view } = await reopening();
  const ticket = await open();
  await claimTicket(tech, ticket.id);
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).confirmationStatus,
    'PENDENTE',
  );
  const pending = await row(ticket.number);
  assert.equal(pending.status, 'RESOLVIDO');
  assert.notEqual(pending.active_seconds, null);
  const data = await view();
  assert.equal(data.summary.resolved, 1);
  assert.equal(data.summary.pending, 0);
  assert.equal(data.summary.incomplete, 0);
});
test('participação principal termina na resolução: período dentro da espera do solicitante não conta', async () => {
  const { requester, department, open } = await reopening();
  const ticket = await open();
  await claimTicket(tech, ticket.id);
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await rejectResolution(requester, ticket.id, 'Continua com defeito.');
  // Resolved on day 10, rejected on day 15: the wait for the requester is the days in between.
  const day = (d: number, h: number) => new Date(Date.UTC(2026, 8, d, h));
  const shift = (type: EventType, to: Date) =>
    db.ticketEvent.updateMany({ where: { ticketId: ticket.id, type }, data: { createdAt: to } });
  await shift('CRIADO', day(10, 12));
  await shift('ASSUMIDO', day(10, 13));
  await shift('RESOLVIDO', day(10, 14));
  await shift('REABERTO', day(15, 12));
  await db.ticket.update({
    where: { id: ticket.id },
    data: { createdAt: day(10, 12), startedAt: day(10, 13) },
  });
  const principal = async (inicio: string, fim: string) => {
    const report = await teamReport(
      manager,
      { periodo: 'personalizado', inicio, fim, department },
      now,
    );
    const row = report.rows.find((r) => r.id === tech);
    assert.ok(row);
    return row.principal;
  };
  assert.equal(await principal('2026-09-10', '2026-09-10'), 1);
  assert.equal(await principal('2026-09-12', '2026-09-13'), 0);
  assert.equal(await principal('2026-09-16', '2026-09-17'), 1);
});
