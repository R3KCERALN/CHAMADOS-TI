import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateProductionConfig } from '../src/lib/production-config';
const valid = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://app:example@db/production',
  APP_URL: 'https://support.example.invalid',
  APP_DOMAIN: 'support.example.invalid',
  APP_ORGANIZATION_ID: 'initial-organization',
  APP_TIMEZONE: 'America/Belem',
  COOKIE_SECURE: 'true',
  PUSH_WORKER_ENABLED: 'true',
  VAPID_PUBLIC_KEY: 'validated-by-pushConfig',
  VAPID_PRIVATE_KEY: 'validated-by-pushConfig',
  VAPID_SUBJECT: 'mailto:example@example.invalid',
};
test('production configuration rejects unsafe URLs, cookies, demo and missing worker config', () => {
  assert.doesNotThrow(() => validateProductionConfig(valid));
  for (const change of [
    { APP_URL: 'http://support.example.invalid' },
    { APP_DOMAIN: 'other.example.invalid' },
    { APP_URL: 'https://support.example.invalid/path' },
    { COOKIE_SECURE: 'false' },
    { SEED_DEMO: 'true' },
    { APP_ORGANIZATION_ID: '' },
    { VAPID_PRIVATE_KEY: '' },
    { PUSH_WORKER_ENABLED: 'false' },
    { DATABASE_URL: 'postgresql://app:secret@db/central_suporte_demo' },
  ])
    assert.throws(() => validateProductionConfig({ ...valid, ...change }));
  assert.doesNotThrow(() => validateProductionConfig({ NODE_ENV: 'production' }));
});

test('modo Vercel exige CRON_SECRET longo e dispensa o worker persistente', () => {
  const vercel = {
    ...valid,
    APP_HOSTING: 'vercel',
    PUSH_WORKER_ENABLED: undefined,
    CRON_SECRET: 'x'.repeat(32),
  };
  assert.doesNotThrow(() => validateProductionConfig(vercel));
  for (const CRON_SECRET of [undefined, '', 'x'.repeat(31)])
    assert.throws(() => validateProductionConfig({ ...vercel, CRON_SECRET }));
  assert.throws(() => validateProductionConfig({ ...vercel, VAPID_PRIVATE_KEY: '' }));
  assert.throws(() => validateProductionConfig({ ...valid, PUSH_WORKER_ENABLED: 'false' }));
});

test('IP do login vem do cabeçalho certo em cada hospedagem', async () => {
  const { loginAddress } = await import('../src/lib/hosting');
  const vercel = { APP_ENV: 'production', APP_HOSTING: 'vercel' };
  const vps = { APP_ENV: 'production' };
  assert.equal(
    loginAddress(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }), vercel),
    '203.0.113.7',
  );
  assert.equal(loginAddress(new Headers(), vercel), null);
  assert.equal(loginAddress(new Headers({ 'x-client-ip': '198.51.100.2' }), vercel), null);
  assert.equal(loginAddress(new Headers({ 'x-client-ip': '198.51.100.2' }), vps), '198.51.100.2');
  assert.equal(loginAddress(new Headers({ 'x-client-ip': '198.51.100.2' }), {}), undefined);
});

test('production IP throttle is persistent and rejects forged or missing addresses', async () => {
  const { limitLoginAddress } = await import('../src/lib/login-ip-throttle');
  const { db } = await import('../src/lib/db');
  const { createHash } = await import('node:crypto');
  const { APP_ORGANIZATION_ID } = await import('../src/lib/config');
  const address = '192.0.2.231';
  const key = createHash('sha256').update(`ip:${APP_ORGANIZATION_ID}:${address}`).digest('hex');
  await assert.rejects(limitLoginAddress(null));
  await assert.rejects(limitLoginAddress('192.0.2.1, 192.0.2.2'));
  await db.loginThrottle.upsert({
    where: { key },
    create: { key, attempts: 99, expiresAt: new Date(Date.now() + 60000) },
    update: { attempts: 99, expiresAt: new Date(Date.now() + 60000) },
  });
  await limitLoginAddress(address);
  await assert.rejects(limitLoginAddress(address), /Muitas tentativas/);
  await db.loginThrottle.update({ where: { key }, data: { expiresAt: new Date(0) } });
  await limitLoginAddress(address);
  await db.loginThrottle.delete({ where: { key } });
});

test('endereço do limite de login agrupa IPv6 por /64 e reconhece IPv4 mapeado', async () => {
  const { loginThrottleAddress } = await import('../src/lib/login-ip-throttle');
  for (const [address, expected] of [
    ['192.0.2.1', '192.0.2.1'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2::1', '2001:db8:1:2::/64'],
    ['2001:0db8:0001:0002::9', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::1%eth0', '2001:db8:1:2::/64'],
    ['2001:db8:1:2:3:4:192.0.2.1', '2001:db8:1:2::/64'],
    ['2001:db8:1:3::1', '2001:db8:1:3::/64'],
    ['1::', '1:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['::ffff:c000:201', '192.0.2.1'],
  ])
    assert.equal(loginThrottleAddress(address), expected, address);
});

test('limite por IP conta a mesma /64 em conjunto e não mistura outras redes', async () => {
  const { limitLoginAddress } = await import('../src/lib/login-ip-throttle');
  const { db } = await import('../src/lib/db');
  const { createHash } = await import('node:crypto');
  const { APP_ORGANIZATION_ID } = await import('../src/lib/config');
  const hashKey = (network: string) =>
    createHash('sha256').update(`ip:${APP_ORGANIZATION_ID}:${network}`).digest('hex');
  const key = hashKey('2001:db8:5:6::/64');
  await db.loginThrottle.create({
    data: { key, attempts: 99, expiresAt: new Date(Date.now() + 60000) },
  });
  await limitLoginAddress('2001:db8:5:6::1');
  await assert.rejects(limitLoginAddress('2001:db8:5:6:ffff::2'), /Muitas tentativas/);
  await limitLoginAddress('2001:db8:5:7::1');
  await db.loginThrottle.deleteMany({
    where: { key: { in: [key, hashKey('2001:db8:5:7::/64')] } },
  });
});

test('HSTS só em produção', async () => {
  const { default: config } = await import('../next.config');
  const previous = process.env.APP_ENV;
  try {
    process.env.APP_ENV = 'production';
    const production = await config.headers!();
    assert.deepEqual(
      production
        .find((entry) => entry.source === '/:path*')
        ?.headers.find((header) => header.key === 'Strict-Transport-Security'),
      { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
    );
    delete process.env.APP_ENV;
    const local = await config.headers!();
    assert.equal(
      local
        .find((entry) => entry.source === '/:path*')
        ?.headers.some((header) => header.key === 'Strict-Transport-Security'),
      false,
    );
  } finally {
    if (previous === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = previous;
  }
});
test('proxy bloqueia otimizador e seus subcaminhos', async () => {
  const { proxy } = await import('../src/proxy');
  const { NextRequest } = await import('next/server');
  for (const path of ['/_next/image', '/_next/image/test'])
    assert.equal(proxy(new NextRequest(`https://example.invalid${path}`)).status, 404);
});

test('polling usa 30 s em produção e 5 s fora dela', async () => {
  const { execFileSync } = await import('node:child_process');
  for (const [environment, interval] of [
    ['production', '30000'],
    ['development', '5000'],
  ]) {
    const result = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        "import { LIVE_POLL_MS } from './src/lib/config.ts'; console.log(LIVE_POLL_MS)",
      ],
      { env: { ...process.env, APP_ENV: environment }, encoding: 'utf8' },
    );
    assert.equal(result.trim(), interval);
  }
});

test('segredo agendado recusa espaços e caracteres incompatíveis com cabeçalhos', async () => {
  const { scheduledAuthorized } = await import('../src/lib/scheduled-run');
  for (const secret of [
    ' '.repeat(32),
    'x'.repeat(32) + '\n',
    'x'.repeat(16) + ' ' + 'x'.repeat(16),
  ]) {
    assert.throws(() =>
      validateProductionConfig({ ...valid, APP_HOSTING: 'vercel', CRON_SECRET: secret }),
    );
    assert.equal(scheduledAuthorized(`Bearer ${secret}`, secret), false);
  }
});
test('Vercel mantém exigência de cada campo VAPID', () => {
  for (const field of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'])
    assert.throws(() =>
      validateProductionConfig({
        ...valid,
        APP_HOSTING: 'vercel',
        CRON_SECRET: 'fake-test-secret-'.repeat(3),
        [field]: '',
      }),
    );
});
test('limite JSON recusa Content-Length acima de 256 KiB e permite stream sem tamanho', async () => {
  const { verifyJsonContentLength } = await import('../src/lib/request-size');
  assert.throws(
    () => verifyJsonContentLength(new Headers({ 'content-length': String(256 * 1024 + 1) })),
    { status: 413 },
  );
  assert.throws(() => verifyJsonContentLength(new Headers({ 'content-length': '-1' })), {
    status: 413,
  });
  assert.doesNotThrow(() =>
    verifyJsonContentLength(new Headers({ 'content-length': String(256 * 1024) })),
  );
  assert.doesNotThrow(() => verifyJsonContentLength(new Headers()));
});

test('scripts de demonstração recusam rodar fora de central_suporte_demo ou sem SEED_DEMO, antes de qualquer escrita', async () => {
  const { spawnSync } = await import('node:child_process');
  // Nenhum destes bancos é conectado: a guarda dispara antes de qualquer acesso.
  const base = new URL(process.env.DATABASE_URL!);
  const other = new URL(base);
  other.pathname = '/central_test_refusal';
  const refused = 'postgresql://nobody:nobody@127.0.0.1:1/central_suporte_demo';
  const expected =
    /Seed fictício permitido somente com SEED_DEMO=true no banco central_suporte_demo/;
  for (const script of ['prisma/demo-fleet.ts', 'prisma/seed-demo.ts'])
    for (const env of [
      { DATABASE_URL: other.toString(), SEED_DEMO: 'true', DEMO_PASSWORD: 'senha-de-teste-123' },
      { DATABASE_URL: refused, SEED_DEMO: 'false', DEMO_PASSWORD: 'senha-de-teste-123' },
      { DATABASE_URL: refused, SEED_DEMO: '', DEMO_PASSWORD: 'senha-de-teste-123' },
    ]) {
      const result = spawnSync(process.execPath, ['--import', 'tsx', script], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: 60000,
      });
      assert.notEqual(result.status, 0, script);
      assert.match(result.stderr, expected, script);
    }
  const missingPassword = spawnSync(process.execPath, ['--import', 'tsx', 'prisma/demo-fleet.ts'], {
    env: { ...process.env, DATABASE_URL: refused, SEED_DEMO: 'true', DEMO_PASSWORD: '' },
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.notEqual(missingPassword.status, 0);
  assert.match(missingPassword.stderr, /Configure DEMO_PASSWORD/);
});
