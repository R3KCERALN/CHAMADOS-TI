import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import sharp from 'sharp';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../src/lib/config';
import { hashPassword, login } from '../src/lib/auth-service';
import { teamId } from './fixtures';
import type { Role } from '../src/generated/prisma/client';

// Only cookies() is replaced; session validation, service and persistence remain real.
const session = { cookie: '' };
(globalThis as Record<string, unknown>).__workOrderRouteSession = session;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  'server-only': stub('export {};'),
  'next/headers': stub(`
    const session = globalThis.__workOrderRouteSession;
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

type Account = 'opener' | 'technician' | 'outsider' | 'employee' | 'manager' | 'admin';
const sessions = {} as Record<Account, string>;
const users = {} as Record<Account, string>;
const origin = new URL(process.env.APP_URL || 'http://localhost:3000').origin;
const base = `${origin}/api/os`;
const pdfBytes = Buffer.from('%PDF-1.7\npedido de teste');

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  const department = await db.department.create({
    data: { organizationId, name: `OS rota ${randomBytes(6).toString('hex')}` },
  });
  const maintenance = await teamId(organizationId, 'MANUTENCAO');
  const ti = await teamId(organizationId, 'TI');
  const password = process.env.TEST_PASSWORD!;
  const passwordHash = await hashPassword(password);
  for (const [account, role, team, podeAbrirOS] of [
    ['opener', 'FUNCIONARIO', null, true],
    ['technician', 'TI', maintenance, false],
    ['outsider', 'TI', ti, false],
    ['employee', 'FUNCIONARIO', null, false],
    ['manager', 'GESTOR', null, true],
    ['admin', 'ADMIN', null, false],
  ] as [Account, Role, string | null, boolean][]) {
    const username = `os.route.${randomBytes(6).toString('hex')}`;
    const user = await db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        name: account === 'opener' ? 'Paulo de teste' : `Pessoa ${account}`,
        username,
        passwordHash,
        role,
        teamId: team,
        podeAbrirOS,
        mustChangePassword: false,
      },
    });
    users[account] = user.id;
    sessions[account] = (await login(username, password)).token;
  }
});
after(() => db.$disconnect());

function form(
  attachment: File | null = new File([pdfBytes], 'pedido.pdf', { type: 'application/pdf' }),
) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    assigneeId: users.technician,
    productType: 'Televisor',
    productBrand: 'Marca fictícia',
    productModel: 'Modelo de teste',
    serialNumber: 'SERIE-TESTE',
    reportedDefect: 'Não liga ao conectar na tomada.',
    customerName: 'Cliente fictício de teste',
    customerPhone: '+55 (91) 90000-0000',
  }))
    data.set(key, value);
  if (attachment) data.set('attachment', attachment);
  return data;
}

async function post(
  as: Account | null = 'opener',
  data = form(),
  overrides: Record<string, string | null> = {},
) {
  const { POST } = await import('../src/app/api/os/route');
  session.cookie = as ? sessions[as] : '';
  const multipart = new Request(base, { method: 'POST', body: data });
  const bytes = await multipart.arrayBuffer();
  const headers = new Headers(multipart.headers);
  headers.set('origin', origin);
  headers.set('content-length', String(bytes.byteLength));
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(key);
    else headers.set(key, value);
  }
  return POST(new Request(base, { method: 'POST', headers, body: bytes }));
}
async function get(id: string, as: Account | null = 'technician') {
  const { GET } = await import('../src/app/api/os/[id]/anexo/route');
  session.cookie = as ? sessions[as] : '';
  return GET(new Request(`${base}/${id}/anexo`), { params: Promise.resolve({ id }) });
}
async function create(data = form()) {
  const response = await post('opener', data);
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
  for (const origin of [null, 'https://example.invalid']) {
    const response = await post('opener', form(), { origin });
    assert.equal(response.status, 403);
    privateResponse(response);
  }
});

test('sem marcação não cria; GESTOR é recusado mesmo marcado; dados do cliente não concedem permissão', async () => {
  const before = await db.workOrder.count();
  for (const account of ['employee', 'technician', 'outsider', 'admin', 'manager'] as const) {
    const data = form();
    data.set('podeAbrirOS', 'true');
    const response = await post(account, data);
    assert.equal(response.status, 404);
    privateResponse(response);
  }
  assert.equal(await db.workOrder.count(), before);
});

test('Paulo com marcação cria com PDF, recebe apenas id (201) e grava campos e autoria da sessão', async () => {
  const data = form();
  data.set('organizationId', 'organizacao-forjada');
  data.set('openedById', users.admin);
  data.set('status', 'CONCLUIDA');
  const response = await post('opener', data);
  assert.equal(response.status, 201);
  privateResponse(response);
  const body = await response.json();
  assert.deepEqual(Object.keys(body), ['id']);
  const stored = await db.workOrder.findUniqueOrThrow({
    where: { id: body.id },
    include: { attachment: true, events: true },
  });
  assert.equal(stored.organizationId, organizationId);
  assert.equal(stored.openedById, users.opener);
  assert.equal(stored.assigneeId, users.technician);
  assert.equal(stored.productType, 'Televisor');
  assert.equal(stored.productBrand, 'Marca fictícia');
  assert.equal(stored.productModel, 'Modelo de teste');
  assert.equal(stored.serialNumber, 'SERIE-TESTE');
  assert.equal(stored.reportedDefect, 'Não liga ao conectar na tomada.');
  assert.equal(stored.customerName, 'Cliente fictício de teste');
  assert.equal(stored.customerPhone, '+55 (91) 90000-0000');
  assert.equal(stored.status, 'ABERTA');
  assert.deepEqual(Buffer.from(stored.attachment!.data), pdfBytes);
  assert.equal(stored.events.length, 1);
  assert.equal(stored.events[0].type, 'CRIADA');
});

test('criador, Manutenção e ADMIN leem PDF com bytes originais e cabeçalhos seguros', async () => {
  const id = await create();
  for (const account of ['opener', 'technician', 'admin'] as const) {
    const response = await get(id, account);
    assert.equal(response.status, 200);
    privateResponse(response);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="pedido.pdf"');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdfBytes);
  }
});

test('outro técnico, funcionário e GESTOR não leem pedido; OS inexistente responde 404', async () => {
  const id = await create();
  for (const account of ['outsider', 'employee', 'manager'] as const) {
    const response = await get(id, account);
    assert.equal(response.status, 404);
    privateResponse(response);
  }
  assert.equal((await get('inexistente')).status, 404);
});

test('revogar marcação bloqueia novo POST antes do multipart, mas preserva leitura de quem abriu', async () => {
  const id = await create();
  await db.user.update({ where: { id: users.opener }, data: { podeAbrirOS: false } });
  try {
    assert.equal(
      (await post('opener', form(), { 'content-type': 'application/json' })).status,
      404,
    );
    assert.equal((await get(id, 'opener')).status, 200);
  } finally {
    await db.user.update({ where: { id: users.opener }, data: { podeAbrirOS: true } });
  }
});

test('serialNumber é opcional e MIME/extensão não substituem assinatura PDF', async () => {
  const data = form(new File([pdfBytes], 'pedido.txt', { type: 'text/plain' }));
  data.delete('serialNumber');
  const id = await create(data);
  assert.equal((await db.workOrder.findUniqueOrThrow({ where: { id } })).serialNumber, null);
  assert.equal((await get(id)).headers.get('content-type'), 'application/pdf');
});

test('PNG com extensão PDF é convertido e servido como WebP inline com nosniff', async () => {
  const bytes = await sharp({
    create: { width: 16, height: 16, channels: 3, background: '#123456' },
  })
    .png()
    .toBuffer();
  const id = await create(
    form(new File([new Uint8Array(bytes)], 'pedido.pdf', { type: 'application/pdf' })),
  );
  const response = await get(id);
  assert.equal(response.status, 200);
  privateResponse(response);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.match(response.headers.get('content-disposition') ?? '', /^inline(?:;|$)/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format, 'webp');
});

test('POST exige multipart e Content-Length válido até 5 MB + 64 KB', async () => {
  for (const [headers, status] of [
    [{ 'content-type': 'application/json' }, 415],
    [{ 'content-length': null }, 411],
    [{ 'content-length': 'inválido' }, 413],
    [{ 'content-length': '-1' }, 413],
    [{ 'content-length': String(5 * 1024 * 1024 + 64 * 1024 + 1) }, 413],
  ] as [Record<string, string | null>, number][]) {
    const response = await post('opener', form(), headers);
    assert.equal(response.status, status);
    privateResponse(response);
  }
});

test('multipart ilegível responde 400 com mensagem genérica', async () => {
  const { POST } = await import('../src/app/api/os/route');
  session.cookie = sessions.opener;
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

test('pedido ausente, vazio, repetido ou textual é recusado sem criar OS', async () => {
  const before = await db.workOrder.count();
  const duplicate = form();
  duplicate.append('attachment', new File([pdfBytes], 'segundo.pdf'));
  const text = form(null);
  text.set('attachment', 'pedido.pdf');
  for (const data of [
    form(null),
    form(new File([], '')),
    form(new File([], 'vazio.pdf')),
    duplicate,
    text,
  ]) {
    const response = await post('opener', data);
    assert.equal(response.status, 400);
    privateResponse(response);
  }
  assert.equal(await db.workOrder.count(), before);
});

test('PDF falso e campos inválidos não deixam OS parcial nem expõem dados pessoais na resposta', async () => {
  const before = await db.workOrder.count();
  const invalid = form();
  invalid.set('reportedDefect', 'curto');
  const fileField = form();
  fileField.set('customerName', new File([pdfBytes], 'campo.pdf'));
  for (const data of [
    form(new File(['<html>falso</html>'], 'pedido.pdf', { type: 'application/pdf' })),
    invalid,
    fileField,
  ]) {
    const response = await post('opener', data);
    assert.equal(response.status, 400);
    privateResponse(response);
    const body = await response.json();
    assert.equal(typeof body.error, 'string');
    assert.ok(!JSON.stringify(body).includes('Cliente fictício de teste'));
  }
  assert.equal(await db.workOrder.count(), before);
});

test('limites individuais do PDF e da imagem retornam 413 sem criar OS', async () => {
  const before = await db.workOrder.count();
  const pdf = Buffer.alloc(5 * 1024 * 1024 + 1);
  pdf.write('%PDF-');
  const image = Buffer.alloc(4 * 1024 * 1024 + 1);
  image.set([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const [bytes, type] of [
    [pdf, 'application/pdf'],
    [image, 'image/png'],
  ] as const) {
    const response = await post(
      'opener',
      form(new File([new Uint8Array(bytes)], 'pedido', { type })),
    );
    assert.equal(response.status, 413);
    privateResponse(response);
  }
  assert.equal(await db.workOrder.count(), before);
});
