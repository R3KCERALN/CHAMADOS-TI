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
  saveVehicle,
  vehicleOptions,
  adminVehicles,
} from '../src/lib/vehicle-service';
import type { Role } from '../src/generated/prisma/client';
const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
let admin: string,
  manager: string,
  tech: string,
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
test('GESTOR cannot list vehicle options', async () => {
  await assert.rejects(
    vehicleOptions(manager),
    (e: Error & { status?: number }) =>
      e.status === 403 && e.message === 'Você não tem permissão para esta operação.',
  );
});
