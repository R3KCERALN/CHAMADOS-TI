import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';
import { vehicleReport, vehicleHistory } from '../src/lib/vehicle-analytics';
import type { Role } from '../src/generated/prisma/client';

const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
const run = randomBytes(3).toString('hex').toUpperCase();
const NOW = new Date('2031-06-15T15:00:00.000Z');
const period = { periodo: 'personalizado', inicio: '2031-06-01', fim: '2031-06-10' };
const at = (day: number, hour = 12) => new Date(Date.UTC(2031, 5, day, hour));
let admin: string,
  manager: string,
  tech: string,
  employee: string,
  foreignAdmin: string,
  companyId: string,
  fleetTeam: string,
  foreignOrg: string,
  foreignVehicle: string;

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  const passwordHash = await hashPassword('123456');
  const departmentId = (
    await db.department.create({ data: { organizationId, name: 'Hist ' + token() } })
  ).id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial hist ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  fleetTeam = await teamId(organizationId, 'FROTA');
  const make = async (role: Role) =>
    (
      await db.user.create({
        data: {
          organizationId,
          departmentId,
          role,
          name: 'Pessoa ' + role,
          username: 'vhist.' + token(),
          passwordHash,
          mustChangePassword: false,
          ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
        },
      })
    ).id;
  [admin, manager, tech, employee] = await Promise.all(
    (['ADMIN', 'GESTOR', 'TI', 'FUNCIONARIO'] as Role[]).map(make),
  );
  foreignOrg = (await db.organization.create({ data: { name: 'Hist externa ' + token() } })).id;
  const foreignDepartment = (
    await db.department.create({ data: { organizationId: foreignOrg, name: 'Setor externo' } })
  ).id;
  foreignAdmin = (
    await db.user.create({
      data: {
        organizationId: foreignOrg,
        departmentId: foreignDepartment,
        role: 'ADMIN',
        name: 'Admin externo',
        username: 'vhist.ext.' + token(),
        passwordHash,
        mustChangePassword: false,
      },
    })
  ).id;
  foreignVehicle = (
    await db.vehicle.create({
      data: { organizationId: foreignOrg, code: `${run}X`, description: 'Externo' },
    })
  ).id;
});
after(() => db.$disconnect());

let seq = 0;
const vehicle = (suffix: string, extra: Record<string, unknown> = {}) =>
  db.vehicle.create({
    data: { organizationId, code: `${run}${suffix}`, description: 'Veículo ' + suffix, ...extra },
  });
const ticket = (vehicleId: string | null, createdAt: Date, extra: Record<string, unknown> = {}) =>
  db.ticket.create({
    data: {
      organizationId,
      description: 'Chamado do histórico ' + ++seq,
      impact: 'BAIXO',
      companyId,
      openedByUserId: employee,
      requesterName: 'Solicitante secreto',
      teamId: fleetTeam,
      vehicleId,
      createdAt,
      // The status/assignment CHECK needs an assignee and a start for anything past NOVO.
      ...(extra.status && extra.status !== 'NOVO'
        ? { assigneeId: tech, startedAt: createdAt }
        : {}),
      ...extra,
    },
  });
// Every report in these tests is scoped to this file's company, so other files' vehicles never leak in.
const scope = { ...period, company: '' };
const report = (actorId: string, extra: Record<string, string> = {}) =>
  vehicleReport(actorId, { ...scope, company: companyId, ...extra }, NOW);
const forbidden = (e: Error & { status?: number }) => e.status === 403;

test('relatório ordena por chamados no período e depois por código; fora do período não conta', async () => {
  const a = await vehicle('A1', { companyId });
  const b = await vehicle('A0', { companyId });
  for (const day of [2, 5, 9]) await ticket(a.id, at(day));
  await ticket(a.id, at(20));
  const result = await report(admin);
  const rows = result.rows.filter((r) => r.id === a.id || r.id === b.id);
  assert.deepEqual(
    rows.map((r) => [r.code, r.periodTickets]),
    [
      [a.code, 3],
      [b.code, 0],
    ],
  );
  assert.equal(rows[0].companyName?.startsWith('Filial hist'), true);
  assert.equal(result.page, 1);
  assert.ok(result.pages >= 1);
});
test('desempate por código ascendente quando as contagens são iguais', async () => {
  const z = await vehicle('B9', { companyId });
  const y = await vehicle('B1', { companyId });
  await ticket(z.id, at(3));
  await ticket(y.id, at(3));
  const rows = (await report(manager)).rows.filter((r) => r.id === z.id || r.id === y.id);
  assert.deepEqual(
    rows.map((r) => r.id),
    [y.id, z.id],
  );
});
test('openTickets conta só não resolvidos, independente do período', async () => {
  const v = await vehicle('C1', { companyId });
  await ticket(v.id, at(25), { status: 'NOVO' });
  await ticket(v.id, at(4), { status: 'EM_ATENDIMENTO' });
  await ticket(v.id, at(4), { status: 'RESOLVIDO', resolvedAt: at(5) });
  const row = (await report(admin)).rows.find((r) => r.id === v.id)!;
  assert.equal(row.periodTickets, 2);
  assert.equal(row.openTickets, 2);
});
test('company=none traz só veículos sem filial', async () => {
  const withCompany = await vehicle('D1', { companyId });
  const without = await vehicle('D2');
  const rows = (await vehicleReport(admin, { ...period, company: 'none' }, NOW)).rows;
  assert.ok(rows.some((r) => r.id === without.id));
  assert.ok(!rows.some((r) => r.id === withCompany.id));
  assert.ok(rows.every((r) => r.companyName === null));
});
test('situacao: ativos é o padrão, inativos e todos; valor desconhecido é filtro inválido', async () => {
  const on = await vehicle('E1', { companyId });
  const off = await vehicle('E2', { companyId, active: false });
  const ids = async (extra: Record<string, string>) =>
    (await report(admin, extra)).rows.map((r) => r.id);
  const def = await ids({});
  assert.ok(def.includes(on.id) && !def.includes(off.id));
  const inactive = await ids({ situacao: 'inativos' });
  assert.ok(!inactive.includes(on.id) && inactive.includes(off.id));
  const all = await ids({ situacao: 'todos' });
  assert.ok(all.includes(on.id) && all.includes(off.id));
  await assert.rejects(report(admin, { situacao: 'qualquer' }));
});
test('veículos e chamados de outra organização nunca aparecem', async () => {
  const mine = await vehicle('F1', { companyId });
  const rows = (await vehicleReport(admin, { ...period }, NOW)).rows;
  assert.ok(rows.some((r) => r.id === mine.id));
  assert.ok(!rows.some((r) => r.id === foreignVehicle));
  const foreign = (await vehicleReport(foreignAdmin, { ...period }, NOW)).rows;
  assert.ok(foreign.some((r) => r.id === foreignVehicle));
  assert.ok(!foreign.some((r) => r.id === mine.id));
});
test('chamado corrigido de A para B conta só para B', async () => {
  const a = await vehicle('G1', { companyId });
  const b = await vehicle('G2', { companyId });
  const t = await ticket(a.id, at(6));
  await db.ticket.update({ where: { id: t.id }, data: { vehicleId: b.id } });
  const rows = (await report(admin)).rows;
  assert.equal(rows.find((r) => r.id === a.id)!.periodTickets, 0);
  assert.equal(rows.find((r) => r.id === b.id)!.periodTickets, 1);
  assert.deepEqual(
    (await vehicleHistory(admin, a.id, period, NOW)).rows.map((r) => r.ticketId),
    [],
  );
  assert.deepEqual(
    (await vehicleHistory(admin, b.id, period, NOW)).rows.map((r) => r.ticketId),
    [t.id],
  );
});
test('histórico: totalMinutes do resolvido, null do aberto, ordem createdAt DESC, campos mínimos', async () => {
  const v = await vehicle('H1', { companyId });
  const category = await db.category.create({
    data: { organizationId, name: 'Cat hist ' + token(), teamId: fleetTeam },
  });
  const resolved = await ticket(v.id, at(3, 10), {
    status: 'RESOLVIDO',
    resolvedAt: new Date(at(3, 10).getTime() + 90 * 60000),
    assigneeId: tech,
    categoryId: category.id,
  });
  const open = await ticket(v.id, at(7, 10), { status: 'NOVO' });
  await ticket(v.id, at(25, 10));
  const history = await vehicleHistory(manager, v.id, period, NOW);
  assert.equal(history.vehicle.code, v.code);
  assert.deepEqual(
    history.rows.map((r) => r.ticketId),
    [open.id, resolved.id],
  );
  const [openRow, resolvedRow] = history.rows;
  assert.equal(openRow.totalMinutes, null);
  assert.equal(openRow.assigneeName, null);
  assert.equal(openRow.categoryName, null);
  assert.equal(resolvedRow.totalMinutes, 90);
  assert.equal(resolvedRow.assigneeName, 'Pessoa TI');
  assert.equal(resolvedRow.categoryName, category.name);
  assert.equal(resolvedRow.status, 'RESOLVIDO');
  assert.equal(resolvedRow.number, resolved.number);
  assert.deepEqual(Object.keys(resolvedRow).sort(), [
    'assigneeName',
    'categoryName',
    'createdAt',
    'number',
    'status',
    'ticketId',
    'totalMinutes',
  ]);
  assert.equal(history.page, 1);
  assert.equal(history.pages, 1);
});
test('TI e FUNCIONARIO são rejeitados nas duas funções', async () => {
  const v = await vehicle('I1', { companyId });
  for (const who of [tech, employee]) {
    await assert.rejects(report(who), forbidden);
    await assert.rejects(vehicleHistory(who, v.id, period, NOW), forbidden);
  }
});
test('veículo de outra organização ou inexistente devolve 404', async () => {
  for (const id of [foreignVehicle, 'inexistente'])
    await assert.rejects(
      vehicleHistory(admin, id, period, NOW),
      (e: Error & { status?: number }) =>
        e.message === 'Veículo não encontrado.' && e.status === 404,
    );
});
test('paginação: 50 por página, total exato e página fora do intervalo é limitada', async () => {
  const own = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial pág ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  await db.vehicle.createMany({
    data: Array.from({ length: 51 }, (_, i) => ({
      organizationId,
      companyId: own,
      code: `${run}P${String(i).padStart(2, '0')}`,
      description: 'Paginação',
    })),
  });
  const input = { ...period, company: own };
  const first = await vehicleReport(admin, input, NOW);
  assert.deepEqual([first.total, first.pages, first.rows.length], [51, 2, 50]);
  const last = await vehicleReport(admin, { ...input, pagina: '99' }, NOW);
  assert.deepEqual([last.page, last.rows.length], [2, 1]);
});
