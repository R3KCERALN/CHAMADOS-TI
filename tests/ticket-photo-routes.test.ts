import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import sharp from 'sharp';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../src/lib/config';
import { hashPassword, login } from '../src/lib/auth-service';
import { syntheticCnpj, teamId } from './fixtures';

// Só cookies() é substituído; login, sessão, processamento e persistência são reais.
const request = { cookie: '' };
(globalThis as Record<string, unknown>).__ticketPhotoRouteRequest = request;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  'server-only': stub('export {};'),
  'next/headers': stub(`
    const request = globalThis.__ticketPhotoRouteRequest;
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

type Viewer = 'solicitante' | 'tecnico' | 'outraEquipe' | 'gestor';
const sessions = {} as Record<Viewer, string>;
const users = {} as Record<Viewer, string>;
const origin = new URL(process.env.APP_URL || 'http://localhost:3000').origin;
let departmentId: string, companyId: string, ti: string;
let png: Buffer, jpeg: Buffer, webp: Buffer;

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  departmentId = (
    await db.department.create({ data: { organizationId, name: `Fotos ${randomUUID()}` } })
  ).id;
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: 'Filial de teste', cnpj: syntheticCnpj() },
    })
  ).id;
  ti = await teamId(organizationId, 'TI');
  const eletrica = await teamId(organizationId, 'ELETRICA');
  const password = process.env.TEST_PASSWORD!;
  const passwordHash = await hashPassword(password);
  for (const viewer of ['solicitante', 'tecnico', 'outraEquipe', 'gestor'] as const) {
    const username = `foto.${randomUUID().replaceAll('-', '')}`;
    users[viewer] = (
      await db.user.create({
        data: {
          organizationId,
          departmentId,
          primaryCompanyId: companyId,
          role: viewer === 'solicitante' ? 'FUNCIONARIO' : viewer === 'gestor' ? 'GESTOR' : 'TI',
          teamId: viewer === 'tecnico' ? ti : viewer === 'outraEquipe' ? eletrica : null,
          name: `Pessoa ${viewer}`,
          username,
          passwordHash,
          mustChangePassword: false,
        },
      })
    ).id;
    sessions[viewer] = (await login(username, password)).token;
  }
  const image = sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } });
  png = await image.clone().png().toBuffer();
  jpeg = await image.clone().jpeg().toBuffer();
  webp = await image.clone().webp().toBuffer();
});
after(() => db.$disconnect());

async function ticket(resolved = false) {
  return db.ticket.create({
    data: {
      organizationId,
      teamId: ti,
      companyId,
      requesterId: users.solicitante,
      openedByUserId: users.solicitante,
      requesterName: 'Solicitante de teste',
      description: 'Problema com foto',
      impact: 'BAIXO',
      status: resolved ? 'RESOLVIDO' : 'NOVO',
      assigneeId: resolved ? users.tecnico : null,
      startedAt: resolved ? new Date() : null,
      resolvedAt: resolved ? new Date() : null,
    },
  });
}

function form(intent = 'comentario', photos: Buffer[] = [png], content?: string) {
  const data = new FormData();
  data.set('intent', intent);
  if (content !== undefined) data.set('content', content);
  for (const bytes of photos) data.append('photo', new Blob([new Uint8Array(bytes)]), 'imagem.jpg');
  return data;
}

async function post(
  ticketId: string,
  body: FormData | string,
  as?: Viewer,
  overrides: Record<string, string | null> = {},
) {
  const { POST } = await import('../src/app/api/chamados/[id]/fotos/route');
  const encoded = new Request(`${origin}/api/chamados/${ticketId}/fotos`, {
    method: 'POST',
    body,
  });
  const bytes = await encoded.arrayBuffer();
  const headers = new Headers(encoded.headers);
  headers.set('origin', origin);
  headers.set('content-length', String(bytes.byteLength));
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(key);
    else headers.set(key, value);
  }
  request.cookie = as ? sessions[as] : '';
  return POST(new Request(encoded.url, { method: 'POST', headers, body: bytes }), {
    params: Promise.resolve({ id: ticketId }),
  });
}

async function get(ticketId: string, photoId: string, as?: Viewer) {
  const { GET } = await import('../src/app/api/chamados/[id]/fotos/[photoId]/route');
  request.cookie = as ? sessions[as] : '';
  return GET(new Request(`${origin}/api/chamados/${ticketId}/fotos/${photoId}`), {
    params: Promise.resolve({ id: ticketId, photoId }),
  });
}

async function uploadedPhoto() {
  const target = await ticket();
  assert.equal((await post(target.id, form(), 'solicitante')).status, 201);
  const photo = await db.ticketPhoto.findFirstOrThrow({ where: { ticketId: target.id } });
  return { target, photo };
}

async function assertNoWrites(ticketId: string) {
  assert.equal(await db.ticketComment.count({ where: { ticketId } }), 0);
  assert.equal(await db.ticketPhoto.count({ where: { ticketId } }), 0);
  assert.equal(await db.ticketEvent.count({ where: { ticketId } }), 0);
}

test('POST e GET sem sessão respondem 401 sem cache', async () => {
  for (const response of [
    await post(randomUUID(), form()),
    await get(randomUUID(), randomUUID()),
  ]) {
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

test('POST com origem diferente ou ausente responde 403 sem gravar', async () => {
  const target = await ticket();
  for (const origin of ['https://outro.example.invalid', null])
    assert.equal((await post(target.id, form(), 'solicitante', { origin })).status, 403);
  await assertNoWrites(target.id);
});

test('GESTOR não envia nem lê fotos operacionais', async () => {
  const { target, photo } = await uploadedPhoto();
  assert.equal((await post(target.id, form(), 'gestor')).status, 403);
  assert.equal((await get(target.id, photo.id, 'gestor')).status, 403);
  assert.equal(await db.ticketPhoto.count({ where: { ticketId: target.id } }), 1);
});

test('solicitante envia comentário com foto e recebe 201 com ok true', async () => {
  const target = await ticket();
  const response = await post(
    target.id,
    form('comentario', [png], 'Veja o defeito.'),
    'solicitante',
  );
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const comment = await db.ticketComment.findFirstOrThrow({ where: { ticketId: target.id } });
  assert.equal(comment.content, 'Veja o defeito.');
  assert.equal(comment.authorId, users.solicitante);
  const photo = await db.ticketPhoto.findFirstOrThrow({ where: { ticketId: target.id } });
  assert.equal(photo.commentId, comment.id);
  assert.equal(photo.kind, 'CHAT');
  assert.equal(photo.mime, 'image/webp');
  assert.equal(photo.organizationId, organizationId);
});

test('solicitante lê WebP com bytes e cabeçalhos privados', async () => {
  const { target, photo } = await uploadedPhoto();
  const response = await get(target.id, photo.id, 'solicitante');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-disposition') ?? '', /^inline(?:;|$)/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes, Buffer.from(photo.data));
  assert.equal((await sharp(bytes).metadata()).format, 'webp');
});

test('outra equipe recebe 404 na leitura e no envio', async () => {
  const { target, photo } = await uploadedPhoto();
  assert.equal((await get(target.id, photo.id, 'outraEquipe')).status, 404);
  assert.equal((await post(target.id, form(), 'outraEquipe')).status, 404);
  assert.equal(await db.ticketPhoto.count({ where: { ticketId: target.id } }), 1);
});

test('foto de outro chamado e foto inexistente respondem 404', async () => {
  const { target, photo } = await uploadedPhoto();
  assert.equal((await get((await ticket()).id, photo.id, 'solicitante')).status, 404);
  assert.equal((await get(target.id, randomUUID(), 'solicitante')).status, 404);
});

test('getAll preserva três arquivos e processa JPEG, PNG e WebP pelos bytes', async () => {
  const target = await ticket();
  assert.equal(
    (await post(target.id, form('comentario', [jpeg, png, webp]), 'solicitante')).status,
    201,
  );
  const photos = await db.ticketPhoto.findMany({ where: { ticketId: target.id } });
  assert.equal(photos.length, 3);
  for (const photo of photos) {
    assert.equal(photo.mime, 'image/webp');
    assert.equal((await sharp(photo.data).metadata()).format, 'webp');
  }
});

test('responsável envia fotos de resolução sem criar comentário', async () => {
  const target = await ticket(true);
  const response = await post(target.id, form('resolucao'), 'tecnico');
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { ok: true });
  const photo = await db.ticketPhoto.findFirstOrThrow({ where: { ticketId: target.id } });
  assert.equal(photo.kind, 'RESOLUCAO');
  assert.equal(photo.commentId, null);
  assert.equal(photo.uploadedById, users.tecnico);
  assert.equal(await db.ticketComment.count({ where: { ticketId: target.id } }), 0);
});

test('solicitante não anexa fotos de resolução', async () => {
  const target = await ticket(true);
  assert.equal((await post(target.id, form('resolucao'), 'solicitante')).status, 403);
  await assertNoWrites(target.id);
});

test('POST exige multipart e Content-Length válido dentro de 3 vezes 4 MB mais 64 KB', async () => {
  const target = await ticket();
  for (const [headers, status] of [
    [{ 'content-type': 'application/json' }, 415],
    [{ 'content-length': null }, 411],
    [{ 'content-length': '-1' }, 413],
    [{ 'content-length': 'abc' }, 413],
    [{ 'content-length': '12648449' }, 413],
  ] as const)
    assert.equal((await post(target.id, form(), 'solicitante', headers)).status, status);
  await assertNoWrites(target.id);
  assert.equal(
    (await post(target.id, form(), 'solicitante', { 'content-length': '12648448' })).status,
    201,
  );
});

test('multipart malformado responde 400 sem gravar', async () => {
  const target = await ticket();
  const response = await post(target.id, 'inválido', 'solicitante', {
    'content-type': 'multipart/form-data; boundary=ausente',
  });
  assert.equal(response.status, 400);
  await assertNoWrites(target.id);
});

test('intent ausente, desconhecido ou arquivo responde 400 sem gravar', async () => {
  const target = await ticket();
  for (const value of [undefined, 'outro', new Blob(['comentario'])]) {
    const data = form();
    data.delete('intent');
    if (value !== undefined) data.set('intent', value);
    assert.equal((await post(target.id, data, 'solicitante')).status, 400);
  }
  await assertNoWrites(target.id);
});

test('content opcional aceita vazio e 3000 caracteres; recusa 3001 ou arquivo', async () => {
  const target = await ticket();
  for (const content of [undefined, '', 'a'.repeat(3000)]) {
    assert.equal(
      (await post(target.id, form('comentario', [png], content), 'solicitante')).status,
      201,
    );
  }
  const invalidTarget = await ticket();
  for (const content of ['a'.repeat(3001), new Blob(['texto'])]) {
    const data = form();
    data.set('content', content);
    assert.equal((await post(invalidTarget.id, data, 'solicitante')).status, 400);
  }
  await assertNoWrites(invalidTarget.id);
});

test('POST exige de um a três arquivos no campo photo, sem escrita parcial', async () => {
  const target = await ticket();
  const wrongField = form('comentario', []);
  wrongField.set('photos', new Blob([new Uint8Array(png)]), 'foto.png');
  const textPhoto = form();
  textPhoto.append('photo', 'não é arquivo');
  for (const data of [
    form('comentario', []),
    form('comentario', [png, png, png, png]),
    wrongField,
    textPhoto,
  ])
    assert.equal((await post(target.id, data, 'solicitante')).status, 400);
  await assertNoWrites(target.id);
});

test('foto inválida ou maior que 4 MB recusa todo o lote', async () => {
  const target = await ticket();
  for (const bytes of [Buffer.from('GIF89a'), Buffer.from('%PDF-1.7'), Buffer.alloc(4194305)])
    assert.equal(
      (await post(target.id, form('comentario', [png, bytes]), 'solicitante')).status,
      400,
    );
  await assertNoWrites(target.id);
});
