import { Prisma } from '../src/generated/prisma/client';
import { overview, teamReport, exportRows } from '../src/lib/analytics-service';
import { createItem, stockOverview } from '../src/lib/stock-service';
import { stockReport, stockExportRows } from '../src/lib/stock-analytics';
import { buildManagementPdf } from '../src/lib/management-pdf';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../src/lib/db';
import {
  enabledTeamFilterSql,
  enabledTeamKeys,
  fleetEnabled,
  teamOptions,
  requireTeam,
} from '../src/lib/teams';
import {
  createTicket,
  createUser,
  getTicket,
  listTickets,
  updateUser,
  moveTicketTeam,
  saveCategory,
} from '../src/lib/services';
import { saveVehicle } from '../src/lib/vehicle-service';
import { stockFixture } from './stock-fixtures';
import { syntheticCnpj, teamId } from './fixtures';
let f: Awaited<ReturnType<typeof stockFixture>>;
let fleet: string, works: string, company: string;
const invalidTeam = { message: 'Selecione a equipe.' };
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  f = await stockFixture();
  fleet = await teamId(f.organizationId, 'FROTA');
  works = await teamId(f.organizationId, 'OBRAS');
  company = (
    await db.company.create({
      data: {
        organizationId: f.organizationId,
        displayName: 'Equipes desligadas',
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: company } });
});
after(() => db.$disconnect());
test('opções padrão são exatamente TI e Elétrica, na ordem canônica', async () => {
  assert.deepEqual(
    (await teamOptions(db, f.organizationId)).map((t) => t.key),
    ['TI', 'ELETRICA'],
  );
});
for (const key of ['FROTA', 'OBRAS'] as const)
  test(`requireTeam recusa ${key}`, async () => {
    await assert.rejects(
      db.$transaction((tx) => requireTeam(tx, f.organizationId, key === 'FROTA' ? fleet : works)),
      invalidTeam,
    );
  });
test('abertura comum recusa id forjado da Frota', async () => {
  await assert.rejects(
    createTicket(f.employee, {
      description: 'Problema informado no portal',
      impact: 'BAIXO',
      teamId: fleet,
    }),
    invalidTeam,
  );
});
test('ADMIN não cria técnico em Obras', async () => {
  const user = await db.user.findUniqueOrThrow({ where: { id: f.tech } });
  await assert.rejects(
    createUser(f.admin, {
      name: 'Técnico de Obras',
      username: `off.${randomUUID().replaceAll('-', '')}`,
      password: process.env.TEST_PASSWORD!,
      departmentId: user.departmentId,
      role: 'TI',
      teamId: works,
    }),
    invalidTeam,
  );
});
test('mover chamado para Frota é recusado e preserva a equipe original', async () => {
  const ticket = await createTicket(f.employee, {
    description: 'Chamado da TI para mover',
    impact: 'BAIXO',
    teamId: f.ti,
  });
  await assert.rejects(moveTicketTeam(f.admin, ticket.id, fleet), invalidTeam);
  assert.equal((await getTicket(f.admin, ticket.id)).teamId, f.ti);
});
test('criar categoria na Frota é recusado', async () => {
  await assert.rejects(
    saveCategory(f.admin, { name: 'Categoria desligada', teamId: fleet }),
    invalidTeam,
  );
});
test('criar veículo é recusado enquanto Frota está desligada', async () => {
  await assert.rejects(saveVehicle(f.admin, { code: 'OFF123', description: 'Veículo desligado' }), {
    message: 'Veículo indisponível.',
  });
  assert.equal(
    await db.vehicle.count({ where: { organizationId: f.organizationId, code: 'OFF123' } }),
    0,
  );
});
test('ADMIN e técnico da Frota ainda leem chamado existente com label Frota', async () => {
  const ticket = await db.ticket.create({
    data: {
      organizationId: f.organizationId,
      teamId: fleet,
      companyId: company,
      requesterId: f.employee,
      openedByUserId: f.employee,
      requesterName: 'Solicitante',
      description: 'Chamado legado da Frota',
      impact: 'BAIXO',
    },
  });
  await db.user.update({ where: { id: f.other }, data: { teamId: fleet } });
  for (const viewer of [f.admin, f.other])
    assert.equal((await getTicket(viewer, ticket.id)).team.name, 'Frota');
});

test('override explícito nos testes habilita as quatro equipes sem alterar process.env', async () => {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_ENV: 'test',
    ENABLED_TEAMS_OVERRIDE: 'OBRAS,FROTA,ELETRICA,TI',
  };
  assert.deepEqual(
    (await teamOptions(db, f.organizationId, env)).map((t) => t.key),
    ['TI', 'ELETRICA', 'FROTA', 'OBRAS'],
  );
  assert.equal(
    (await db.$transaction((tx) => requireTeam(tx, f.organizationId, fleet, env))).key,
    'FROTA',
  );
  assert.deepEqual(
    (await teamOptions(db, f.organizationId)).map((t) => t.key),
    ['TI', 'ELETRICA'],
  );
});
test('produção ignora override de equipes, inclusive no serviço de veículo', async () => {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_ENV: 'production',
    ENABLED_TEAMS_OVERRIDE: 'TI,ELETRICA,FROTA,OBRAS',
  };
  assert.deepEqual(
    (await teamOptions(db, f.organizationId, env)).map((t) => t.key),
    ['TI', 'ELETRICA'],
  );
  await assert.rejects(
    db.$transaction((tx) => requireTeam(tx, f.organizationId, fleet, env)),
    invalidTeam,
  );
  await assert.rejects(
    saveVehicle(f.admin, { code: 'PROD123', description: 'Override proibido' }, env),
    { message: 'Veículo indisponível.' },
  );
});

test('rápido e edição de técnico também recusam equipe desligada', async () => {
  await assert.rejects(
    createTicket(f.admin, {
      quick: true,
      requesterName: 'Pessoa',
      companyId: company,
      description: 'Atendimento rápido desligado',
      impact: 'BAIXO',
      teamId: works,
    }),
    invalidTeam,
  );
  const user = await db.user.findUniqueOrThrow({ where: { id: f.tech } });
  await assert.rejects(
    updateUser(f.admin, user.id, {
      name: user.name,
      username: user.username,
      departmentId: user.departmentId,
      role: 'TI',
      active: true,
      teamId: works,
    }),
    invalidTeam,
  );
});
test('estoque recusa criação em equipe desligada', async () => {
  await assert.rejects(
    createItem(f.admin, {
      kind: 'FERRAMENTA',
      name: 'Ferramenta desligada',
      teamId: works,
      requestId: randomUUID(),
    }),
    invalidTeam,
  );
});
test('filtrar Frota tem o mesmo resultado vazio que equipe desconhecida; leitura sem filtro preserva dados', async () => {
  const ticket = await db.ticket.create({
    data: {
      organizationId: f.organizationId,
      teamId: fleet,
      companyId: company,
      openedByUserId: f.employee,
      requesterName: 'Solicitante histórico',
      description: 'Histórico visível sem filtro',
      impact: 'BAIXO',
    },
  });
  const now = new Date();
  assert.ok(
    (await listTickets(f.admin, 'todos', 1, { q: String(ticket.number) })).tickets.some(
      (t) => t.id === ticket.id,
    ),
  );
  assert.ok((await exportRows(f.admin, {}, now)).some((t) => t.number === ticket.number));
  for (const team of [fleet, 'equipe-inexistente']) {
    assert.equal((await listTickets(f.admin, 'todos', 1, { teamId: team })).total, 0);
    assert.equal((await overview(f.manager, { team }, now)).summary.opened, 0);
    assert.equal((await teamReport(f.manager, { team }, now)).total, 0);
    assert.deepEqual(await exportRows(f.manager, { team }, now), []);
    const pdf = await buildManagementPdf(f.manager, 'panorama', { team }, undefined, { now });
    assert.ok(pdf.sections.length);
  }
});
test('estoque preserva labels históricos no PDF e aplica o bloqueio a filtros e CSV', async () => {
  const item = await db.stockItem.create({
    data: {
      organizationId: f.organizationId,
      teamId: fleet,
      kind: 'MATERIAL',
      unit: 'UNIDADE',
      balance: 1,
      name: `Estoque legado ${randomUUID()}`,
    },
  });
  await db.stockMovement.create({
    data: {
      organizationId: f.organizationId,
      itemId: item.id,
      type: 'USO_AVULSO',
      quantity: 1,
      delta: -1,
      balanceAfter: 1,
      actorId: f.other,
      actorTeamId: fleet,
      itemTeamId: fleet,
    },
  });
  const now = new Date();
  assert.equal(
    (await stockReport(f.manager, { item: item.id }, now)).consumption[0].teamName,
    'Frota',
  );
  for (const team of [fleet, 'equipe-inexistente']) {
    assert.equal((await stockOverview(f.admin, { aba: 'materiais', team })).total, 0);
    for (const key of ['team', 'actorTeam']) {
      const filters = { [key]: team, item: item.id };
      assert.deepEqual((await stockReport(f.manager, filters, now)).consumption, []);
      assert.deepEqual(
        await db.$transaction((tx) => stockExportRows(f.manager, filters, now, 0, 500, tx)),
        [],
      );
    }
  }
  const pdf = await buildManagementPdf(f.manager, 'estoque', { team: fleet }, undefined, { now });
  assert.ok(pdf.filters.includes('Equipe do item: Frota'));
});
test('helper de Frota acompanha a constante e ignora override em produção', () => {
  assert.equal(fleetEnabled(), false);
  assert.equal(
    fleetEnabled({ NODE_ENV: 'test', APP_ENV: 'test', ENABLED_TEAMS_OVERRIDE: 'FROTA' }),
    true,
  );
  assert.equal(
    fleetEnabled({ NODE_ENV: 'test', APP_ENV: 'production', ENABLED_TEAMS_OVERRIDE: 'FROTA' }),
    false,
  );
});

test('Vercel Production ignora override mesmo sem APP_ENV, e treino sem override mantém equipes ocultas', () => {
  assert.deepEqual(
    enabledTeamKeys({
      NODE_ENV: 'test',
      VERCEL_ENV: 'production',
      ENABLED_TEAMS_OVERRIDE: 'TI,ELETRICA,FROTA,OBRAS',
    }),
    ['TI', 'ELETRICA'],
  );
  assert.equal(
    fleetEnabled({ NODE_ENV: 'test', VERCEL_ENV: 'production', ENABLED_TEAMS_OVERRIDE: 'FROTA' }),
    false,
  );
  assert.deepEqual(enabledTeamKeys({ NODE_ENV: 'test' }), ['TI', 'ELETRICA']);
});
test('fragmento SQL compartilhado usa as equipes habilitadas e override vazio fecha sem erro', async () => {
  for (const [env, expected] of [
    [{ NODE_ENV: 'test' }, false],
    [{ NODE_ENV: 'test', ENABLED_TEAMS_OVERRIDE: 'FROTA' }, true],
    [{ NODE_ENV: 'test', ENABLED_TEAMS_OVERRIDE: '' }, false],
    [{ NODE_ENV: 'test', VERCEL_ENV: 'production', ENABLED_TEAMS_OVERRIDE: 'FROTA' }, false],
  ] as const) {
    const rows = await db.$queryRaw<{ allowed: boolean }[]>(
      Prisma.sql`SELECT ${enabledTeamFilterSql(Prisma.sql`${fleet}`, env)} AS allowed`,
    );
    assert.equal(rows[0].allowed, expected);
  }
});
