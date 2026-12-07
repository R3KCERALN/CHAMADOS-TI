import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword, login } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';
import { createTicket, claimTicket, changeStatus } from '../src/lib/services';

// Server Actions só rodam dentro do Next. Estes stubs trocam apenas o que depende da requisição
// (cookies, cabeçalhos, revalidação); sessão, serviço e banco são os reais.
const request = { cookie: '', origin: 'http://localhost:3100' };
(globalThis as Record<string, unknown>).__confirmationUiRequest = request;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  'server-only': stub('export {};'),
  'next/headers': stub(`
    const request = globalThis.__confirmationUiRequest;
    export const cookies = async () => ({ get: () => (request.cookie ? { value: request.cookie } : undefined) });
    export const headers = async () => new Headers(request.origin ? { origin: request.origin } : {});
  `),
  'next/cache': stub('export const revalidatePath = () => {};'),
};
registerHooks({
  resolve(specifier, context, next) {
    return stubs[specifier]
      ? { url: stubs[specifier], format: 'module', shortCircuit: true }
      : next(specifier, context);
  },
});

const organizationId = APP_ORGANIZATION_ID;
const token = () => randomBytes(6).toString('hex');
let tech: string, employee: string, other: string, companyId: string, departmentId: string;
let ticketAction: typeof import('../src/app/actions').ticketAction;
const sessions = new Map<string, string>();

const makeUser = async (role: 'TI' | 'FUNCIONARIO') => {
  const username = 'confui.' + token();
  const user = await db.user.create({
    data: {
      organizationId,
      departmentId,
      primaryCompanyId: role === 'FUNCIONARIO' ? companyId : null,
      role,
      name: 'Pessoa ' + role,
      username,
      passwordHash: await hashPassword(process.env.TEST_PASSWORD!),
      mustChangePassword: false,
      ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
    },
  });
  sessions.set(user.id, (await login(username, process.env.TEST_PASSWORD!)).token);
  return user.id;
};
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  ({ ticketAction } = await import('../src/app/actions'));
  departmentId = (
    await db.department.create({ data: { organizationId, name: 'ConfUi ' + token() } })
  ).id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial ' + token(), cnpj: syntheticCnpj() },
    })
  ).id;
  tech = await makeUser('TI');
  employee = await makeUser('FUNCIONARIO');
  other = await makeUser('FUNCIONARIO');
});
after(() => db.$disconnect());

const pending = async () => {
  const ticket = await createTicket(employee, {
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
const send = (as: string, fields: Record<string, string>, origin = 'http://localhost:3100') => {
  request.cookie = sessions.get(as)!;
  request.origin = origin;
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return ticketAction({}, form);
};

test('intent confirm confirma o chamado e devolve sucesso', async () => {
  const ticketId = await pending();
  assert.deepEqual(await send(employee, { ticketId, intent: 'confirm' }), {
    success: 'Atualização registrada.',
  });
  const row = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  assert.equal(row.confirmationStatus, 'CONFIRMADA');
});

test('intent reject com motivo reabre o chamado e registra o motivo', async () => {
  const ticketId = await pending();
  assert.deepEqual(
    await send(employee, { ticketId, intent: 'reject', reason: 'Continua falhando.' }),
    { success: 'Atualização registrada.' },
  );
  const row = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  assert.equal(row.status, 'EM_ATENDIMENTO');
  const event = await db.ticketEvent.findFirstOrThrow({
    where: { ticketId, type: 'REABERTO' },
  });
  assert.equal(event.note, 'Continua falhando.');
});

test('intent reject sem motivo devolve erro de formulário e não muda o chamado', async () => {
  const ticketId = await pending();
  const state = await send(employee, { ticketId, intent: 'reject' });
  assert.equal(state.success, undefined);
  assert.equal(state.error, 'Revise os campos indicados para continuar.');
  assert.ok(state.fieldErrors?.reason?.length);
  const row = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  assert.equal(row.status, 'RESOLVIDO');
  assert.equal(row.confirmationStatus, 'PENDENTE');
});

test('quem não é o solicitante não confirma nem recusa', async () => {
  const ticketId = await pending();
  for (const [as, intent] of [
    [other, 'confirm'],
    [tech, 'confirm'],
    [other, 'reject'],
  ]) {
    const state = await send(as, { ticketId, intent, reason: 'Motivo qualquer.' });
    assert.equal(state.success, undefined);
    assert.ok(state.error);
  }
  const row = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  assert.equal(row.confirmationStatus, 'PENDENTE');
});

test('origem diferente é rejeitada antes de qualquer serviço', async () => {
  const ticketId = await pending();
  for (const intent of ['confirm', 'reject']) {
    const state = await send(
      employee,
      { ticketId, intent, reason: 'Motivo qualquer.' },
      'https://outro.example',
    );
    assert.match(state.error ?? '', /Origem da solicitação inválida/);
  }
  const row = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  assert.equal(row.confirmationStatus, 'PENDENTE');
});
