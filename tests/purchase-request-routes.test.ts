import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import sharp from 'sharp';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { hashPassword, login } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';
import type { Role } from '../src/generated/prisma/client';

// Só cookies() é substituído; autenticação, serviço e persistência são reais.
const session = { cookie: '' };
(globalThis as Record<string, unknown>).__purchaseRouteSession = session;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  'server-only': stub('export {};'),
  'next/headers': stub(`
    const session = globalThis.__purchaseRouteSession;
    export const cookies = async () => ({ get: () => (session.cookie ? { value: session.cookie } : undefined) });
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

type Account = 'tech' | 'peer' | 'admin' | 'manager' | 'employee';
const sessions = {} as Record<Account, string>;
const users = {} as Record<Account, string>;
const organizationId = APP_ORGANIZATION_ID;
const origin = new URL(process.env.APP_URL || 'http://localhost:3000').origin;
const base = `${origin}/api/pedidos-compra`;
const pdfBytes = Buffer.from('%PDF-1.7\norcamento de teste');
let companyId: string;
let unitId: string;

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  const department = await db.department.create({ data: { organizationId, name: 'Pedidos rota' } });
  const company = await db.company.create({
    data: {
      organizationId,
      displayName: 'Filial rota',
      cnpj: syntheticCnpj(),
    },
  });
  companyId = company.id;
  unitId = (await db.unit.create({ data: { companyId, name: 'Depósito rota' } })).id;
  const team = await teamId(organizationId, 'ELETRICA');
  const password = process.env.TEST_PASSWORD!;
  const passwordHash = await hashPassword(password);
  for (const [key, role] of [
    ['tech', 'TI'],
    ['peer', 'TI'],
    ['admin', 'ADMIN'],
    ['manager', 'GESTOR'],
    ['employee', 'FUNCIONARIO'],
  ] as [Account, Role][]) {
    const username = `pc.route.${randomBytes(6).toString('hex')}`;
    const user = await db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        name: `Pessoa ${key}`,
        username,
        passwordHash,
        mustChangePassword: false,
        role,
        teamId: role === 'TI' ? team : null,
      },
    });
    users[key] = user.id;
    sessions[key] = (await login(username, password)).token;
  }
});
after(() => db.$disconnect());

function form(
  attachment: File | null = new File([pdfBytes], 'orcamento.pdf', { type: 'application/pdf' }),
) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    companyId,
    unitId,
    usageLocation: 'Caixa 1',
    item: 'Cabo elétrico',
    quantity: '2,500',
    measure: 'm',
    reason: 'Trocar cabo elétrico danificado.',
    ticketId: '',
  }))
    data.set(key, value);
  if (attachment) data.set('attachment', attachment);
  return data;
}

async function post(
  as: Account | null = 'tech',
  data = form(),
  overrides: Record<string, string | null> = {},
) {
  const { POST } = await import('../src/app/api/pedidos-compra/route');
  session.cookie = as ? sessions[as] : '';
  const serialized = new Request(base, { method: 'POST', body: data });
  const bytes = await serialized.arrayBuffer();
  const headers = new Headers(serialized.headers);
  headers.set('origin', origin);
  headers.set('content-length', String(bytes.byteLength));
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(key);
    else headers.set(key, value);
  }
  return POST(new Request(base, { method: 'POST', body: bytes, headers }));
}

async function get(id: string, as: Account | null = 'tech') {
  const { GET } = await import('../src/app/api/pedidos-compra/[id]/anexo/route');
  session.cookie = as ? sessions[as] : '';
  return GET(new Request(`${base}/${id}/anexo`), { params: Promise.resolve({ id }) });
}

async function create(as: Account = 'tech', data = form()) {
  const response = await post(as, data);
  assert.equal(response.status, 201, await response.clone().text());
  const body = await response.json();
  assert.deepEqual(Object.keys(body), ['id']);
  assert.equal(typeof body.id, 'string');
  return body.id as string;
}

function privateResponse(response: Response) {
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
}

test('POST e GET sem sessão respondem 401 sem cache', async () => {
  for (const response of [await post(null), await get('inexistente', null)]) {
    assert.equal(response.status, 401);
    privateResponse(response);
  }
});

test('POST recusa origem ausente ou diferente com 403', async () => {
  for (const value of [null, 'https://example.invalid']) {
    const response = await post('tech', form(), { origin: value });
    assert.equal(response.status, 403);
    privateResponse(response);
  }
});

test('FUNCIONARIO e GESTOR não criam nem leem pedidos: 404', async () => {
  const id = await create();
  const before = await db.purchaseRequest.count();
  for (const role of ['employee', 'manager'] as const) {
    for (const response of [await post(role), await get(id, role)]) {
      assert.equal(response.status, 404);
      privateResponse(response);
    }
  }
  assert.equal(await db.purchaseRequest.count(), before);
});

test('Elétrica cria pedido com PDF, recebe 201 e persiste campos e autoria da sessão', async () => {
  const data = form();
  data.set('requesterId', users.peer);
  data.set('organizationId', 'organizacao-forjada');
  const response = await post('tech', data);
  assert.equal(response.status, 201);
  privateResponse(response);
  const body = await response.json();
  assert.deepEqual(Object.keys(body), ['id']);
  const stored = await db.purchaseRequest.findUniqueOrThrow({
    where: { id: body.id },
    include: { attachment: true },
  });
  assert.equal(stored.requesterId, users.tech);
  assert.equal(stored.organizationId, organizationId);
  assert.equal(stored.requesterTeamId, await teamId(organizationId, 'ELETRICA'));
  assert.equal(stored.companyId, companyId);
  assert.equal(stored.unitId, unitId);
  assert.equal(stored.usageLocation, 'Caixa 1');
  assert.equal(stored.item, 'Cabo elétrico');
  assert.equal(stored.quantity.toFixed(3), '2.500');
  assert.equal(stored.measure, 'm');
  assert.equal(stored.reason, 'Trocar cabo elétrico danificado.');
  assert.equal(stored.ticketId, null);
  assert.deepEqual(Buffer.from(stored.attachment!.data), pdfBytes);
});

test('criador e ADMIN leem PDF 200 com bytes originais e download seguro', async () => {
  const id = await create();
  for (const role of ['tech', 'admin'] as const) {
    const response = await get(id, role);
    assert.equal(response.status, 200);
    privateResponse(response);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(
      response.headers.get('content-disposition'),
      'attachment; filename="orcamento.pdf"',
    );
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdfBytes);
  }
});

test('outro técnico, mesmo da mesma equipe, não lê PDF: 404', async () => {
  const response = await get(await create(), 'peer');
  assert.equal(response.status, 404);
  privateResponse(response);
});

test('ADMIN cria sem orçamento; leitura sem anexo ou pedido inexistente retorna 404', async () => {
  const id = await create('admin', form(null));
  assert.equal(
    (await db.purchaseRequest.findUniqueOrThrow({ where: { id } })).requesterId,
    users.admin,
  );
  for (const response of [await get(id, 'admin'), await get('inexistente')]) {
    assert.equal(response.status, 404);
    privateResponse(response);
  }
});

test('imagem com nome de PDF é detectada pelos bytes e lida inline como WebP', async () => {
  const bytes = await sharp({
    create: { width: 16, height: 16, channels: 3, background: '#123456' },
  })
    .png()
    .toBuffer();
  const id = await create(
    'tech',
    form(new File([new Uint8Array(bytes)], 'foto.pdf', { type: 'application/pdf' })),
  );
  const response = await get(id);
  assert.equal(response.status, 200);
  privateResponse(response);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.match(response.headers.get('content-disposition') ?? '', /^inline(?:;|$)/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format, 'webp');
});

test('POST exige multipart e Content-Length válido dentro de 5 MB + 64 KB', async () => {
  for (const [headers, status] of [
    [{ 'content-type': 'application/json' }, 415],
    [{ 'content-length': null }, 411],
    [{ 'content-length': 'invalido' }, 413],
    [{ 'content-length': '-1' }, 413],
    [{ 'content-length': String(5 * 1024 * 1024 + 64 * 1024 + 1) }, 413],
  ] as [Record<string, string | null>, number][]) {
    const response = await post('tech', form(), headers);
    assert.equal(response.status, status);
    privateResponse(response);
  }
});

test('multipart ilegível responde 400 sem expor detalhes internos', async () => {
  const { POST } = await import('../src/app/api/pedidos-compra/route');
  session.cookie = sessions.tech;
  const response = await POST(
    new Request(base, {
      method: 'POST',
      body: 'invalid',
      headers: {
        origin,
        'content-type': 'multipart/form-data; boundary=ausente',
        'content-length': '7',
      },
    }),
  );
  assert.equal(response.status, 400);
  privateResponse(response);
  assert.deepEqual(await response.json(), { error: 'Formulário inválido.' });
});

test('anexo repetido ou enviado como texto é recusado sem criar pedido', async () => {
  const before = await db.purchaseRequest.count();
  const duplicate = form();
  duplicate.append('attachment', new File([pdfBytes], 'segundo.pdf'));
  const text = form(null);
  text.set('attachment', 'orcamento.pdf');
  for (const data of [duplicate, text]) assert.equal((await post('tech', data)).status, 400);
  assert.equal(await db.purchaseRequest.count(), before);
});

test('arquivo vazio do input opcional equivale a não anexar orçamento', async () => {
  const id = await create('tech', form(new File([], '')));
  assert.equal(await db.purchaseRequestAttachment.count({ where: { requestId: id } }), 0);
});

test('PDF falso e campos inválidos não deixam pedido parcial', async () => {
  const before = await db.purchaseRequest.count();
  const invalid = form();
  invalid.set('reason', 'curto');
  for (const data of [
    form(new File(['<html>falso</html>'], 'orcamento.pdf', { type: 'application/pdf' })),
    invalid,
  ]) {
    const response = await post('tech', data);
    assert.equal(response.status, 400);
    privateResponse(response);
    assert.equal(typeof (await response.json()).error, 'string');
  }
  assert.equal(await db.purchaseRequest.count(), before);
});

test('limites individuais de PDF e imagem são aplicados antes de criar o pedido', async () => {
  const before = await db.purchaseRequest.count();
  const oversizedPdf = Buffer.alloc(5 * 1024 * 1024 + 1);
  oversizedPdf.write('%PDF-');
  const oversizedImage = Buffer.alloc(4 * 1024 * 1024 + 1);
  oversizedImage.set([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const [bytes, type] of [
    [oversizedPdf, 'application/pdf'],
    [oversizedImage, 'image/png'],
  ] as const) {
    const response = await post(
      'tech',
      form(new File([new Uint8Array(bytes)], 'orcamento', { type })),
    );
    assert.equal(response.status, 413);
    privateResponse(response);
  }
  assert.equal(await db.purchaseRequest.count(), before);
});
