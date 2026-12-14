import { createTicket, moveTicketTeam, saveVehicle } from './fleet-enabled';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';
import {
  normalizeVehicleCode,
  vehicleLabel,
  vehicleOptions,
  adminVehicles,
} from '../src/lib/vehicle-service';
import { claimTicket, changeStatus, getTicket, setTicketVehicle } from '../src/lib/services';
import type { Role } from '../src/generated/prisma/client';
const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
let admin: string,
  manager: string,
  tech: string,
  fleetTech: string,
  employee: string,
  foreignAdmin: string,
  foreignOrg: string,
  foreignCompany: string,
  companyId: string;
// Codes are unique per organization, so each test run draws its own letters.
const run = randomBytes(3).toString('hex').toUpperCase();
const codeOf = (suffix: string) => `${run}${suffix}`;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  const passwordHash = await hashPassword('123456');
  const departmentId = (
    await db.department.create({ data: { organizationId, name: 'Veículos ' + token() } })
  ).id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  const make = async (role: Role) =>
    (
      await db.user.create({
        data: {
          organizationId,
          departmentId,
          primaryCompanyId: role === 'FUNCIONARIO' ? companyId : null,
          role,
          name: 'Pessoa ' + role,
          username: 'veic.' + token(),
          passwordHash,
          mustChangePassword: false,
          ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
        },
      })
    ).id;
  [admin, tech, employee, manager] = await Promise.all(
    (['ADMIN', 'TI', 'FUNCIONARIO', 'GESTOR'] as Role[]).map(make),
  );
  fleetTech = (
    await db.user.create({
      data: {
        organizationId,
        departmentId,
        role: 'TI',
        name: 'Técnico Frota',
        username: 'veic.frota.' + token(),
        passwordHash,
        mustChangePassword: false,
        teamId: await teamId(organizationId, 'FROTA'),
      },
    })
  ).id;
  foreignOrg = (await db.organization.create({ data: { name: 'Frota externa ' + token() } })).id;
  const foreignDepartment = (
    await db.department.create({ data: { organizationId: foreignOrg, name: 'Setor externo' } })
  ).id;
  foreignCompany = (
    await db.company.create({
      data: { organizationId: foreignOrg, displayName: 'Filial externa', cnpj: syntheticCnpj() },
    })
  ).id;
  foreignAdmin = (
    await db.user.create({
      data: {
        organizationId: foreignOrg,
        departmentId: foreignDepartment,
        role: 'ADMIN',
        name: 'Admin externo',
        username: 'veic.ext.' + token(),
        passwordHash,
        mustChangePassword: false,
      },
    })
  ).id;
});
after(() => db.$disconnect());

test('normalizeVehicleCode keeps only upper-case letters and digits', () => {
  assert.equal(normalizeVehicleCode(' abc-1d.23 '), 'ABC1D23');
  assert.equal(normalizeVehicleCode('emp-03'), 'EMP03');
  for (const bad of ['A', 'ABCDEFGHIJK', 'ÇAB12', '--', ''])
    assert.throws(
      () => normalizeVehicleCode(bad),
      (e: Error) => e.message === 'Use de 2 a 10 letras ou números.',
      bad,
    );
});
test('vehicleLabel shows code and description', () => {
  assert.equal(
    vehicleLabel({ code: 'ABC1D23', description: 'Strada branca' }),
    'ABC1D23 · Strada branca',
  );
});
test('ADMIN creates a vehicle with a normalized code; duplicates are rejected per organization', async () => {
  const created = await saveVehicle(admin, {
    code: codeOf('-12').toLowerCase(),
    description: 'Caminhão cara de sapo',
  });
  assert.equal(created.code, codeOf('12'));
  const read = await db.vehicle.findUniqueOrThrow({ where: { id: created.id } });
  assert.equal(read.code, codeOf('12'));
  assert.equal(read.organizationId, organizationId);
  assert.equal(read.active, true);
  await assert.rejects(
    saveVehicle(admin, { code: codeOf(' 12'), description: 'Outro' }),
    (e: Error & { status?: number }) =>
      e.message === 'Já existe um veículo com este código.' && e.status === 409,
  );
  const foreign = await saveVehicle(foreignAdmin, { code: codeOf('12'), description: 'Externo' });
  assert.equal(foreign.organizationId, foreignOrg);
});
test('description must have 2 to 40 characters', async () => {
  for (const [suffix, description, ok] of [
    ['D1', 'X', false],
    ['D2', 'x'.repeat(41), false],
    ['D3', 'x'.repeat(40), true],
    ['D4', 'xy', true],
  ] as const) {
    const result = saveVehicle(admin, { code: codeOf(suffix), description });
    if (ok) assert.equal((await result).description, description);
    else await assert.rejects(result);
  }
});
test('code is immutable in the service and in the database; description, branch and active can change', async () => {
  const v = await saveVehicle(admin, { code: codeOf('U1'), description: 'Strada' });
  await assert.rejects(
    saveVehicle(admin, { id: v.id, code: codeOf('U2'), description: 'Strada' }),
    (e: Error) => e.message === 'Placa ou código não pode ser alterado.',
  );
  const same = await saveVehicle(admin, {
    id: v.id,
    code: codeOf('u1'),
    description: 'Strada branca',
    companyId,
    active: false,
  });
  assert.equal(same.description, 'Strada branca');
  assert.equal(same.companyId, companyId);
  assert.equal(same.active, false);
  const omitted = await saveVehicle(admin, { id: v.id, description: 'Strada azul' });
  assert.equal(omitted.code, codeOf('U1'));
  assert.equal(omitted.companyId, companyId);
  await assert.rejects(
    db.$executeRaw`UPDATE "Vehicle" SET code='XYZ99' WHERE id=${v.id}`,
    /immutable/,
  );
  await assert.rejects(
    saveVehicle(foreignAdmin, { id: v.id, description: 'Invasão' }),
    (e: Error & { status?: number }) => e.message === 'Veículo não encontrado.' && e.status === 404,
  );
});
test('only ADMIN can save vehicles', async () => {
  for (const user of [tech, employee])
    await assert.rejects(
      saveVehicle(user, { code: codeOf('NO'), description: 'Sem permissão' }),
      (e: Error & { status?: number }) => e.status === 403,
    );
  await assert.rejects(
    adminVehicles(tech, {}),
    (e: Error & { status?: number }) => e.status === 403,
  );
});
test('branch of another organization is rejected by the service and by the database', async () => {
  await assert.rejects(
    saveVehicle(admin, {
      code: codeOf('F1'),
      description: 'Filial alheia',
      companyId: foreignCompany,
    }),
  );
  await assert.rejects(
    db.vehicle.create({
      data: {
        organizationId,
        code: codeOf('F2'),
        description: 'Filial alheia',
        companyId: foreignCompany,
      },
    }),
    /Organizational reference mismatch/,
  );
});
test('vehicleOptions lists only active vehicles of the actor organization, ordered by code', async () => {
  const a = await saveVehicle(admin, { code: codeOf('O2'), description: 'Ativo B' });
  const b = await saveVehicle(admin, { code: codeOf('O1'), description: 'Ativo A' });
  const off = await saveVehicle(admin, {
    code: codeOf('O3'),
    description: 'Inativo',
    active: false,
  });
  const other = await saveVehicle(foreignAdmin, { code: codeOf('O4'), description: 'Externo' });
  for (const user of [admin, tech, employee]) {
    const options = await vehicleOptions(user);
    const ids = options.map((o) => o.id);
    assert.ok(ids.includes(a.id) && ids.includes(b.id));
    assert.ok(!ids.includes(off.id) && !ids.includes(other.id));
    assert.ok(ids.indexOf(b.id) < ids.indexOf(a.id));
    assert.deepEqual(Object.keys(options[0]).sort(), ['code', 'description', 'id']);
  }
});
test('adminVehicles searches by code or description and paginates 50 per page', async () => {
  const tag = token().slice(0, 6).toUpperCase();
  for (let i = 0; i < 52; i++)
    await db.vehicle.create({
      data: {
        organizationId,
        code: `P${tag}${String(i).padStart(2, '0')}`,
        description: 'Paginação',
      },
    });
  const first = await adminVehicles(admin, { q: tag.toLowerCase() });
  assert.equal(first.rows.length, 50);
  assert.equal(first.page, 1);
  assert.equal(first.pages, 2);
  const second = await adminVehicles(admin, { q: tag, pagina: '2' });
  assert.equal(second.rows.length, 2);
  assert.equal(second.page, 2);
  const codes = [...first.rows, ...second.rows].map((r) => r.code);
  assert.deepEqual(codes, [...codes].sort());
  const hyphenated = await adminVehicles(admin, { q: `p-${tag.toLowerCase()}` });
  assert.equal(hyphenated.total, 52);
  const byDescription = await adminVehicles(admin, { q: 'cara de sapo' });
  assert.ok(byDescription.rows.some((r) => r.description === 'Caminhão cara de sapo'));
  assert.ok((await adminVehicles(admin, { q: 'zzzz-nada' })).rows.length === 0);
  assert.ok((await adminVehicles(foreignAdmin, { q: tag })).rows.length === 0);
});
test('database ties a ticket vehicle to the same organization and to the Frota team', async () => {
  const vehicle = await saveVehicle(admin, { code: codeOf('T1'), description: 'Carro do teste' });
  const foreignVehicle = await saveVehicle(foreignAdmin, {
    code: codeOf('T2'),
    description: 'Carro externo',
  });
  const make = async (team: 'TI' | 'FROTA') =>
    (
      await db.ticket.create({
        data: {
          organizationId,
          description: 'Chamado de veículo.',
          impact: 'BAIXO',
          companyId,
          openedByUserId: admin,
          requesterName: 'Pessoa ADMIN',
          teamId: await teamId(organizationId, team),
        },
      })
    ).id;
  const fleetTicket = await make('FROTA');
  const tiTicket = await make('TI');
  await db.ticket.update({ where: { id: fleetTicket }, data: { vehicleId: vehicle.id } });
  await assert.rejects(
    db.ticket.update({ where: { id: tiTicket }, data: { vehicleId: vehicle.id } }),
    /Vehicle requires fleet team/,
  );
  await assert.rejects(
    db.ticket.update({ where: { id: fleetTicket }, data: { vehicleId: foreignVehicle.id } }),
    /Organizational reference mismatch/,
  );
});
test('GESTOR lists only active vehicle options of the own organization', async () => {
  const active = await saveVehicle(admin, { code: codeOf('G1'), description: 'Veículo ativo' });
  const inactive = await saveVehicle(admin, {
    code: codeOf('G2'),
    description: 'Veículo inativo',
    active: false,
  });
  const foreign = await saveVehicle(foreignAdmin, {
    code: codeOf('G3'),
    description: 'Veículo externo',
  });
  const options = await vehicleOptions(manager);
  assert.deepEqual(
    options.find((v) => v.id === active.id),
    {
      id: active.id,
      code: active.code,
      description: active.description,
    },
  );
  assert.ok(!options.some((v) => v.id === inactive.id || v.id === foreign.id));
  for (const option of options)
    assert.deepEqual(Object.keys(option).sort(), ['code', 'description', 'id']);
  for (const user of [employee, tech, admin]) assert.deepEqual(await vehicleOptions(user), options);
  const forbidden = (error: unknown) =>
    error instanceof Error && 'status' in error && error.status === 403;
  await assert.rejects(
    saveVehicle(manager, { code: codeOf('G4'), description: 'Cadastro proibido' }),
    forbidden,
  );
  await assert.rejects(
    saveVehicle(manager, { id: active.id, description: 'Alteração proibida' }),
    forbidden,
  );
  await assert.rejects(adminVehicles(manager, {}), forbidden);
  assert.deepEqual(await db.vehicle.findUniqueOrThrow({ where: { id: active.id } }), active);
});

type Failure = Error & { status?: number };
const failure = (message: string, status?: number) => (e: Failure) =>
  e.message === message && (status === undefined || e.status === status);
const newVehicle = (suffix: string, active = true) =>
  saveVehicle(admin, { code: codeOf(suffix), description: 'Veículo ' + suffix, active });
const portal = async (team: 'TI' | 'FROTA', extra: Record<string, unknown> = {}) =>
  createTicket(employee, {
    description: 'Chamado do portal.',
    impact: 'BAIXO',
    companyId,
    teamId: await teamId(organizationId, team),
    ...extra,
  });
const fleetTicketWith = async (vehicleId: string) => portal('FROTA', { vehicleId });
const events = (ticketId: string, type: 'VEICULO_ALTERADO' | 'EQUIPE_ALTERADA' | 'CRIADO') =>
  db.ticketEvent.findMany({ where: { ticketId, type }, orderBy: { sequence: 'asc' } });

test('portal ticket in Frota requires an active vehicle of the organization', async () => {
  const off = await newVehicle('C1', false);
  const foreign = await saveVehicle(foreignAdmin, { code: codeOf('C2'), description: 'Externo' });
  const ok = await newVehicle('C3');
  await assert.rejects(portal('FROTA'), failure('Selecione o veículo.'));
  await assert.rejects(
    portal('FROTA', { vehicleId: off.id }),
    failure('Selecione um veículo ativo.'),
  );
  await assert.rejects(
    portal('FROTA', { vehicleId: foreign.id }),
    failure('Selecione um veículo ativo.'),
  );
  await assert.rejects(
    portal('FROTA', { vehicleId: 'inexistente' }),
    failure('Selecione um veículo ativo.'),
  );
  const ticket = await portal('FROTA', { vehicleId: ok.id });
  assert.equal(ticket.vehicleId, ok.id);
  const [created] = await events(ticket.id, 'CRIADO');
  assert.equal((created.metadata as { vehicleId?: string }).vehicleId, ok.id);
});
test('a vehicle is rejected on tickets of other teams', async () => {
  const v = await newVehicle('C4');
  await assert.rejects(
    portal('TI', { vehicleId: v.id }),
    failure('Veículo só se aplica à equipe Frota.'),
  );
  const plain = await portal('TI');
  assert.equal(plain.vehicleId, null);
});
test('quick service in Frota requires a vehicle', async () => {
  const v = await newVehicle('Q1');
  const base = { description: 'Atendimento rápido.', impact: 'BAIXO', quick: true, companyId };
  await assert.rejects(
    createTicket(fleetTech, { ...base, requesterName: 'Fulano' }),
    failure('Selecione o veículo.'),
  );
  const ticket = await createTicket(fleetTech, {
    ...base,
    requesterName: 'Fulano',
    vehicleId: v.id,
  });
  assert.equal(ticket.vehicleId, v.id);
  assert.equal(ticket.status, 'EM_ATENDIMENTO');
});
test('setTicketVehicle swaps the vehicle, records the event and is idempotent', async () => {
  const a = await newVehicle('S1');
  const b = await newVehicle('S2');
  const off = await newVehicle('S3', false);
  const ticket = await fleetTicketWith(a.id);
  await setTicketVehicle(fleetTech, ticket.id, b.id);
  assert.equal((await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).vehicleId, b.id);
  const list = await events(ticket.id, 'VEICULO_ALTERADO');
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].metadata, { previousVehicleId: a.id, nextVehicleId: b.id });
  assert.equal(list[0].actorId, fleetTech);
  await setTicketVehicle(fleetTech, ticket.id, b.id);
  assert.equal((await events(ticket.id, 'VEICULO_ALTERADO')).length, 1);
  await assert.rejects(
    setTicketVehicle(fleetTech, ticket.id, off.id),
    failure('Selecione um veículo ativo.'),
  );
  await setTicketVehicle(admin, ticket.id, a.id);
  assert.equal((await events(ticket.id, 'VEICULO_ALTERADO')).length, 2);
});
test('setTicketVehicle follows classify permissions', async () => {
  const a = await newVehicle('P1');
  const b = await newVehicle('P2');
  const ticket = await fleetTicketWith(a.id);
  await assert.rejects(
    setTicketVehicle(employee, ticket.id, b.id),
    (e: Failure) => e.status === 403,
  );
  await assert.rejects(
    setTicketVehicle(manager, ticket.id, b.id),
    (e: Failure) => e.status === 403,
  );
  await assert.rejects(
    setTicketVehicle(tech, ticket.id, b.id),
    failure('Chamado não encontrado.', 404),
  );
  await assert.rejects(
    setTicketVehicle(foreignAdmin, ticket.id, b.id),
    failure('Chamado não encontrado.', 404),
  );
  const foreign = await saveVehicle(foreignAdmin, { code: codeOf('P3'), description: 'Externo' });
  await assert.rejects(
    setTicketVehicle(fleetTech, ticket.id, foreign.id),
    failure('Selecione um veículo ativo.'),
  );
  assert.equal((await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).vehicleId, a.id);
});
test('setTicketVehicle rejects resolved tickets and tickets of other teams', async () => {
  const a = await newVehicle('R1');
  const b = await newVehicle('R2');
  const ticket = await fleetTicketWith(a.id);
  await claimTicket(fleetTech, ticket.id);
  await changeStatus(fleetTech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await assert.rejects(
    setTicketVehicle(fleetTech, ticket.id, b.id),
    failure('Chamado resolvido não pode mudar de veículo.', 409),
  );
  const ti = await portal('TI');
  await assert.rejects(
    setTicketVehicle(admin, ti.id, b.id),
    failure('Veículo só se aplica à equipe Frota.'),
  );
});
test('a ticket moved into Frota has no vehicle: it can be claimed and put on hold, not resolved', async () => {
  const v = await newVehicle('M1');
  const ticket = await portal('TI');
  await moveTicketTeam(admin, ticket.id, await teamId(organizationId, 'FROTA'));
  const moved = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  assert.equal(moved.vehicleId, null);
  assert.equal(moved.status, 'NOVO');
  await claimTicket(fleetTech, ticket.id);
  await changeStatus(fleetTech, ticket.id, { status: 'AGUARDANDO', waitingReason: 'PECA' });
  await changeStatus(fleetTech, ticket.id, { status: 'EM_ATENDIMENTO' });
  await assert.rejects(
    changeStatus(fleetTech, ticket.id, {
      status: 'RESOLVIDO',
      note: 'Serviço concluído no teste.',
      complexity: 'BAIXA',
    }),
    failure('Informe o veículo antes de resolver.', 409),
  );
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).status,
    'EM_ATENDIMENTO',
  );
  await setTicketVehicle(fleetTech, ticket.id, v.id);
  await changeStatus(fleetTech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).status,
    'RESOLVIDO',
  );
});
test('a ticket leaving Frota loses the vehicle and the event keeps the previous one', async () => {
  const v = await newVehicle('L1');
  const ticket = await fleetTicketWith(v.id);
  await moveTicketTeam(admin, ticket.id, await teamId(organizationId, 'TI'));
  const moved = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  assert.equal(moved.vehicleId, null);
  const [event] = await events(ticket.id, 'EQUIPE_ALTERADA');
  assert.equal((event.metadata as { previousVehicleId?: string }).previousVehicleId, v.id);
});
test('a vehicle deactivated after linking does not block resolving and is still returned', async () => {
  const v = await newVehicle('D1');
  const ticket = await fleetTicketWith(v.id);
  await claimTicket(fleetTech, ticket.id);
  await saveVehicle(admin, { id: v.id, description: 'Veículo D1', active: false });
  const seen = await getTicket(fleetTech, ticket.id);
  assert.deepEqual(seen.vehicle, {
    id: v.id,
    code: codeOf('D1'),
    description: 'Veículo D1',
    active: false,
  });
  await changeStatus(fleetTech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal(
    (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).status,
    'RESOLVIDO',
  );
  assert.equal((await getTicket(employee, ticket.id)).vehicle?.id, v.id);
});

test('dados de treino da frota: criam veículos, técnicos e chamados, sem repetir nem alterar o que existe', async () => {
  const { addFleet } = await import('../prisma/demo-fleet-data');
  const org = (await db.organization.create({ data: { name: 'Treino frota ' + token() } })).id;
  await db.department.create({ data: { organizationId: org, name: 'TI' } });
  await db.company.create({
    data: { organizationId: org, displayName: 'Filial Norte', cnpj: syntheticCnpj() },
  });
  assert.equal((await addFleet('senha-de-treino-1', org)).tickets, 4);
  const fleet = await teamId(org, 'FROTA');
  const tickets = await db.ticket.findMany({
    where: { organizationId: org },
    include: { vehicle: true },
  });
  assert.equal(tickets.length, 4);
  for (const t of tickets) {
    assert.equal(t.teamId, fleet);
    assert.ok(t.vehicleId && t.vehicle!.organizationId === org);
  }
  assert.ok(tickets.some((t) => t.status === 'RESOLVIDO' && t.resolvedAt));
  assert.deepEqual(
    (await db.vehicle.findMany({ where: { organizationId: org }, orderBy: { code: 'asc' } })).map(
      (v) => v.code,
    ),
    ['ABC1D23', 'CAM01', 'EMP03'],
  );
  assert.ok(
    (
      await db.vehicle.findUniqueOrThrow({
        where: { organizationId_code: { organizationId: org, code: 'ABC1D23' } },
      })
    ).companyId,
  );
  const users = await db.user.findMany({
    where: { organizationId: org },
    include: { team: true },
    orderBy: { username: 'asc' },
  });
  assert.deepEqual(
    users.map((u) => [u.username, u.role, u.team?.key, u.mustChangePassword]),
    [
      ['demo.frota', 'TI', 'FROTA', true],
      ['demo.obras', 'TI', 'OBRAS', true],
    ],
  );
  const events = await db.ticketEvent.count({ where: { ticket: { organizationId: org } } });
  assert.ok(events >= 4);
  // Segunda execução: nada novo e nada alterado (nem a senha de quem já existe).
  await db.user.update({ where: { id: users[0].id }, data: { passwordHash: 'preservado' } });
  assert.equal((await addFleet('outra-senha-123', org)).tickets, 0);
  assert.equal(await db.ticket.count({ where: { organizationId: org } }), 4);
  assert.equal(await db.vehicle.count({ where: { organizationId: org } }), 3);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: users[0].id } })).passwordHash,
    'preservado',
  );
});
