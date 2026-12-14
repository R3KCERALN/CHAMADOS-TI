import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';
import { saveVehicle, fleetTestEnv } from './fleet-enabled';
import {
  createTicket,
  claimTicket,
  changeStatus,
  confirmResolution,
  rejectResolution,
  setTicketVehicle,
} from '../src/lib/services';
import type { Role } from '../src/generated/prisma/client';

const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
const HOURS_72 = 72 * 60 * 60 * 1000;
let admin: string,
  tech: string,
  fleetTech: string,
  employee: string,
  otherEmployee: string,
  companyId: string,
  departmentId: string,
  passwordHash: string;
type Failure = Error & { status?: number };
const failure = (status: number) => (e: Failure) => e.status === status;

const makeUser = async (role: Role, team: 'TI' | 'FROTA' = 'TI') =>
  (
    await db.user.create({
      data: {
        organizationId,
        departmentId,
        primaryCompanyId: role === 'FUNCIONARIO' ? companyId : null,
        role,
        name: 'Pessoa ' + role,
        username: 'conf.' + token(),
        passwordHash,
        mustChangePassword: false,
        ...(role === 'TI' && { teamId: await teamId(organizationId, team) }),
      },
    })
  ).id;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  passwordHash = await hashPassword('123456');
  departmentId = (await db.department.create({ data: { organizationId, name: 'Conf ' + token() } }))
    .id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  admin = await makeUser('ADMIN');
  tech = await makeUser('TI');
  fleetTech = await makeUser('TI', 'FROTA');
  employee = await makeUser('FUNCIONARIO');
  otherEmployee = await makeUser('FUNCIONARIO');
});
after(() => db.$disconnect());

const portal = async (requester = employee, team: 'TI' | 'FROTA' = 'TI', extra = {}) =>
  createTicket(
    requester,
    {
      description: 'Chamado do portal.',
      impact: 'BAIXO',
      companyId,
      teamId: await teamId(organizationId, team),
      ...extra,
    },
    undefined,
    team === 'FROTA' ? fleetTestEnv : process.env,
  );
// Opens a ticket, claims it and resolves it, all through the services.
const resolved = async (requester = employee, resolver = tech) => {
  const ticket = await portal(requester);
  await claimTicket(resolver, ticket.id);
  await changeStatus(resolver, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  return ticket.id;
};
const read = (id: string) => db.ticket.findUniqueOrThrow({ where: { id } });
const events = (ticketId: string, type: 'CONFIRMADO' | 'REABERTO' | 'RESOLVIDO') =>
  db.ticketEvent.findMany({ where: { ticketId, type }, orderBy: { sequence: 'asc' } });
const expire = (id: string) =>
  db.ticket.update({ where: { id }, data: { confirmationDueAt: new Date(Date.now() - 1000) } });
const confirmationColumns = (t: Awaited<ReturnType<typeof read>>) => ({
  s: t.confirmationStatus,
  d: t.confirmationDueAt,
  c: t.confirmedAt,
  r: t.confirmationReminderAt,
});

test('resolving a ticket of an active FUNCIONARIO leaves it PENDENTE with a 72 h deadline', async () => {
  const id = await resolved();
  const t = await read(id);
  assert.equal(t.status, 'RESOLVIDO');
  assert.equal(t.confirmationStatus, 'PENDENTE');
  assert.equal(t.confirmedAt, null);
  assert.equal(t.confirmationDueAt!.getTime(), t.resolvedAt!.getTime() + HOURS_72);
});
test('resolving without a confirmable requester leaves confirmationStatus null', async () => {
  // Inactive requester.
  const gone = await makeUser('FUNCIONARIO');
  const a = await portal(gone);
  await claimTicket(tech, a.id);
  await db.user.update({ where: { id: gone }, data: { active: false } });
  await changeStatus(tech, a.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal((await read(a.id)).confirmationStatus, null);
  // Requester is a TI user who resolves his own ticket.
  const selfTech = await makeUser('TI');
  const b = await portal(selfTech);
  await claimTicket(selfTech, b.id);
  await changeStatus(selfTech, b.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal((await read(b.id)).confirmationStatus, null);
  // Quick service with a name only.
  const c = await createTicket(tech, {
    description: 'Atendimento rápido.',
    impact: 'BAIXO',
    quick: true,
    companyId,
    requesterName: 'Fulano',
  });
  await changeStatus(tech, c.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal((await read(c.id)).confirmationStatus, null);
  assert.equal((await read(c.id)).status, 'RESOLVIDO');
});
test('the requester confirms: CONFIRMADA, one CONFIRMADO event and no push', async () => {
  const id = await resolved();
  await confirmResolution(employee, id);
  const t = await read(id);
  assert.equal(t.confirmationStatus, 'CONFIRMADA');
  assert.ok(t.confirmedAt);
  assert.equal(t.confirmationDueAt, null);
  assert.equal(t.status, 'RESOLVIDO');
  const [event, ...rest] = await events(id, 'CONFIRMADO');
  assert.equal(rest.length, 0);
  assert.equal(event.actorId, employee);
  assert.equal(event.fromStatus, 'RESOLVIDO');
  assert.equal(event.toStatus, 'RESOLVIDO');
  assert.equal(await db.pushDelivery.count({ where: { eventId: event.id } }), 0);
});
test('confirming twice fails with 409 and keeps a single CONFIRMADO event', async () => {
  const id = await resolved();
  await confirmResolution(employee, id);
  await assert.rejects(confirmResolution(employee, id), failure(409));
  await assert.rejects(rejectResolution(employee, id, 'Ainda com defeito.'), failure(409));
  assert.equal((await events(id, 'CONFIRMADO')).length, 1);
});
test('confirming keeps confirmationReminderAt when it was already set', async () => {
  const id = await resolved();
  const reminder = new Date(Date.now() - 3600_000);
  await db.ticket.update({ where: { id }, data: { confirmationReminderAt: reminder } });
  await confirmResolution(employee, id);
  const t = await read(id);
  assert.equal(t.confirmationStatus, 'CONFIRMADA');
  assert.equal(t.confirmationReminderAt!.getTime(), reminder.getTime());
});
test('anyone but the requester gets 404 on confirm and reject, and the ticket stays intact', async () => {
  const id = await resolved();
  const before = confirmationColumns(await read(id));
  for (const user of [otherEmployee, tech, admin]) {
    await assert.rejects(confirmResolution(user, id), failure(404));
    await assert.rejects(rejectResolution(user, id, 'Ainda com defeito.'), failure(404));
  }
  const after = await read(id);
  assert.deepEqual(confirmationColumns(after), before);
  assert.equal(after.status, 'RESOLVIDO');
  assert.equal((await events(id, 'CONFIRMADO')).length, 0);
  assert.equal((await events(id, 'REABERTO')).length, 0);
});
test('confirm and reject after the deadline fail with 409 and leave the ticket intact', async () => {
  const id = await resolved();
  await expire(id);
  const before = await read(id);
  await assert.rejects(confirmResolution(employee, id), failure(409));
  await assert.rejects(rejectResolution(employee, id, 'Ainda com defeito.'), failure(409));
  const after = await read(id);
  assert.equal(after.status, 'RESOLVIDO');
  assert.deepEqual(confirmationColumns(after), confirmationColumns(before));
  assert.equal((await events(id, 'REABERTO')).length, 0);
});
test('reject needs a reason of at least 3 characters', async () => {
  const id = await resolved();
  const before = confirmationColumns(await read(id));
  for (const reason of ['   ', 'ab', '', undefined, 'x'.repeat(1001)])
    await assert.rejects(rejectResolution(employee, id, reason), (e: Error) => !('status' in e));
  const after = await read(id);
  assert.equal(after.status, 'RESOLVIDO');
  assert.deepEqual(confirmationColumns(after), before);
  assert.equal((await events(id, 'REABERTO')).length, 0);
});
test('rejecting reopens to EM_ATENDIMENTO with the same assignee and clears the confirmation', async () => {
  const id = await resolved();
  await rejectResolution(employee, id, '  Continua sem imprimir.  ');
  const t = await read(id);
  assert.equal(t.status, 'EM_ATENDIMENTO');
  assert.equal(t.assigneeId, tech);
  assert.equal(t.resolvedAt, null);
  assert.deepEqual(confirmationColumns(t), { s: null, d: null, c: null, r: null });
  const [event, ...rest] = await events(id, 'REABERTO');
  assert.equal(rest.length, 0);
  assert.equal(event.fromStatus, 'RESOLVIDO');
  assert.equal(event.toStatus, 'EM_ATENDIMENTO');
  assert.equal(event.note, 'Continua sem imprimir.');
  assert.equal(event.actorId, employee);
  assert.equal(event.targetUserId, tech);
});
test('rejecting also clears a reminder that was already sent', async () => {
  const id = await resolved();
  await db.ticket.update({ where: { id }, data: { confirmationReminderAt: new Date() } });
  await rejectResolution(employee, id, 'Continua com problema.');
  assert.deepEqual(confirmationColumns(await read(id)), { s: null, d: null, c: null, r: null });
});
test('rejecting returns the ticket to NOVO when the assignee is inactive or left the team', async () => {
  const gone = await makeUser('TI');
  const a = await portal();
  await claimTicket(gone, a.id);
  await changeStatus(gone, a.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await db.user.update({ where: { id: gone }, data: { active: false } });
  await rejectResolution(employee, a.id, 'Continua com problema.');
  const ta = await read(a.id);
  assert.equal(ta.status, 'NOVO');
  assert.equal(ta.assigneeId, null);
  assert.equal(ta.resolvedAt, null);
  assert.equal(ta.startedAt, null);
  const [ea] = await events(a.id, 'REABERTO');
  assert.equal(ea.toStatus, 'NOVO');
  assert.equal(ea.targetUserId, null);

  const moved = await makeUser('TI');
  const b = await portal();
  await claimTicket(moved, b.id);
  await changeStatus(moved, b.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await db.user.update({
    where: { id: moved },
    data: { teamId: await teamId(organizationId, 'ELETRICA') },
  });
  await rejectResolution(employee, b.id, 'Continua com problema.');
  const tb = await read(b.id);
  assert.equal(tb.status, 'NOVO');
  assert.equal(tb.assigneeId, null);
  assert.equal((await events(b.id, 'REABERTO'))[0].toStatus, 'NOVO');
});
test('rejecting waits for a concurrent team change of the assignee and then returns to NOVO', async () => {
  const mover = await makeUser('TI');
  const ticket = await portal();
  await claimTicket(mover, ticket.id);
  await changeStatus(mover, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  const eletrica = await teamId(organizationId, 'ELETRICA');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const holding = new Promise<void>((resolve) => (locked = resolve));
  // The "admin" transaction holds FOR UPDATE on the technician and moves the team, uncommitted.
  const change = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${mover} FOR UPDATE`;
    await tx.user.update({ where: { id: mover }, data: { teamId: eletrica } });
    locked();
    await gate;
  });
  await holding;
  let done = false;
  const reject = rejectResolution(employee, ticket.id, 'Continua com problema.').then(() => {
    done = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(done, false, 'reject must wait for the lock on the assignee');
  release();
  await change;
  await reject;
  const t = await read(ticket.id);
  assert.equal(t.status, 'NOVO');
  assert.equal(t.assigneeId, null);
});
test('rejecting keeps an ADMIN assignee', async () => {
  const ticket = await portal();
  await claimTicket(admin, ticket.id);
  await changeStatus(admin, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  assert.equal((await read(ticket.id)).confirmationStatus, 'PENDENTE');
  await rejectResolution(employee, ticket.id, 'Continua com problema.');
  const t = await read(ticket.id);
  assert.equal(t.status, 'EM_ATENDIMENTO');
  assert.equal(t.assigneeId, admin);
});
test('resolving again after a rejection starts a new PENDENTE with a fresh deadline', async () => {
  const id = await resolved();
  const first = await read(id);
  await rejectResolution(employee, id, 'Continua com problema.');
  await changeStatus(tech, id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  const t = await read(id);
  assert.equal(t.confirmationStatus, 'PENDENTE');
  assert.equal(t.confirmationDueAt!.getTime(), t.resolvedAt!.getTime() + HOURS_72);
  assert.ok(t.confirmationDueAt!.getTime() > first.confirmationDueAt!.getTime());
  assert.equal((await events(id, 'RESOLVIDO')).length, 2);
});
test('a rejected Frota ticket accepts setTicketVehicle again', async () => {
  const [a, b] = await Promise.all(
    ['A', 'B'].map((s) =>
      saveVehicle(admin, {
        code: randomBytes(3).toString('hex').toUpperCase() + s,
        description: s + ' veículo',
      }),
    ),
  );
  const ticket = await portal(employee, 'FROTA', { vehicleId: a.id });
  await claimTicket(fleetTech, ticket.id);
  await changeStatus(fleetTech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await assert.rejects(setTicketVehicle(fleetTech, ticket.id, b.id), failure(409));
  await rejectResolution(employee, ticket.id, 'Veículo errado.');
  await setTicketVehicle(fleetTech, ticket.id, b.id);
  assert.equal((await read(ticket.id)).vehicleId, b.id);
});
test('a ticket resolved before the migration (null columns) cannot be confirmed or rejected', async () => {
  const ticket = await portal();
  await claimTicket(tech, ticket.id);
  await db.ticket.update({
    where: { id: ticket.id },
    data: { status: 'RESOLVIDO', resolvedAt: new Date() },
  });
  assert.equal((await read(ticket.id)).confirmationStatus, null);
  await assert.rejects(confirmResolution(employee, ticket.id), failure(409));
  await assert.rejects(rejectResolution(employee, ticket.id, 'Ainda com defeito.'), failure(409));
  assert.equal((await events(ticket.id, 'CONFIRMADO')).length, 0);
});
