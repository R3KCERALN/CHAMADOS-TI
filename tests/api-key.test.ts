import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { db, databasePoolConfig } from '../src/lib/db';
import { AppError } from '../src/lib/errors';
import type { Role } from '../src/generated/prisma/client';
import { teamId } from './fixtures';
import {
  API_RATE_LIMIT_PER_MINUTE,
  ApiRateLimitError,
  authenticateApiKey,
  createApiKey,
  listApiKeys,
  revokeApiKey,
} from '../src/lib/api-key';

const sql = new Client(databasePoolConfig());

async function fixture() {
  const organization = await db.organization.create({ data: { name: 'Chaves de teste' } });
  const organizationId = organization.id;
  const ti = await teamId(organizationId, 'TI');
  const department = await db.department.create({ data: { organizationId, name: 'Suporte' } });
  const user = (role: Role) =>
    db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        name: 'Pessoa de teste',
        username: `api.${randomBytes(12).toString('hex')}`,
        passwordHash: 'unused-api-key-test-hash',
        mustChangePassword: false,
        role,
        teamId: role === 'TI' ? ti : null,
      },
    });
  return {
    organizationId,
    admin: await user('ADMIN'),
    tech: await user('TI'),
    manager: await user('GESTOR'),
    employee: await user('FUNCIONARIO'),
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
let local: Fixture, foreign: Fixture;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  await sql.connect();
  local = await fixture();
  foreign = await fixture();
});
after(async () => {
  await sql.end();
  await db.$disconnect();
});

const appError = (status: number, message?: string) => (error: unknown) => {
  assert.ok(error instanceof AppError);
  assert.equal(error.status, status);
  if (message) assert.equal(error.message, message);
  return true;
};
const unauthorized = appError(401, 'Não autorizado.');
const stored = (id: string) => db.apiKey.findUniqueOrThrow({ where: { id } });

test('ADMIN cria a chave e ela autentica na própria organização', async () => {
  const created = await createApiKey(local.admin.id, '  Synapse  ');
  assert.match(created.key, /^cs_[A-Za-z0-9_-]{43}$/);
  const row = await stored(created.id);
  assert.equal(row.name, 'Synapse');
  assert.equal(row.prefix, created.key.slice(0, 11));
  assert.equal(row.organizationId, local.organizationId);
  assert.equal(row.createdByUserId, local.admin.id);
  assert.equal(row.lastUsedAt, null);
  assert.equal(row.windowCount, 0);
  assert.deepEqual(await authenticateApiKey(`Bearer ${created.key}`), {
    keyId: created.id,
    organizationId: local.organizationId,
  });
});

test('o banco guarda só o hash da chave, nunca a chave em claro', async () => {
  const { id, key } = await createApiKey(local.admin.id, 'Só hash');
  const { rows } = await sql.query('SELECT row_to_json(k)::text AS data FROM "ApiKey" k');
  assert.ok(rows.length > 0);
  for (const { data } of rows) {
    assert.ok(!data.includes(key));
    assert.ok(!data.includes(key.slice(3)));
  }
  assert.equal((await stored(id)).keyHash, createHash('sha256').update(key).digest('hex'));
});

test('nome precisa ter de 2 a 60 caracteres sem contar espaços das pontas', async () => {
  const total = () => db.apiKey.count({ where: { organizationId: local.organizationId } });
  const before = await total();
  for (const name of ['', ' a ', 'a'.repeat(61), ' '.repeat(10), '😀'])
    await assert.rejects(createApiKey(local.admin.id, name), appError(400));
  assert.equal(await total(), before);
  for (const name of ['ab', 'a'.repeat(60)])
    assert.equal((await stored((await createApiKey(local.admin.id, name)).id)).name, name);
});

test('chave ausente, errada, malformada, revogada ou de organização inativa dá o mesmo 401', async () => {
  const { id, key } = await createApiKey(local.admin.id, 'Recusas');
  for (const header of [
    null,
    '',
    'Bearer',
    'Bearer ',
    key,
    `bearer ${key}`,
    `Basic ${key}`,
    `Bearer  ${key}`,
    `Bearer ${key} `,
    `Bearer ${key}\n`,
    `Bearer ${key.slice(3)}`,
    `Bearer ${key.slice(0, -1)}`,
    `Bearer cs_${randomBytes(32).toString('base64url')}`,
    `Bearer cs_${'x'.repeat(5000)}`,
    `Bearer ${(await stored(id)).keyHash}`,
  ])
    await assert.rejects(authenticateApiKey(header), unauthorized, String(header));
  assert.equal((await stored(id)).lastUsedAt, null);

  await revokeApiKey(local.admin.id, id);
  await assert.rejects(authenticateApiKey(`Bearer ${key}`), unauthorized);

  const inactive = await fixture();
  const orphan = await createApiKey(inactive.admin.id, 'Organização inativa');
  await authenticateApiKey(`Bearer ${orphan.key}`);
  const used = await stored(orphan.id);
  await db.organization.update({
    where: { id: inactive.organizationId },
    data: { active: false },
  });
  await assert.rejects(authenticateApiKey(`Bearer ${orphan.key}`), unauthorized);
  assert.deepEqual(await stored(orphan.id), used);
});

test('listar mostra só as chaves da organização, recentes primeiro e sem o hash', async () => {
  const owner = await fixture();
  const old = await createApiKey(owner.admin.id, 'Antiga');
  const recent = await createApiKey(owner.admin.id, 'Recente');
  await db.apiKey.update({
    where: { id: old.id },
    data: { createdAt: new Date('2026-01-01T00:00:00Z') },
  });
  await createApiKey(foreign.admin.id, 'De outra organização');
  const keys = await listApiKeys(owner.admin.id);
  assert.deepEqual(
    keys.map(({ id }) => id),
    [recent.id, old.id],
  );
  for (const row of keys)
    assert.deepEqual(Object.keys(row).sort(), [
      'createdAt',
      'id',
      'lastUsedAt',
      'name',
      'prefix',
      'revokedAt',
    ]);
});

test('revogar é idempotente e não alcança outra organização', async () => {
  const { id, key } = await createApiKey(local.admin.id, 'Revogável');
  await assert.rejects(revokeApiKey(foreign.admin.id, id), appError(404));
  await assert.rejects(revokeApiKey(local.admin.id, 'inexistente'), appError(404));
  assert.equal((await stored(id)).revokedAt, null);
  await authenticateApiKey(`Bearer ${key}`);

  await revokeApiKey(local.admin.id, id);
  const revoked = await stored(id);
  assert.ok(revoked.revokedAt);
  assert.equal(revoked.revokedByUserId, local.admin.id);
  await revokeApiKey(local.admin.id, id);
  assert.deepEqual(await stored(id), revoked);
});

test('TI, GESTOR e FUNCIONARIO recebem 403 em criar, listar e revogar', async () => {
  const { id } = await createApiKey(local.admin.id, 'Restrita');
  for (const { id: actorId } of [local.tech, local.manager, local.employee]) {
    await assert.rejects(createApiKey(actorId, 'Indevida'), appError(403));
    await assert.rejects(listApiKeys(actorId), appError(403));
    await assert.rejects(revokeApiKey(actorId, id), appError(403));
  }
  assert.equal((await stored(id)).revokedAt, null);
  assert.equal(await db.apiKey.count({ where: { name: 'Indevida' } }), 0);
});

test('ADMIN desativado não gerencia chaves', async () => {
  const owner = await fixture();
  const { id } = await createApiKey(owner.admin.id, 'Antes de sair');
  await db.user.update({ where: { id: owner.admin.id }, data: { active: false } });
  await assert.rejects(createApiKey(owner.admin.id, 'Depois de sair'), appError(401));
  await assert.rejects(listApiKeys(owner.admin.id), appError(401));
  await assert.rejects(revokeApiKey(owner.admin.id, id), appError(401));
});

test('a 121ª consulta no minuto dá 429 e a janela reabre após 60 s', async () => {
  assert.equal(API_RATE_LIMIT_PER_MINUTE, 120);
  const { id, key } = await createApiKey(local.admin.id, 'Limite');
  const other = await createApiKey(local.admin.id, 'Limite separado');
  const start = new Date('2026-12-31T12:00:00.000Z');
  const at = (ms: number) => new Date(start.getTime() + ms);
  const use = (ms: number) => authenticateApiKey(`Bearer ${key}`, at(ms));
  const limited = (retryAfterSeconds: number) => (error: unknown) => {
    assert.ok(error instanceof ApiRateLimitError);
    appError(429, 'Limite de consultas excedido.')(error);
    assert.equal(error.retryAfterSeconds, retryAfterSeconds);
    return true;
  };

  await use(0);
  let row = await stored(id);
  assert.deepEqual(row.lastUsedAt, start);
  assert.deepEqual(row.windowStartedAt, start);
  for (let i = 1; i < 120; i++) await use(i);
  row = await stored(id);
  assert.equal(row.windowCount, 120);
  assert.deepEqual(row.lastUsedAt, at(119));
  assert.deepEqual(row.windowStartedAt, start);

  await assert.rejects(use(500), limited(60));
  await assert.rejects(use(30_500), limited(30));
  await assert.rejects(use(59_999), limited(1));
  await assert.rejects(use(60_000), limited(1));
  // The limit belongs to each key, not to the organization.
  await authenticateApiKey(`Bearer ${other.key}`, at(500));

  await use(60_001);
  row = await stored(id);
  assert.equal(row.windowCount, 1);
  assert.deepEqual(row.windowStartedAt, at(60_001));
});

test('chamadas simultâneas não ultrapassam o limite', async () => {
  const { id, key } = await createApiKey(local.admin.id, 'Simultâneas');
  const now = new Date();
  const results = await Promise.allSettled(
    Array.from({ length: 150 }, () => authenticateApiKey(`Bearer ${key}`, now)),
  );
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(results.length - rejected.length, API_RATE_LIMIT_PER_MINUTE);
  for (const { reason } of rejected) assert.ok(reason instanceof ApiRateLimitError);
  assert.equal((await stored(id)).windowCount, 150);
});

const hash = () => randomBytes(32).toString('hex');
const insert = (values: {
  name?: string;
  keyHash?: string;
  createdByUserId?: string;
  revokedByUserId?: string;
}) =>
  sql.query(
    `INSERT INTO "ApiKey" (id,"organizationId",name,"keyHash",prefix,"createdByUserId","revokedByUserId")
     VALUES ($1,$2,$3,$4,'cs_AbCdEfGh',$5,$6)`,
    [
      randomUUID(),
      local.organizationId,
      values.name ?? 'Direto no banco',
      values.keyHash ?? hash(),
      values.createdByUserId ?? local.admin.id,
      values.revokedByUserId ?? null,
    ],
  );

test('CHECKs recusam nome fora do tamanho e hash que não seja SHA-256 hex', async () => {
  await insert({});
  for (const name of ['', ' a ', 'a'.repeat(61)])
    await assert.rejects(insert({ name }), { code: '23514', constraint: 'ApiKey_name_length' });
  for (const keyHash of ['', hash().slice(1), `${hash()}0`, 'g'.repeat(64), `${hash()}\n`])
    await assert.rejects(insert({ keyHash }), { code: '23514', constraint: 'ApiKey_keyHash_hex' });
  const keyHash = hash();
  await insert({ keyHash });
  await assert.rejects(insert({ keyHash }), { code: '23505', constraint: 'ApiKey_keyHash_key' });
});

test('trigger recusa usuários de outra organização e troca de organização', async () => {
  const mismatch = { code: '23514', message: 'Organizational reference mismatch' };
  await assert.rejects(insert({ createdByUserId: foreign.admin.id }), mismatch);
  await assert.rejects(insert({ revokedByUserId: foreign.admin.id }), mismatch);
  const { id } = await createApiKey(local.admin.id, 'Fronteira');
  for (const column of ['createdByUserId', 'revokedByUserId'])
    await assert.rejects(
      sql.query(`UPDATE "ApiKey" SET "${column}"=$1 WHERE id=$2`, [foreign.admin.id, id]),
      mismatch,
    );
  await assert.rejects(
    sql.query('UPDATE "ApiKey" SET "organizationId"=$1 WHERE id=$2', [foreign.organizationId, id]),
    { code: '23514', message: 'Organization is immutable' },
  );
});
