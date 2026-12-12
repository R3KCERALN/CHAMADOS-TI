import { before, after, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword } from '../src/lib/auth-service';
import { AppError } from '../src/lib/errors';
import { syntheticCnpj, teamId } from './fixtures';
import {
  createTicket,
  claimTicket,
  changeStatus,
  confirmResolution,
  rejectResolution,
} from '../src/lib/services';
import { runConfirmationSweep } from '../src/lib/confirmation-sweep';
import type { EventType, Role } from '../src/generated/prisma/client';

const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
const SESSION = 'sweep-test-' + randomUUID();
const HOUR = 60 * 60 * 1000;
const technicians: string[] = [];
let tech: string, employee: string, companyId: string, departmentId: string, passwordHash: string;

const makeUser = async (role: Role) => {
  const user = await db.user.create({
    data: {
      organizationId,
      departmentId,
      primaryCompanyId: role === 'FUNCIONARIO' ? companyId : null,
      role,
      name: 'Zz Varredura ' + role,
      username: 'sweep.' + token(),
      passwordHash,
      mustChangePassword: false,
      ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
    },
  });
  if (role === 'TI') technicians.push(user.id);
  return user.id;
};
const subscribe = (userId: string) =>
  db.pushSubscription.create({
    data: {
      userId,
      organizationId,
      endpointHash: randomUUID(),
      sessionHash: SESSION,
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      p256dh: 'fake-test-key',
      auth: 'fake-test-auth',
    },
  });
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  passwordHash = await hashPassword('123456');
  departmentId = (
    await db.department.create({ data: { organizationId, name: 'Sweep ' + token() } })
  ).id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  tech = await makeUser('TI');
  employee = await makeUser('FUNCIONARIO');
});
// Files share one database: leave no active subscription or active technician behind, since the
// notification and team-report tests count the technicians of the organization (the report lists
// 20 people ordered by name, hence the late-sorting names above).
after(async () => {
  await db.pushSubscription.deleteMany({ where: { sessionHash: SESSION } });
  await db.user.updateMany({ where: { id: { in: technicians } }, data: { active: false } });
  await db.$disconnect();
});

const resolved = async (requester = employee) => {
  const ticket = await createTicket(requester, {
    description: 'Chamado do portal.',
    impact: 'BAIXO',
    companyId,
    teamId: await teamId(organizationId, 'TI'),
  });
  await claimTicket(tech, ticket.id);
  await changeStatus(tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  return ticket.id;
};
const read = (id: string) => db.ticket.findUniqueOrThrow({ where: { id } });
const events = (ticketId: string, type: EventType) =>
  db.ticketEvent.findMany({ where: { ticketId, type }, orderBy: { sequence: 'asc' } });
const dueIn = (id: string, ms: number) =>
  db.ticket.update({ where: { id }, data: { confirmationDueAt: new Date(Date.now() + ms) } });
const deliveries = (eventId: string) =>
  db.pushDelivery.findMany({ where: { eventId }, include: { subscription: true } });

test('due in 20 h: one reminder, reminderAt stored, ticket stays PENDENTE; a second run adds none', async () => {
  const id = await resolved();
  await dueIn(id, 20 * HOUR);
  const first = await runConfirmationSweep();
  assert.ok(first.reminded >= 1);
  const t = await read(id);
  assert.equal(t.confirmationStatus, 'PENDENTE');
  assert.ok(t.confirmationReminderAt);
  const [event, ...rest] = await events(id, 'CONFIRMACAO_LEMBRETE');
  assert.equal(rest.length, 0);
  assert.equal(event.actorId, tech);
  const second = await runConfirmationSweep();
  assert.equal(second.reminded, 0);
  assert.equal((await events(id, 'CONFIRMACAO_LEMBRETE')).length, 1);
});
test('due in 30 h: neither reminder nor closing', async () => {
  const id = await resolved();
  await dueIn(id, 30 * HOUR);
  await runConfirmationSweep();
  const t = await read(id);
  assert.equal(t.confirmationStatus, 'PENDENTE');
  assert.equal(t.confirmationReminderAt, null);
  assert.equal((await events(id, 'CONFIRMACAO_LEMBRETE')).length, 0);
  assert.equal((await events(id, 'CONFIRMADO_AUTOMATICO')).length, 0);
});
test('past the deadline: AUTOMATICA with one automatic event by the assignee, even without a reminder', async () => {
  const id = await resolved();
  await dueIn(id, -1000);
  const result = await runConfirmationSweep();
  assert.ok(result.closed >= 1);
  const t = await read(id);
  assert.equal(t.status, 'RESOLVIDO');
  assert.equal(t.confirmationStatus, 'AUTOMATICA');
  assert.ok(t.confirmedAt);
  assert.equal(t.confirmationDueAt, null);
  assert.equal(t.confirmationReminderAt, null);
  const [event, ...rest] = await events(id, 'CONFIRMADO_AUTOMATICO');
  assert.equal(rest.length, 0);
  assert.equal(event.actorId, tech);
  assert.equal(event.fromStatus, 'RESOLVIDO');
  assert.equal(event.toStatus, 'RESOLVIDO');
  assert.deepEqual(event.metadata, { automatic: true });
  assert.equal((await events(id, 'CONFIRMACAO_LEMBRETE')).length, 0);
  assert.equal((await runConfirmationSweep()).closed, 0);
  assert.equal((await events(id, 'CONFIRMADO_AUTOMATICO')).length, 1);
});
test('a reminded ticket still closes automatically when the deadline passes', async () => {
  const id = await resolved();
  await dueIn(id, 20 * HOUR);
  await runConfirmationSweep();
  const reminder = (await read(id)).confirmationReminderAt;
  await dueIn(id, -1000);
  await runConfirmationSweep();
  const t = await read(id);
  assert.equal(t.confirmationStatus, 'AUTOMATICA');
  assert.equal(t.confirmationReminderAt!.getTime(), reminder!.getTime());
});
test('the requester confirming and the sweep racing leave exactly one outcome', async () => {
  for (let i = 0; i < 5; i++) {
    const id = await resolved();
    // The real deadline is still ahead, so confirming is valid; the sweep sees a later clock.
    const later = new Date(Date.now() + 80 * HOUR);
    const [confirm, sweep] = await Promise.allSettled([
      confirmResolution(employee, id),
      runConfirmationSweep(later),
    ]);
    assert.equal(sweep.status, 'fulfilled');
    if (confirm.status === 'rejected') {
      assert.ok(confirm.reason instanceof AppError);
      assert.equal(confirm.reason.status, 409);
    }
    const manual = await events(id, 'CONFIRMADO');
    const automatic = await events(id, 'CONFIRMADO_AUTOMATICO');
    assert.equal(manual.length + automatic.length, 1);
    const t = await read(id);
    assert.equal(t.confirmationStatus, manual.length ? 'CONFIRMADA' : 'AUTOMATICA');
    assert.ok(t.confirmedAt);
    assert.equal(t.confirmationDueAt, null);
    assert.equal(t.status, 'RESOLVIDO');
  }
});
test('an inactive requester does not stop the automatic closing', async () => {
  const gone = await makeUser('FUNCIONARIO');
  const id = await resolved(gone);
  await db.user.update({ where: { id: gone }, data: { active: false } });
  await dueIn(id, -1000);
  await runConfirmationSweep();
  assert.equal((await read(id)).confirmationStatus, 'AUTOMATICA');
});
test('confirmed, null and old resolved tickets are never touched', async () => {
  const confirmed = await resolved();
  await confirmResolution(employee, confirmed);
  const legacy = await resolved();
  await db.ticket.update({
    where: { id: legacy },
    data: {
      confirmationStatus: null,
      confirmationDueAt: null,
      confirmationReminderAt: null,
      resolvedAt: new Date(Date.now() - 400 * 24 * HOUR),
    },
  });
  const before = [await read(confirmed), await read(legacy)];
  await runConfirmationSweep(new Date(Date.now() + 400 * 24 * HOUR));
  const after = [await read(confirmed), await read(legacy)];
  assert.deepEqual(after, before);
  for (const id of [confirmed, legacy]) {
    assert.equal((await events(id, 'CONFIRMADO_AUTOMATICO')).length, 0);
    assert.equal((await events(id, 'CONFIRMACAO_LEMBRETE')).length, 0);
  }
});
test('the reminder pushes to the requester and the rejection to the assignee or the team; confirmations push nobody', async () => {
  const employeeSub = await subscribe(employee);
  const techSub = await subscribe(tech);

  // Reminder: only the requester's device.
  const a = await resolved();
  await dueIn(a, 20 * HOUR);
  await runConfirmationSweep();
  const [reminder] = await events(a, 'CONFIRMACAO_LEMBRETE');
  assert.deepEqual(
    (await deliveries(reminder.id)).map((d) => d.subscriptionId),
    [employeeSub.id],
  );

  // Rejection with the assignee kept: only the assignee's device.
  const b = await resolved();
  await rejectResolution(employee, b, 'Continua com problema.');
  const [reopened] = await events(b, 'REABERTO');
  assert.deepEqual(
    (await deliveries(reopened.id)).map((d) => d.subscriptionId),
    [techSub.id],
  );

  // Rejection back to NOVO (assignee gone): the active technicians of the team, never the requester.
  const gone = await makeUser('TI');
  const c = await createTicket(employee, {
    description: 'Chamado do portal.',
    impact: 'BAIXO',
    companyId,
    teamId: await teamId(organizationId, 'TI'),
  });
  await claimTicket(gone, c.id);
  await changeStatus(gone, c.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await db.user.update({ where: { id: gone }, data: { active: false } });
  await rejectResolution(employee, c.id, 'Continua com problema.');
  const [toTeam] = await events(c.id, 'REABERTO');
  assert.equal(toTeam.toStatus, 'NOVO');
  const teamDeliveries = await deliveries(toTeam.id);
  const recipients = teamDeliveries.map((d) => d.subscription.userId);
  assert.ok(recipients.includes(tech));
  assert.ok(!recipients.includes(employee));
  const users = await db.user.findMany({ where: { id: { in: recipients } } });
  const teamTi = await teamId(organizationId, 'TI');
  assert.ok(users.every((u) => u.active && u.role === 'TI' && u.teamId === teamTi));

  // Confirmation by the requester and automatic closing: no delivery even with both subscribed.
  const d = await resolved();
  await confirmResolution(employee, d);
  const [manual] = await events(d, 'CONFIRMADO');
  assert.equal(await db.pushDelivery.count({ where: { eventId: manual.id } }), 0);
  const e = await resolved();
  await dueIn(e, -1000);
  await runConfirmationSweep();
  const [automatic] = await events(e, 'CONFIRMADO_AUTOMATICO');
  assert.ok(automatic);
  assert.equal(await db.pushDelivery.count({ where: { eventId: automatic.id } }), 0);
});
test('a failure while closing one ticket is logged and the others are still closed', async () => {
  const a = await resolved();
  const b = await resolved();
  await dueIn(a, -1000);
  await dueIn(b, -1000);
  const pending = await db.ticket.findMany({
    where: { confirmationStatus: 'PENDENTE', confirmationDueAt: { lte: new Date() } },
    select: { id: true },
  });
  assert.ok(pending.length >= 2);
  // Prisma's client cannot be spied on with node:test, so swap the method by hand.
  const client = db as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
  const original = client.$transaction;
  let failed = false;
  client.$transaction = (...args: unknown[]) => {
    if (!failed) {
      failed = true;
      return Promise.reject(new Error('falha simulada'));
    }
    return original.apply(db, args);
  };
  const log = mock.method(console, 'error', () => {});
  let result: { reminded: number; closed: number };
  try {
    result = await runConfirmationSweep();
  } finally {
    client.$transaction = original;
    log.mock.restore();
  }
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    [['confirmation_sweep_failed']],
  );
  assert.equal(result.closed, pending.length - 1);
  const states = await db.ticket.findMany({
    where: { id: { in: pending.map((t) => t.id) } },
    select: { confirmationStatus: true },
  });
  assert.equal(states.filter((t) => t.confirmationStatus === 'PENDENTE').length, 1);
  assert.equal(
    states.filter((t) => t.confirmationStatus === 'AUTOMATICA').length,
    pending.length - 1,
  );
  // The ticket that failed is picked up by the next run.
  assert.equal((await runConfirmationSweep()).closed, 1);
});
