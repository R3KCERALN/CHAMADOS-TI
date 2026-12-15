import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword, login } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';

// A rota lê a sessão de cookies() do Next. O stub troca só essa leitura; sessão e banco são reais.
const request = { cookie: '' };
(globalThis as Record<string, unknown>).__reportRouteRequest = request;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  'server-only': stub('export {};'),
  'next/headers': stub(`
    const request = globalThis.__reportRouteRequest;
    export const cookies = async () => ({ get: () => (request.cookie ? { value: request.cookie } : undefined) });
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
const id = () => randomBytes(6).toString('hex');
const password = process.env.TEST_PASSWORD!;
const sessions: Record<string, string> = {};

let departmentId: string, companyId: string;

const makeUser = async (role: 'GESTOR' | 'TI') => {
  const username = `rota.${id()}`;
  await db.user.create({
    data: {
      organizationId,
      departmentId,
      primaryCompanyId: null,
      role,
      name: `Pessoa ${role}`,
      username,
      passwordHash: await hashPassword(password),
      mustChangePassword: false,
      ...(role === 'TI' && { teamId: await teamId(organizationId, 'TI') }),
    },
  });
  sessions[role] = (await login(username, password)).token;
};

const get = async (query: string, as?: 'GESTOR' | 'TI') => {
  const { GET } = await import('../src/app/gestor/relatorios/pdf/route');
  request.cookie = as ? sessions[as] : '';
  return GET(new Request(`http://localhost:3100/gestor/relatorios/pdf${query}`));
};

const periodo = 'periodo=personalizado&inicio=2026-09-01&fim=2026-09-30';

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  departmentId = (await db.department.create({ data: { organizationId, name: `Rota ${id()}` } }))
    .id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: `Local ${id()}`, cnpj: syntheticCnpj() },
    })
  ).id;
  await makeUser('GESTOR');
  await makeUser('TI');
});

after(() => db.$disconnect());

test('sem sessão responde 401', async () => {
  const response = await get(`?bloco=resumo&${periodo}`);
  assert.equal(response.status, 401);
});

test('técnico responde 403', async () => {
  const response = await get(`?bloco=resumo&${periodo}`, 'TI');
  assert.equal(response.status, 403);
});

test('sem bloco marcado responde 400 com a mensagem', async () => {
  const response = await get(`?${periodo}`, 'GESTOR');
  assert.equal(response.status, 400);
  assert.equal(await response.text(), 'Marque pelo menos um bloco.');
});

test('gestor recebe PDF com cabeçalhos de download sem cache', async () => {
  const response = await get(`?bloco=resumo&${periodo}`, 'GESTOR');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-disposition') ?? '', /central-suporte-relatorio\.pdf/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString('latin1'), '%PDF');
});

test('caixas repetidas valem todas: a opção de uma caixa não some quando outra bloco vem depois', async () => {
  const response = await get(`?bloco=esperas&opcao=explicacao&bloco=resumo&${periodo}`, 'GESTOR');
  assert.equal(response.status, 200);
});
