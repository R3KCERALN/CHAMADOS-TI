import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ZodError } from 'zod';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';
import { createTicket, claimTicket, changeStatus, classifyTicket } from '../src/lib/services';
import type { Role } from '../src/generated/prisma/client';

const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
let admin: string, tech: string, employee: string, companyId: string, departmentId: string;
let passwordHash: string;

const makeUser = async (role: Role) =>
  (
    await db.user.create({
      data: {
        organizationId,
        departmentId,
        primaryCompanyId: role === 'FUNCIONARIO' ? companyId : null,
        role,
        name: 'Pessoa ' + role,
        username: 'resol.' + token(),
        passwordHash,
        mustChangePassword: false,
        ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
      },
    })
  ).id;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  passwordHash = await hashPassword('123456');
  departmentId = (
    await db.department.create({ data: { organizationId, name: 'Resol ' + token() } })
  ).id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  admin = await makeUser('ADMIN');
  tech = await makeUser('TI');
  employee = await makeUser('FUNCIONARIO');
});
after(() => db.$disconnect());

const claimed = async (resolver = tech) => {
  const ticket = await createTicket(employee, {
    description: 'Chamado do portal.',
    impact: 'BAIXO',
    companyId,
    teamId: await teamId(organizationId, 'TI'),
  });
  await claimTicket(resolver, ticket.id);
  return ticket.id;
};
const read = (id: string) => db.ticket.findUniqueOrThrow({ where: { id } });
const complexityEvents = (ticketId: string) =>
  db.ticketEvent.findMany({
    where: { ticketId, type: 'COMPLEXIDADE_ALTERADA' },
    orderBy: { sequence: 'asc' },
  });
const fieldOf = (e: unknown) => (e instanceof ZodError ? String(e.issues[0].path[0]) : '');

test('resolving without a report, or with a blank or short one, is rejected and changes nothing', async () => {
  const id = await claimed();
  for (const note of [undefined, '', '   ', '         x', 'curto']) {
    await assert.rejects(
      changeStatus(tech, id, { status: 'RESOLVIDO', complexity: 'BAIXA', note }),
      (e) => fieldOf(e) === 'note',
    );
  }
  const t = await read(id);
  assert.equal(t.status, 'EM_ATENDIMENTO');
  assert.equal(t.resolvedAt, null);
  assert.equal(t.complexity, null);
  assert.equal(await db.ticketEvent.count({ where: { ticketId: id, type: 'RESOLVIDO' } }), 0);
});

test('resolving a ticket with no complexity and none sent is rejected', async () => {
  const id = await claimed();
  await assert.rejects(
    changeStatus(tech, id, { status: 'RESOLVIDO', note: 'Troquei a fonte do computador.' }),
    /complexidade/i,
  );
  const t = await read(id);
  assert.equal(t.status, 'EM_ATENDIMENTO');
  assert.equal(await db.ticketEvent.count({ where: { ticketId: id, type: 'RESOLVIDO' } }), 0);
});

test('an invalid complexity value is rejected', async () => {
  const id = await claimed();
  await assert.rejects(
    changeStatus(tech, id, {
      status: 'RESOLVIDO',
      note: 'Troquei a fonte do computador.',
      complexity: 'ENORME',
    }),
    (e) => fieldOf(e) === 'complexity',
  );
  assert.equal((await read(id)).status, 'EM_ATENDIMENTO');
});

test('resolving with a report and a complexity stores both and records the classification once', async () => {
  const id = await claimed();
  await changeStatus(tech, id, {
    status: 'RESOLVIDO',
    note: '  Troquei a fonte do computador.  ',
    complexity: 'ALTA',
  });
  const t = await read(id);
  assert.equal(t.status, 'RESOLVIDO');
  assert.equal(t.complexity, 'ALTA');
  const resolvedEvent = await db.ticketEvent.findFirstOrThrow({
    where: { ticketId: id, type: 'RESOLVIDO' },
  });
  assert.equal(resolvedEvent.note, 'Troquei a fonte do computador.');
  const changes = await complexityEvents(id);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].previousComplexity, null);
  assert.equal(changes[0].nextComplexity, 'ALTA');
  assert.equal(changes[0].actorId, tech);
  assert.ok(changes[0].sequence < resolvedEvent.sequence);
});

test('a ticket already classified resolves without resending the complexity, with no new classification event', async () => {
  const id = await claimed();
  await classifyTicket(tech, id, { categoryId: null, complexity: 'MEDIA' });
  await changeStatus(tech, id, { status: 'RESOLVIDO', note: 'Reinstalei o sistema operacional.' });
  assert.equal((await read(id)).complexity, 'MEDIA');
  assert.equal((await complexityEvents(id)).length, 1);
});

test('a complexity sent on resolve replaces the earlier one and records the change', async () => {
  const id = await claimed();
  await classifyTicket(tech, id, { categoryId: null, complexity: 'BAIXA' });
  await changeStatus(tech, id, {
    status: 'RESOLVIDO',
    note: 'Era mais trabalhoso do que parecia.',
    complexity: 'CRITICA',
  });
  assert.equal((await read(id)).complexity, 'CRITICA');
  const changes = await complexityEvents(id);
  assert.equal(changes.length, 2);
  assert.deepEqual(
    [changes[1].previousComplexity, changes[1].nextComplexity],
    ['BAIXA', 'CRITICA'],
  );
});

test('the ADMIN resolving is held to the same rule', async () => {
  const id = await claimed(admin);
  await assert.rejects(
    changeStatus(admin, id, { status: 'RESOLVIDO', complexity: 'BAIXA' }),
    (e) => fieldOf(e) === 'note',
  );
  await changeStatus(admin, id, {
    status: 'RESOLVIDO',
    note: 'Ajuste feito pelo administrador.',
    complexity: 'BAIXA',
  });
  assert.equal((await read(id)).status, 'RESOLVIDO');
});

test('putting a ticket on hold or resuming it needs neither report nor complexity', async () => {
  const id = await claimed();
  await changeStatus(tech, id, { status: 'AGUARDANDO', waitingReason: 'PECA' });
  await changeStatus(tech, id, { status: 'EM_ATENDIMENTO' });
  const t = await read(id);
  assert.equal(t.status, 'EM_ATENDIMENTO');
  assert.equal(t.complexity, null);
  assert.equal((await complexityEvents(id)).length, 0);
});

test('a complexity sent while putting a ticket on hold is ignored', async () => {
  const id = await claimed();
  await changeStatus(tech, id, { status: 'AGUARDANDO', waitingReason: 'PECA', complexity: 'ALTA' });
  assert.equal((await read(id)).complexity, null);
});
