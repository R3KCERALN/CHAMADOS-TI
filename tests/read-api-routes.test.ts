import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { NextRequest } from 'next/server';
import nextConfig from '../next.config';
import { proxy } from '../src/proxy';
import { db } from '../src/lib/db';
import { createApiKey, revokeApiKey } from '../src/lib/api-key';
import { respondReadApi } from '../src/lib/read-api';
import { apiFixture, call, type ApiFixture } from './read-api-fixtures';

let f: ApiFixture;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  f = await apiFixture();
});
after(() => db.$disconnect());

const newKey = async (org: ApiFixture = f) => createApiKey(org.admin.id, 'Outra integração');
const paths = () => ['chamados', 'chamados/1', 'indicadores', 'equipes'];

test('sem chave, malformada, desconhecida, revogada ou de organização inativa: 401 idêntico', async () => {
  const revoked = await newKey();
  await revokeApiKey(f.admin.id, revoked.id);
  const inactive = await apiFixture();
  await db.organization.update({
    where: { id: inactive.organizationId },
    data: { active: false },
  });
  const headers = [
    undefined,
    'Bearer',
    f.key,
    `Bearer cs_${randomBytes(32).toString('base64url')}`,
    `Bearer ${revoked.key}`,
    `Bearer ${inactive.key}`,
  ];
  const seen = new Set<string>();
  for (const path of [...paths(), 'chamados?limite=abc', 'chamados/abc'])
    for (const header of headers) {
      const response = await call(path, undefined, header);
      assert.equal(response.status, 401, `${path} ${header}`);
      seen.add(JSON.stringify([[...response.headers], await response.text()]));
    }
  assert.deepEqual(
    [...seen],
    [
      JSON.stringify([
        [
          ['cache-control', 'no-store'],
          ['content-type', 'application/json'],
        ],
        '{"erro":"Não autorizado."}',
      ]),
    ],
  );
});

test('acima do limite: 429 com Retry-After e sem cache', async () => {
  const { id, key } = await newKey();
  await db.apiKey.update({
    where: { id },
    data: { windowCount: 120, windowStartedAt: new Date() },
  });
  for (const path of paths()) {
    const response = await call(path, key);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const retry = Number(response.headers.get('retry-after'));
    assert.ok(Number.isInteger(retry) && retry >= 1 && retry <= 60, String(retry));
    assert.deepEqual(await response.json(), { erro: 'Limite de consultas excedido.' });
  }
});

test('sucesso, 400 e 404 não são cacheados', async () => {
  const ticket = await f.ticket();
  for (const [path, status] of [
    ['chamados', 200],
    [`chamados/${ticket.number}`, 200],
    ['indicadores', 200],
    ['equipes', 200],
    ['chamados?limite=0', 400],
    ['chamados/abc', 404],
    ['indicadores?periodo=nunca', 400],
    ['equipes?x=1', 400],
  ] as const) {
    const response = await call(path, f.key);
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
  }
});

test('erro inesperado vira 500 genérico, sem detalhe no corpo nem no log', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const response = await respondReadApi(
    new Request('http://localhost:3100/api/v1/chamados', {
      headers: { authorization: `Bearer ${f.key}` },
    }),
    async () => {
      throw new Error('segredo interno');
    },
  );
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { erro: 'Não foi possível concluir a operação.' });
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    [['read_api_failed']],
  );
});

test('só existe GET em /api/v1: os demais métodos ficam com o 405 do Next, sem cache', async () => {
  const root = new URL('../src/app/api/v1/', import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('route.ts'),
  );
  assert.equal(files.length, 4);
  for (const file of files) {
    const route = await import(new URL(file, root).href);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
      assert.equal(route[method], undefined, `${file} ${method}`);
    assert.equal(typeof route.GET, 'function');
  }
  const rules = await nextConfig.headers!();
  assert.deepEqual(rules.find((rule) => rule.source === '/api/v1/:path*')?.headers, [
    { key: 'Cache-Control', value: 'no-store' },
  ]);
});

test('o proxy não exige cookie de sessão nas rotas da API', () => {
  const response = proxy(new NextRequest('http://localhost:3100/api/v1/chamados'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-middleware-next'), '1');
  assert.equal(response.headers.get('location'), null);
});

test('nenhuma resposta traz campo proibido', async () => {
  const org = await apiFixture();
  const secret = (label: string) => `SENTINELA-${label}`;
  const person = (role: 'FUNCIONARIO' | 'GESTOR' | 'ADMIN', label: string) =>
    org.user(role, secret(label), {
      username: `sentinela.${label}`,
      passwordHash: secret(`hash-${label}`),
    });
  const requester = await person('FUNCIONARIO', 'solicitante');
  const opener = await person('GESTOR', 'abriu');
  const commenter = await person('FUNCIONARIO', 'comentou');
  // Former technicians: no longer TI/ADMIN, so their names stop appearing.
  const formerAssignee = await person('FUNCIONARIO', 'ex-responsavel');
  const formerSupport = await person('GESTOR', 'ex-apoio');
  const vehicle = await db.vehicle.create({
    data: {
      organizationId: org.organizationId,
      code: 'SNT1NELA9',
      description: secret('veiculo'),
    },
  });
  const identity = {
    requesterId: requester.id,
    requesterName: secret('nome-digitado'),
    openedByUserId: opener.id,
    departmentId: org.department.id,
    companyId: org.company.id,
    unitId: org.unit.id,
    categoryId: org.category.id,
    complexity: 'MEDIA' as const,
    startedAt: new Date(),
    assigneeId: org.tech.id,
  };
  const waiting = await org.ticket({
    ...identity,
    status: 'AGUARDANDO',
    waitingReason: 'PECA',
    waitingNote: secret('espera'),
  });
  const resolved = await org.ticket({
    ...identity,
    teamId: org.teams.frota,
    categoryId: null,
    vehicleId: vehicle.id,
    assigneeId: formerAssignee.id,
    status: 'RESOLVIDO',
    resolvedAt: new Date(),
    confirmationStatus: 'CONFIRMADA',
    confirmedAt: new Date(),
  });
  await db.ticketParticipant.createMany({
    data: [
      { ticketId: waiting.id, userId: formerSupport.id },
      { ticketId: waiting.id, userId: org.electrician.id },
    ],
  });
  const comment = await db.ticketComment.create({
    data: { ticketId: waiting.id, authorId: commenter.id, content: secret('comentario') },
  });
  const photo = await db.ticketPhoto.create({
    data: {
      organizationId: org.organizationId,
      ticketId: waiting.id,
      commentId: comment.id,
      kind: 'CHAT',
      uploadedById: commenter.id,
      mime: 'image/jpeg',
      size: 9,
      data: Buffer.from('SENTINELA'),
    },
  });
  const events = [];
  for (const data of [
    {
      ticketId: waiting.id,
      type: 'CRIADO' as const,
      actorId: opener.id,
      toStatus: 'NOVO' as const,
      metadata: { requesterName: secret('metadata-nome'), vehicleId: vehicle.id },
    },
    {
      ticketId: waiting.id,
      type: 'COMENTARIO' as const,
      actorId: commenter.id,
      metadata: { commentId: comment.id },
    },
    {
      ticketId: waiting.id,
      type: 'AGUARDANDO' as const,
      actorId: org.tech.id,
      toStatus: 'AGUARDANDO' as const,
      waitingReason: 'PECA' as const,
      note: secret('nota-evento'),
    },
    {
      ticketId: waiting.id,
      type: 'APOIO_ADICIONADO' as const,
      actorId: org.tech.id,
      targetUserId: formerSupport.id,
    },
    {
      ticketId: resolved.id,
      type: 'CRIADO' as const,
      actorId: opener.id,
      toStatus: 'NOVO' as const,
      note: secret('nota-criacao'),
    },
    {
      ticketId: resolved.id,
      type: 'RESOLVIDO' as const,
      actorId: formerAssignee.id,
      toStatus: 'RESOLVIDO' as const,
      note: 'Troquei o cabo de rede.',
    },
    {
      ticketId: resolved.id,
      type: 'CONFIRMADO' as const,
      actorId: requester.id,
      toStatus: 'RESOLVIDO' as const,
      note: secret('nota-confirmacao'),
    },
    {
      ticketId: resolved.id,
      type: 'REABERTO' as const,
      actorId: requester.id,
      targetUserId: formerAssignee.id,
      note: secret('motivo-recusa'),
    },
  ])
    events.push(await db.ticketEvent.create({ data }));

  const forbidden = [
    'sentinela',
    ...[requester, opener, commenter, formerAssignee, formerSupport].map((u) => u.id),
    ...[org.tech, org.admin, org.electrician].map((u) => u.username),
    'unused-read-api-hash',
    vehicle.id,
    vehicle.code,
    comment.id,
    photo.id,
    waiting.id,
    resolved.id,
    ...events.map((e) => e.id),
    org.company.cnpj,
  ];
  const bodies: Record<string, string> = {};
  for (const path of [
    'chamados',
    `chamados/${waiting.number}`,
    `chamados/${resolved.number}`,
    'indicadores',
    'equipes',
  ]) {
    const response = await call(path, org.key);
    assert.equal(response.status, 200, path);
    const body = await response.text();
    bodies[path] = body;
    for (const value of forbidden)
      assert.ok(!body.toLowerCase().includes(value.toLowerCase()), `${path} vazou ${value}`);
    for (const field of [
      'requester',
      'openedBy',
      'solicitante',
      'waitingNote',
      'note',
      'metadata',
      'vehicle',
      'veiculo',
      'username',
      'password',
      'comment',
      'cnpj',
    ])
      assert.ok(!body.includes(`"${field}`), `${path} tem o campo ${field}`);
  }
  // The data is really there; the absence above is not an empty response.
  assert.equal(JSON.parse(bodies.chamados).dados.length, 2);
  assert.equal(JSON.parse(bodies.indicadores).maisAntigos.length, 1);
  const detail = JSON.parse(bodies[`chamados/${resolved.number}`]);
  assert.equal(detail.relatorioResolucao, 'Troquei o cabo de rede.');
  assert.equal(detail.responsavel, null);
  const open = JSON.parse(bodies[`chamados/${waiting.number}`]);
  assert.deepEqual(
    open.apoios.map((a: { id: string }) => a.id),
    [org.electrician.id],
  );
});

test('consultar não altera chamado, evento, outbox nem revisão', async () => {
  const org = await apiFixture();
  const ticket = await org.ticket({
    status: 'RESOLVIDO',
    assigneeId: org.tech.id,
    startedAt: new Date(),
    resolvedAt: new Date(),
    confirmationStatus: 'PENDENTE',
    confirmationDueAt: new Date(Date.now() - 1000),
  });
  const snapshot = async () => ({
    organization: await db.organization.findUniqueOrThrow({
      where: { id: org.organizationId },
      select: { ticketRevision: true, updatedAt: true },
    }),
    users: await db.user.findMany({
      where: { organizationId: org.organizationId },
      select: { ticketRevision: true, updatedAt: true },
      orderBy: { id: 'asc' },
    }),
    tickets: await db.ticket.findMany({ where: { organizationId: org.organizationId } }),
    events: await db.ticketEvent.count(),
    deliveries: await db.pushDelivery.count(),
  });
  const before = await snapshot();
  for (const path of ['chamados', `chamados/${ticket.number}`, 'indicadores', 'equipes'])
    assert.equal((await call(path, org.key)).status, 200);
  assert.deepEqual(await snapshot(), before);
  const used = await db.apiKey.findUniqueOrThrow({ where: { id: org.keyId } });
  assert.equal(used.windowCount, 4);
  assert.ok(used.lastUsedAt);
});
