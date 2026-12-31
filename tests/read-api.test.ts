import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../src/lib/db';
import { overview } from '../src/lib/analytics-service';
import { localMidnight } from '../src/lib/period';
import { APP_TIMEZONE } from '../src/lib/config';
import { changeStatus, claimTicket, confirmResolution, createTicket } from '../src/lib/services';
import type { EventType, Prisma } from '../src/generated/prisma/client';
import { apiFixture, call, type ApiFixture } from './read-api-fixtures';

let f: ApiFixture;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  f = await apiFixture();
});
after(() => db.$disconnect());

async function json(path: string, org: ApiFixture = f, status = 200) {
  const response = await call(path, org.key);
  const body = await response.json();
  assert.equal(response.status, status, `${path} ${JSON.stringify(body)}`);
  return body;
}
type Item = { numero: number };
const numbers = async (query: string, org: ApiFixture = f) =>
  (await json(`chamados${query}`, org)).dados.map((t: Item) => t.numero);
const invalid = { erro: 'Parâmetros inválidos.' };
const notFound = { erro: 'Chamado não encontrado.' };
const attending = (org: ApiFixture, assigneeId = org.tech.id) => ({
  status: 'EM_ATENDIMENTO' as const,
  assigneeId,
  startedAt: new Date(),
});
const event = (
  ticketId: string,
  type: EventType,
  actorId: string,
  extra: Partial<Prisma.TicketEventUncheckedCreateInput> = {},
) => db.ticketEvent.create({ data: { ticketId, type, actorId, ...extra } });

test('nada de outra organização aparece: lista, detalhe, filtros, equipes e indicadores', async () => {
  const mine = await apiFixture();
  const other = await apiFixture();
  const local = await mine.ticket();
  const remote = await other.ticket({ ...attending(other), companyId: other.company.id });
  assert.deepEqual(await numbers('', mine), [local.number]);
  assert.deepEqual(await numbers(`?responsavel=${other.tech.id}`, mine), []);
  assert.deepEqual(await numbers(`?filial=${other.company.id}`, mine), []);
  for (const numero of [remote.number, 2147483646, 2147483648, '99999999999', 'abc', '1.5', '-1'])
    assert.deepEqual(await json(`chamados/${numero}`, mine, 404), notFound);
  assert.deepEqual(await json(`chamados/0${local.number}`, mine, 404), notFound);
  for (const param of ['organizacao', 'organizationId'])
    assert.deepEqual(await json(`chamados?${param}=${other.organizationId}`, mine, 400), invalid);
  const { dados } = await json('equipes', mine);
  const ids = dados.flatMap((t: { tecnicos: { id: string }[] }) => t.tecnicos.map((u) => u.id));
  assert.deepEqual(ids, [mine.tech.id, mine.electrician.id]);
  const indicators = await json('indicadores', mine);
  assert.equal(indicators.resumo.abertos, 1);
  assert.equal(indicators.resumo.emAtendimento, 0);
  assert.deepEqual(
    indicators.maisAntigos.map((t: Item) => t.numero),
    [local.number],
  );
});

test('item da lista traz exatamente os campos permitidos', async () => {
  const org = await apiFixture();
  const createdAt = new Date('2026-03-01T12:00:00.000Z');
  const startedAt = new Date('2026-03-01T13:00:00.000Z');
  const updatedAt = new Date('2026-03-02T09:00:00.000Z');
  const ticket = await org.ticket({
    status: 'AGUARDANDO',
    waitingReason: 'FORNECEDOR',
    assigneeId: org.admin.id,
    companyId: org.company.id,
    unitId: org.unit.id,
    departmentId: org.department.id,
    categoryId: org.category.id,
    complexity: 'ALTA',
    createdAt,
    startedAt,
    updatedAt,
  });
  await db.ticketParticipant.create({
    data: { ticketId: ticket.id, userId: org.electrician.id },
  });
  const bare = await org.ticket();
  const { dados, proximo } = await json('chamados', org);
  assert.equal(proximo, null);
  assert.deepEqual(dados[0], {
    numero: ticket.number,
    status: 'AGUARDANDO',
    origem: 'PORTAL',
    impacto: 'PARCIAL',
    motivoEspera: 'FORNECEDOR',
    equipe: { chave: 'TI', nome: 'TI' },
    filial: { id: org.company.id, nome: 'Filial Centro' },
    unidade: { id: org.unit.id, nome: 'Galpão' },
    setor: 'Financeiro',
    categoria: 'Impressora',
    complexidade: 'ALTA',
    responsavel: { id: org.admin.id, nome: 'Ana Admin' },
    apoios: [
      {
        id: org.electrician.id,
        nome: 'Caio Eletricista',
        equipe: { chave: 'ELETRICA', nome: 'Elétrica' },
      },
    ],
    criadoEm: createdAt.toISOString(),
    iniciadoEm: startedAt.toISOString(),
    resolvidoEm: null,
    atualizadoEm: updatedAt.toISOString(),
    confirmacao: { status: null, prazo: null, confirmadoEm: null },
  });
  const item = dados[1];
  assert.equal(item.numero, bare.number);
  for (const key of [
    'motivoEspera',
    'filial',
    'unidade',
    'setor',
    'categoria',
    'complexidade',
    'responsavel',
  ])
    assert.equal(item[key], null, key);
  assert.deepEqual(item.apoios, []);
});

test('filtros por status, equipe, responsável e filial', async () => {
  const org = await apiFixture();
  const fresh = await org.ticket({ companyId: org.company.id });
  const working = await org.ticket(attending(org));
  const electric = await org.ticket({
    ...attending(org, org.electrician.id),
    teamId: org.teams.eletrica,
    companyId: org.company.id,
  });
  // Frota is hidden: visible without filter, as in the ADMIN queue, never by team filter.
  const fleet = await org.ticket({ teamId: org.teams.frota });
  assert.deepEqual(await numbers('', org), [
    fresh.number,
    working.number,
    electric.number,
    fleet.number,
  ]);
  assert.deepEqual(await numbers('?status=NOVO', org), [fresh.number, fleet.number]);
  assert.deepEqual(await numbers('?status=EM_ATENDIMENTO', org), [working.number, electric.number]);
  assert.deepEqual(await numbers('?status=RESOLVIDO', org), []);
  assert.deepEqual(await numbers('?equipe=TI', org), [fresh.number, working.number]);
  assert.deepEqual(await numbers('?equipe=ELETRICA', org), [electric.number]);
  assert.deepEqual(await numbers('?equipe=FROTA', org), []);
  assert.deepEqual(await numbers(`?responsavel=${org.tech.id}`, org), [working.number]);
  assert.deepEqual(await numbers(`?filial=${org.company.id}`, org), [
    fresh.number,
    electric.number,
  ]);
  assert.deepEqual(
    await numbers(`?filial=${org.company.id}&equipe=ELETRICA&status=EM_ATENDIMENTO`, org),
    [electric.number],
  );
});

test('criado_de e criado_ate são datas no fuso da aplicação, inclusive', async () => {
  const org = await apiFixture();
  const midnight = localMidnight('2026-03-10', APP_TIMEZONE).getTime();
  const before = await org.ticket({ createdAt: new Date(midnight - 1) });
  const at = await org.ticket({ createdAt: new Date(midnight) });
  assert.deepEqual(await numbers('?criado_ate=2026-03-09', org), [before.number]);
  assert.deepEqual(await numbers('?criado_de=2026-03-10', org), [at.number]);
  assert.deepEqual(await numbers('?criado_de=2026-03-09&criado_ate=2026-03-10', org), [
    before.number,
    at.number,
  ]);
  assert.deepEqual(await numbers('?criado_de=2026-03-11', org), []);
});

test('alterado_desde considera o updatedAt e os eventos do chamado', async () => {
  const org = await apiFixture();
  const old = new Date('2026-01-10T12:00:00.000Z');
  const since = '2026-02-01T00:00:00.000Z';
  const stale = await org.ticket({ createdAt: old, updatedAt: old });
  const updated = await org.ticket({ createdAt: old, updatedAt: new Date(since) });
  const onlyEvent = await org.ticket({ createdAt: old, updatedAt: old });
  await event(stale.id, 'CRIADO', org.tech.id, { createdAt: old });
  await event(onlyEvent.id, 'COMENTARIO', org.tech.id, { createdAt: new Date(since) });
  assert.deepEqual(await numbers(`?alterado_desde=${since}`, org), [
    updated.number,
    onlyEvent.number,
  ]);
  // The same instant written with an offset.
  assert.deepEqual(await numbers('?alterado_desde=2026-01-31T21:00:00-03:00', org), [
    updated.number,
    onlyEvent.number,
  ]);
  assert.deepEqual(await numbers('?alterado_desde=2026-02-01T00:00:00.001Z', org), []);
});

test('paginação por número com apos, proximo e limite', async () => {
  const org = await apiFixture();
  await db.ticket.createMany({
    data: Array.from({ length: 101 }, () => ({
      organizationId: org.organizationId,
      teamId: org.teams.ti,
      requesterName: 'Solicitante',
      description: 'Chamado em lote.',
      impact: 'BAIXO' as const,
    })),
  });
  const all = (
    await db.ticket.findMany({
      where: { organizationId: org.organizationId },
      orderBy: { number: 'asc' },
      select: { number: true },
    })
  ).map((t) => t.number);
  const first = await json('chamados', org);
  assert.equal(first.dados.length, 50);
  assert.equal(first.proximo, all[49]);
  const second = await json(`chamados?apos=${first.proximo}&limite=100`, org);
  assert.deepEqual(
    second.dados.map((t: Item) => t.numero),
    all.slice(50),
  );
  assert.equal(second.proximo, null);
  const max = await json('chamados?limite=100', org);
  assert.equal(max.dados.length, 100);
  assert.equal(max.proximo, all[99]);
  const one = await json(`chamados?limite=1&apos=${all[99]}`, org);
  assert.deepEqual(
    one.dados.map((t: Item) => t.numero),
    [all[100]],
  );
  assert.equal(one.proximo, null);
  assert.deepEqual(await json(`chamados?apos=${all[100]}`, org), { dados: [], proximo: null });
});

test('parâmetro inválido, repetido ou desconhecido dá 400', async () => {
  for (const query of [
    'limite=0',
    'limite=101',
    'limite=-1',
    'limite=1.5',
    'limite=abc',
    'limite=',
    'apos=-1',
    'apos=abc',
    'apos=2147483648',
    'status=ABERTO',
    'status=',
    'equipe=NADA',
    'equipe=ti',
    'responsavel=',
    'responsavel=%00',
    'filial=',
    `filial=${'x'.repeat(101)}`,
    'criado_de=10/03/2026',
    'criado_de=2026-02-30',
    'criado_de=0000-01-01',
    'criado_ate=9999-12-31',
    'criado_de=2026-03-11&criado_ate=2026-03-10',
    'alterado_desde=2026-03-10',
    'alterado_desde=2026-03-10T00:00:00',
    'alterado_desde=0000-01-01T00:00:00Z',
    'alterado_desde=ontem',
    'status=NOVO&status=RESOLVIDO',
    'stauts=NOVO',
    'toString=1',
  ])
    assert.deepEqual(await json(`chamados?${query}`, f, 400), invalid, query);
  assert.deepEqual(await json('chamados/1?completo=1', f, 400), invalid);
  for (const query of [
    'periodo=nunca',
    'periodo=toString',
    'periodo=',
    'periodo=personalizado',
    'periodo=personalizado&inicio=2026-01-02&fim=2026-01-01',
    'periodo=personalizado&inicio=2020-01-01&fim=2026-01-01',
    'periodo=personalizado&inicio=2026-02-30&fim=2026-03-01',
    'periodo=personalizado&inicio=0000-01-01&fim=0000-01-02',
    'inicio=2026-01-01&fim=2026-01-02',
    'equipe=NADA',
    'status=NOVO',
    'team=x',
  ])
    assert.deepEqual(await json(`indicadores?${query}`, f, 400), invalid, query);
});

test('detalhe: descrição, relatório pela mesma origem do PDF e linha do tempo', async () => {
  const org = await apiFixture();
  const ticket = await createTicket(org.employee.id, {
    description: 'O computador do caixa não liga.',
    impact: 'BLOQUEADO',
    teamId: org.teams.ti,
  });
  await claimTicket(org.tech.id, ticket.id);
  const open = await json(`chamados/${ticket.number}`, org);
  assert.equal(open.relatorioResolucao, null);
  await changeStatus(org.tech.id, ticket.id, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Fonte substituída e testada.',
  });
  // The confirmation event also ends in RESOLVIDO and carries no note.
  await confirmResolution(org.employee.id, ticket.id);
  await event(ticket.id, 'COMENTARIO', org.tech.id);
  const detail = await json(`chamados/${ticket.number}`, org);
  assert.equal(detail.numero, ticket.number);
  assert.equal(detail.descricao, 'O computador do caixa não liga.');
  assert.equal(detail.relatorioResolucao, 'Fonte substituída e testada.');
  assert.equal(detail.confirmacao.status, 'CONFIRMADA');
  assert.ok(detail.confirmacao.confirmadoEm);
  const tech = { id: org.tech.id, nome: 'Bia Técnica' };
  const times = (
    await db.ticketEvent.findMany({
      where: { ticketId: ticket.id, type: { not: 'COMENTARIO' } },
      orderBy: { sequence: 'asc' },
    })
  ).map((e) => e.createdAt.toISOString());
  assert.deepEqual(
    detail.linhaDoTempo,
    [
      ['CRIADO', null, null, null, 'NOVO'],
      ['ASSUMIDO', tech, tech, 'NOVO', 'EM_ATENDIMENTO'],
      ['COMPLEXIDADE_ALTERADA', tech, null, null, null],
      ['RESOLVIDO', tech, null, 'EM_ATENDIMENTO', 'RESOLVIDO'],
      ['CONFIRMADO', null, null, 'RESOLVIDO', 'RESOLVIDO'],
    ].map(([tipo, ator, alvo, deStatus, paraStatus], i) => ({
      tipo,
      em: times[i],
      ator,
      alvo,
      deStatus,
      paraStatus,
    })),
  );
});

test('relatório é nulo sem resolução vigente ou sem nota', async () => {
  const org = await apiFixture();
  const reopened = await org.ticket(attending(org));
  await event(reopened.id, 'RESOLVIDO', org.tech.id, {
    toStatus: 'RESOLVIDO',
    note: 'Resolução recusada depois.',
  });
  const silent = await org.ticket({
    ...attending(org),
    status: 'RESOLVIDO',
    resolvedAt: new Date(),
  });
  await event(silent.id, 'RESOLVIDO', org.tech.id, { toStatus: 'RESOLVIDO' });
  for (const ticket of [reopened, silent])
    assert.equal((await json(`chamados/${ticket.number}`, org)).relatorioResolucao, null);
});

test('linha do tempo: nome só de TI/ADMIN e nunca de quem abriu ou confirmou', async () => {
  const org = await apiFixture();
  const ticket = await org.ticket({ ...attending(org), openedByUserId: org.tech.id });
  for (const [type, actorId, targetUserId] of [
    ['CRIADO', org.tech.id, null],
    ['APOIO_ADICIONADO', org.employee.id, org.manager.id],
    ['RESPONSAVEL_ALTERADO', org.admin.id, org.tech.id],
    ['REABERTO', org.admin.id, org.tech.id],
  ] as const)
    await event(ticket.id, type, actorId, { targetUserId });
  const { linhaDoTempo } = await json(`chamados/${ticket.number}`, org);
  const admin = { id: org.admin.id, nome: 'Ana Admin' };
  const tech = { id: org.tech.id, nome: 'Bia Técnica' };
  assert.deepEqual(
    linhaDoTempo.map((e: { ator: unknown; alvo: unknown }) => [e.ator, e.alvo]),
    [
      [null, null],
      [null, null],
      [admin, tech],
      [null, tech],
    ],
  );
});

test('eventos automáticos de confirmação saem sem autor', async () => {
  const org = await apiFixture();
  const ticket = await org.ticket(attending(org));
  // The scheduled routine records the assignee as actor only because the column is required.
  for (const type of ['CONFIRMADO_AUTOMATICO', 'CONFIRMACAO_LEMBRETE'] as const)
    await event(ticket.id, type, org.tech.id);
  const { linhaDoTempo } = await json(`chamados/${ticket.number}`, org);
  assert.deepEqual(
    linhaDoTempo.map((e: { tipo: string; ator: unknown }) => [e.tipo, e.ator]),
    [
      ['CONFIRMADO_AUTOMATICO', null],
      ['CONFIRMACAO_LEMBRETE', null],
    ],
  );
});

test('o relatório continua depois do fechamento automático', async () => {
  const org = await apiFixture();
  const ticket = await org.ticket({
    ...attending(org),
    status: 'RESOLVIDO',
    resolvedAt: new Date(),
  });
  await event(ticket.id, 'RESOLVIDO', org.tech.id, {
    toStatus: 'RESOLVIDO',
    note: 'Cabo de rede trocado.',
  });
  await event(ticket.id, 'CONFIRMADO_AUTOMATICO', org.tech.id, { toStatus: 'RESOLVIDO' });
  const detail = await json(`chamados/${ticket.number}`, org);
  assert.equal(detail.relatorioResolucao, 'Cabo de rede trocado.');
});

test('confirmação sai sem autor mesmo quando quem confirmou é ADMIN', async () => {
  const org = await apiFixture();
  const ticket = await org.ticket(attending(org));
  await event(ticket.id, 'CONFIRMADO', org.admin.id);
  const { linhaDoTempo } = await json(`chamados/${ticket.number}`, org);
  assert.equal(linhaDoTempo[0].tipo, 'CONFIRMADO');
  assert.equal(linhaDoTempo[0].ator, null);
});

test('equipes habilitadas com técnicos TI ativos', async () => {
  const org = await apiFixture();
  await org.user('TI', 'Técnico inativo', { active: false });
  await org.user('TI', 'Técnico de Frota', { teamId: org.teams.frota });
  const second = await org.user('TI', 'Aline Técnica');
  assert.deepEqual(await json('equipes', org), {
    dados: [
      {
        chave: 'TI',
        nome: 'TI',
        tecnicos: [
          { id: second.id, nome: 'Aline Técnica' },
          { id: org.tech.id, nome: 'Bia Técnica' },
        ],
      },
      {
        chave: 'ELETRICA',
        nome: 'Elétrica',
        tecnicos: [{ id: org.electrician.id, nome: 'Caio Eletricista' }],
      },
    ],
  });
  await db.team.update({ where: { id: org.teams.eletrica }, data: { active: false } });
  assert.deepEqual(
    (await json('equipes', org)).dados.map((t: { chave: string }) => t.chave),
    ['TI'],
  );
});

test('indicadores são os mesmos números da visão geral da Gestão, com período e equipe', async () => {
  const org = await apiFixture();
  const at = (time: string) => new Date(`2026-03-10T${time}:00.000Z`);
  const ticket = await org.ticket({
    status: 'RESOLVIDO',
    assigneeId: org.tech.id,
    companyId: org.company.id,
    unitId: org.unit.id,
    departmentId: org.department.id,
    categoryId: org.category.id,
    complexity: 'MEDIA',
    createdAt: at('12:00'),
    startedAt: at('13:00'),
    resolvedAt: at('16:00'),
  });
  for (const [type, time, fromStatus, toStatus, waitingReason] of [
    ['CRIADO', '12:00', null, 'NOVO', null],
    ['ASSUMIDO', '13:00', 'NOVO', 'EM_ATENDIMENTO', null],
    ['AGUARDANDO', '14:00', 'EM_ATENDIMENTO', 'AGUARDANDO', 'PECA'],
    ['RETOMADO', '15:00', 'AGUARDANDO', 'EM_ATENDIMENTO', null],
    ['RESOLVIDO', '16:00', 'EM_ATENDIMENTO', 'RESOLVIDO', null],
  ] as const)
    await event(ticket.id, type, org.tech.id, {
      createdAt: at(time),
      fromStatus,
      toStatus,
      waitingReason,
    });
  const electric = await org.ticket({
    teamId: org.teams.eletrica,
    createdAt: at('12:00'),
  });
  const filters = { periodo: 'personalizado', inicio: '2026-03-01', fim: '2026-03-31' };
  const query = new URLSearchParams(filters).toString();
  const body = await json(`indicadores?${query}`, org);
  const screen = await overview(org.manager.id, filters);
  assert.deepEqual(body.periodo, {
    chave: 'personalizado',
    inicio: '2026-03-01',
    fim: '2026-03-31',
    fuso: APP_TIMEZONE,
    agrupamento: 'day',
  });
  assert.equal(body.equipe, null);
  const time = (t: { mean: number | null; median: number | null; count: number }) => ({
    media: t.mean,
    mediana: t.median,
    amostra: t.count,
  });
  const s = screen.summary;
  assert.deepEqual(body.resumo, {
    abertos: s.opened,
    resolvidos: s.resolved,
    pendentes: s.pending,
    novos: s.new,
    emAtendimento: s.attending,
    aguardando: s.waiting,
    historicoIncompleto: s.incomplete,
    primeiraResposta: time(s.response),
    ateResolucao: time(s.total),
    cicloAtivo: time(s.active),
  });
  assert.deepEqual(body.resumo.cicloAtivo, { media: 7200, mediana: 7200, amostra: 1 });
  assert.deepEqual(
    body.serie,
    screen.series.map((p) => ({ inicio: p.bucket, abertos: p.opened, resolvidos: p.resolved })),
  );
  assert.deepEqual(
    body.porFilial.map((c: { id: string | null; quantidade: number }) => [c.id, c.quantidade]),
    screen.companies.map((c) => [c.id === 'none' ? null : c.id, c.count]),
  );
  assert.deepEqual(body.porUnidade.length, screen.units.length);
  assert.deepEqual(
    body.porSetor,
    screen.departments.map((d) => ({ nome: d.name, quantidade: d.count })),
  );
  assert.deepEqual(
    body.porCategoria.find((c: { nome: string }) => c.nome === 'Impressora'),
    {
      id: org.category.id,
      nome: 'Impressora',
      quantidade: 1,
      segundosAtivos: 7200,
      medianaSegundosAtivos: 7200,
    },
  );
  assert.deepEqual(
    body.porComplexidade,
    screen.complexities.map((c) => ({ nome: c.name, quantidade: c.count })),
  );
  assert.deepEqual(body.esperas, [{ motivo: 'PECA', quantidade: 1, segundos: 3600 }]);
  assert.deepEqual(body.backlogPorIdade, [{ nome: 'Mais de 15 dias', quantidade: 1 }]);
  assert.deepEqual(
    { ...body.maisAntigos[0], idadeSegundos: 0 },
    {
      numero: electric.number,
      status: 'NOVO',
      equipe: 'Elétrica',
      filial: null,
      unidade: null,
      setor: 'Sem setor',
      categoria: null,
      complexidade: null,
      criadoEm: '2026-03-10T12:00:00.000Z',
      idadeSegundos: 0,
    },
  );

  const byTeam = await json(`indicadores?${query}&equipe=ELETRICA`, org);
  assert.equal(byTeam.equipe, 'ELETRICA');
  assert.equal(byTeam.resumo.abertos, 1);
  assert.equal(byTeam.resumo.resolvidos, 0);
  assert.equal((await json(`indicadores?${query}&equipe=FROTA`, org)).resumo.abertos, 0);
  const april = 'periodo=personalizado&inicio=2026-04-01&fim=2026-04-30';
  assert.equal((await json(`indicadores?${april}`, org)).resumo.abertos, 0);
  assert.equal((await json('indicadores', org)).periodo.chave, '30dias');
});

test('indicador sem histórico sai null, nunca zero', async () => {
  const org = await apiFixture();
  const none = { media: null, mediana: null, amostra: 0 };
  const empty = await json('indicadores', org);
  assert.deepEqual(empty.resumo.primeiraResposta, none);
  assert.deepEqual(empty.resumo.ateResolucao, none);
  assert.deepEqual(empty.resumo.cicloAtivo, none);
  // Resolved without events: total time comes from the columns, the cycle stays unavailable.
  await org.ticket({
    ...attending(org),
    status: 'RESOLVIDO',
    resolvedAt: new Date(),
    categoryId: org.category.id,
  });
  const partial = await json('indicadores', org);
  assert.equal(partial.resumo.historicoIncompleto, 1);
  assert.deepEqual(partial.resumo.primeiraResposta, none);
  assert.deepEqual(partial.resumo.cicloAtivo, none);
  assert.equal(partial.porCategoria[0].segundosAtivos, null);
  assert.equal(partial.porCategoria[0].medianaSegundosAtivos, null);
});
