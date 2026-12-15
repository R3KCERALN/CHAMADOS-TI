import { createTicket as fleetCreateTicket } from './fleet-enabled';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { db } from '../src/lib/db';
import { actor } from '../src/lib/access';
import { hashPassword } from '../src/lib/auth-service';
import { AppError } from '../src/lib/errors';
import { locationOptions } from '../src/lib/organization-service';
import { vehicleOptions } from '../src/lib/vehicle-service';
import * as service from '../src/lib/services';
import { syntheticCnpj, teamId } from './fixtures';
import type { Role } from '../src/generated/prisma/client';

let organizationId: string, foreignOrg: string, companyId: string, secondCompany: string;
let unitId: string, foreignCompany: string, tiTeam: string, fleetTeam: string, foreignTeam: string;
let departmentId: string, foreignDepartment: string;
let manager: string, otherManager: string, employee: string, admin: string, tech: string;
let foreignManager: string,
  foreignAdmin: string,
  vehicle: string,
  inactiveVehicle: string,
  foreignVehicle: string;
const failure = (status: number) => (error: unknown) =>
  error instanceof AppError && error.status === status;

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  organizationId = (await db.organization.create({ data: { name: 'Requester access' } })).id;
  foreignOrg = (await db.organization.create({ data: { name: 'Foreign requester' } })).id;
  departmentId = (await db.department.create({ data: { organizationId, name: 'Setor' } })).id;
  foreignDepartment = (
    await db.department.create({ data: { organizationId: foreignOrg, name: 'Setor' } })
  ).id;
  tiTeam = await teamId(organizationId, 'TI');
  fleetTeam = await teamId(organizationId, 'FROTA');
  foreignTeam = await teamId(foreignOrg, 'TI');
  const company = async (org: string) =>
    (
      await db.company.create({
        data: { organizationId: org, displayName: 'Filial', cnpj: syntheticCnpj() },
      })
    ).id;
  companyId = await company(organizationId);
  secondCompany = await company(organizationId);
  foreignCompany = await company(foreignOrg);
  unitId = (await db.unit.create({ data: { companyId: secondCompany, name: 'Unidade ativa' } })).id;
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  const person = async (role: Role, org = organizationId) =>
    (
      await db.user.create({
        data: {
          organizationId: org,
          departmentId: org === organizationId ? departmentId : foreignDepartment,
          role,
          name: `Solicitante ${role}`,
          username: `requester.${randomBytes(6).toString('hex')}`,
          passwordHash,
          mustChangePassword: false,
          primaryCompanyId: org === organizationId ? companyId : foreignCompany,
          ...(role === 'TI' && { teamId: tiTeam }),
        },
      })
    ).id;
  admin = await person('ADMIN');
  manager = await person('GESTOR');
  otherManager = await person('GESTOR');
  employee = await person('FUNCIONARIO');
  tech = await person('TI');
  foreignManager = await person('GESTOR', foreignOrg);
  foreignAdmin = await person('ADMIN', foreignOrg);
  const makeVehicle = async (org: string, active = true) =>
    (
      await db.vehicle.create({
        data: {
          organizationId: org,
          code: randomBytes(4).toString('hex').toUpperCase(),
          description: 'Veículo',
          active,
        },
      })
    ).id;
  vehicle = await makeVehicle(organizationId);
  inactiveVehicle = await makeVehicle(organizationId, false);
  foreignVehicle = await makeVehicle(foreignOrg);
});
after(() => db.$disconnect());

const input = () => ({
  description: 'Solicitação comum de manutenção.',
  impact: 'BAIXO',
  teamId: tiTeam,
  companyId,
});
// Persisted fixtures isolate read scope from the separate createTicket role gate.
const ticketFor = async (requesterId = manager, pending = false, createdAt = new Date()) => {
  const user = await db.user.findUniqueOrThrow({ where: { id: requesterId } });
  return db.ticket.create({
    data: {
      organizationId: user.organizationId,
      teamId: user.organizationId === organizationId ? tiTeam : foreignTeam,
      companyId: user.primaryCompanyId,
      requesterId,
      requesterName: user.name,
      openedByUserId: requesterId,
      description: 'Chamado de teste de permissão.',
      impact: 'BAIXO',
      origin: 'PORTAL',
      createdAt,
      ...(pending && {
        status: 'RESOLVIDO',
        assigneeId: user.organizationId === organizationId ? admin : foreignAdmin,
        startedAt: new Date(),
        resolvedAt: new Date(),
        confirmationStatus: 'PENDENTE',
        confirmationDueAt: new Date(Date.now() + 86400000),
      }),
    },
  });
};

for (const role of ['ADMIN', 'GESTOR'] as const) {
  test(`${role} opens an ordinary PORTAL ticket as its own requester`, async () => {
    const id = role === 'ADMIN' ? admin : manager;
    const user = await actor(db, id);
    const ticket = await service.createTicket(id, { ...input(), companyId: secondCompany, unitId });
    assert.equal(ticket.origin, 'PORTAL');
    assert.equal(ticket.status, 'NOVO');
    assert.equal(ticket.requesterId, id);
    assert.equal(ticket.requesterName, user.name);
    assert.equal(ticket.openedByUserId, id);
    assert.equal(ticket.assigneeId, null);
    assert.equal(ticket.teamId, tiTeam);
    assert.equal(ticket.companyId, secondCompany);
    assert.equal(ticket.unitId, unitId);
  });
}
test('GESTOR chooses any active organization location, with no employee grants', async () => {
  const options = await locationOptions(manager);
  assert.deepEqual(options.map((c) => c.id).sort(), [companyId, secondCompany].sort());
  assert.deepEqual(
    options.find((c) => c.id === secondCompany)!.units.map((u) => u.id),
    [unitId],
  );
  await assert.rejects(
    service.createTicket(manager, { ...input(), companyId: foreignCompany }),
    failure(400),
  );
  await assert.rejects(service.createTicket(manager, { ...input(), unitId }), failure(400));
  const inactive = await db.company.create({
    data: { organizationId, displayName: 'Inativa', cnpj: syntheticCnpj(), active: false },
  });
  await assert.rejects(
    service.createTicket(manager, { ...input(), companyId: inactive.id }),
    failure(400),
  );
});
test('GESTOR must choose an active team in its organization, without a default', async () => {
  await assert.rejects(
    service.createTicket(manager, { ...input(), teamId: undefined }),
    failure(400),
  );
  await assert.rejects(
    service.createTicket(manager, { ...input(), teamId: foreignTeam }),
    failure(400),
  );
  const team = await db.team.findUniqueOrThrow({
    where: { organizationId_key: { organizationId, key: 'OBRAS' } },
  });
  await db.team.update({ where: { id: team.id }, data: { active: false } });
  await assert.rejects(
    service.createTicket(manager, { ...input(), teamId: team.id }),
    failure(400),
  );
});
test('GESTOR can open Fleet only with an active organization vehicle', async () => {
  assert.deepEqual(
    (await vehicleOptions(manager)).map((v) => v.id),
    [vehicle],
  );
  for (const vehicleId of [undefined, inactiveVehicle, foreignVehicle])
    await assert.rejects(
      fleetCreateTicket(manager, { ...input(), teamId: fleetTeam, vehicleId }),
      failure(400),
    );
  const ticket = await fleetCreateTicket(manager, {
    ...input(),
    teamId: fleetTeam,
    vehicleId: vehicle,
  });
  assert.equal(ticket.vehicleId, vehicle);
  assert.equal(ticket.teamId, fleetTeam);
  await assert.rejects(
    fleetCreateTicket(manager, { ...input(), vehicleId: vehicle }),
    failure(400),
  );
});
for (const mode of ['quick', 'requesterName', 'requesterId'] as const) {
  test(`GESTOR cannot force quick service with ${mode}`, async () => {
    const before = await db.ticket.count({ where: { organizationId } });
    await assert.rejects(
      service.createTicket(
        manager,
        {
          ...input(),
          ...(mode === 'quick' && { quick: true }),
          ...(mode === 'requesterName' && { requesterName: 'Outra pessoa' }),
        },
        mode === 'requesterId' ? employee : undefined,
      ),
      failure(403),
    );
    assert.equal(await db.ticket.count({ where: { organizationId } }), before);
  });
}
test('GESTOR reads only its own ticket through canSee and getTicket', async () => {
  const own = await ticketFor();
  const user = await actor(db, manager);
  assert.equal(service.canSee(user, { ...own, participants: [] }), true);
  assert.equal((await service.getTicket(manager, own.id)).id, own.id);
  for (const requester of [employee, otherManager]) {
    const other = await ticketFor(requester);
    assert.equal(service.canSee(user, { ...other, participants: [] }), false);
  }
});
for (const owner of ['employee', 'otherManager', 'foreignManager'] as const) {
  test(`GESTOR gets AppError 404 reading, commenting, confirming or rejecting ${owner}'s ticket`, async () => {
    const requester = { employee, otherManager, foreignManager }[owner];
    const ticket = await ticketFor(requester, true);
    const before = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    await assert.rejects(service.getTicket(manager, ticket.id), failure(404));
    await assert.rejects(service.addComment(manager, ticket.id, 'Não autorizado'), failure(404));
    await assert.rejects(service.confirmResolution(manager, ticket.id), failure(404));
    await assert.rejects(
      service.rejectResolution(manager, ticket.id, 'Continua sem funcionar.'),
      failure(404),
    );
    assert.deepEqual(await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } }), before);
    assert.equal(await db.ticketComment.count({ where: { ticketId: ticket.id } }), 0);
    assert.equal(await db.ticketEvent.count({ where: { ticketId: ticket.id } }), 0);
  });
}
test('GESTOR list scope and newest-first order survive queue filters and number search input', async () => {
  // Dedicated requester keeps pagination and ordering assertions independent of previous fixtures.
  const requester = (
    await db.user.create({
      data: {
        organizationId,
        departmentId,
        role: 'GESTOR',
        name: 'Gestor da lista',
        username: `requester.${randomBytes(6).toString('hex')}`,
        passwordHash: (await db.user.findUniqueOrThrow({ where: { id: manager } })).passwordHash,
        mustChangePassword: false,
        primaryCompanyId: companyId,
      },
    })
  ).id;
  const older = await ticketFor(requester, true, new Date('2025-01-01'));
  const newer = await ticketFor(requester, false, new Date('2025-01-02'));
  const other = await ticketFor(employee);
  await ticketFor(foreignManager);
  for (const filter of [
    'todos',
    'novos',
    'meus',
    'atendimento',
    'minha-espera',
    'apoio',
    'resolvidos-hoje',
    'aguardando',
  ]) {
    const result = await service.listTickets(requester, filter, 1, {
      q: String(other.number),
      teamId: foreignTeam,
      companyId: foreignCompany,
    });
    assert.equal(result.total, 2);
    assert.ok(
      result.tickets.every(
        (t) => t.requesterId === requester && t.organizationId === organizationId,
      ),
    );
    assert.ok(
      result.tickets.findIndex((t) => t.id === newer.id) <
        result.tickets.findIndex((t) => t.id === older.id),
    );
  }
});
test('GESTOR comments, confirms and rejects its own resolved tickets', async () => {
  const ticket = await service.createTicket(manager, input());
  const comment = await service.addComment(manager, ticket.id, 'Ainda preciso de ajuda.');
  assert.equal(comment.authorId, manager);
  await service.claimTicket(tech, ticket.id);
  const resolve = () =>
    service.changeStatus(tech, ticket.id, {
      status: 'RESOLVIDO',
      complexity: 'BAIXA',
      note: 'Serviço concluído no teste.',
    });
  await resolve();
  assert.equal((await service.getTicket(manager, ticket.id)).confirmationStatus, 'PENDENTE');
  await service.rejectResolution(manager, ticket.id, 'O defeito continua.');
  assert.equal((await service.getTicket(manager, ticket.id)).status, 'EM_ATENDIMENTO');
  await resolve();
  await service.confirmResolution(manager, ticket.id);
  assert.equal((await service.getTicket(manager, ticket.id)).confirmationStatus, 'CONFIRMADA');
});
test('ADMIN requester resolves without a confirmation window', async () => {
  const ticket = await service.createTicket(admin, input());
  await service.claimTicket(tech, ticket.id);
  await service.changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Serviço concluído no teste.',
  });
  assert.equal((await service.getTicket(admin, ticket.id)).confirmationStatus, null);
});
test('GESTOR cannot invoke any technician mutation even on its own ticket', async () => {
  const ticket = await ticketFor();
  const before = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  const mutations = [
    () => service.claimTicket(manager, ticket.id),
    () =>
      service.changeStatus(manager, ticket.id, {
        status: 'RESOLVIDO',
        complexity: 'BAIXA',
        note: 'Tentativa não autorizada.',
      }),
    () => service.setSupport(manager, ticket.id, tech, true),
    () => service.assignTicket(manager, ticket.id, tech),
    () => service.moveTicketTeam(manager, ticket.id, fleetTeam),
    () => service.classifyTicket(manager, ticket.id, { categoryId: null, complexity: 'BAIXA' }),
    () => service.relocateTicket(manager, ticket.id, { companyId: secondCompany, unitId }),
    () => service.setTicketVehicle(manager, ticket.id, vehicle),
  ];
  for (const mutate of mutations) await assert.rejects(mutate(), failure(403));
  assert.deepEqual(await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } }), before);
  assert.equal(await db.ticketEvent.count({ where: { ticketId: ticket.id } }), 0);
});
