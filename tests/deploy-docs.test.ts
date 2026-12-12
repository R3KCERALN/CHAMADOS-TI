import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('runbook documenta ambiente, conexão e ordem segura do deploy Vercel', () => {
  const doc = readFileSync('docs/production.md', 'utf8');
  assert.ok(doc.indexOf('Vercel + Supabase') < doc.indexOf('VPS Linux (alternativa)'));
  for (const term of [
    'sa-east-1',
    'gru1',
    'Fluid compute',
    '6543',
    '5432',
    'central_app.<project-ref>',
    'Data API',
    'DATABASE_SSL_CA',
    'GET /api/operacao/agendada',
    'CRON_SECRET',
    'BYPASSRLS',
  ])
    assert.ok(doc.includes(term), term);
  const backup = doc.indexOf('supabase db dump');
  const migrate = doc.indexOf('node ops/database.mjs migrate');
  const deploy = doc.indexOf('vercel deploy --prod');
  assert.ok(backup >= 0 && migrate > backup && deploy > migrate);
  assert.ok(doc.includes('--data-only'));
});
test('orientações e exemplo de ambiente preservam contrato do modo Vercel', () => {
  const agents = readFileSync('AGENTS.md', 'utf8');
  assert.ok(agents.includes('GET /api/operacao/agendada'));
  assert.ok(agents.includes('30 s em produção'));
  const env = readFileSync('.env.example', 'utf8');
  for (const name of [
    'APP_HOSTING',
    'APP_ENV',
    'APP_DOMAIN',
    'CRON_SECRET',
    'DATABASE_SSL_CA',
    'POSTGRES_HOST',
    'POSTGRES_SSL',
    'POSTGRES_SSL_CA_FILE',
    'PUBLIC_API_ROLES',
    'APP_DB_USER',
    'APP_DB_PASSWORD',
  ])
    assert.match(env, new RegExp(`^${name}=`, 'm'));
  assert.ok(readFileSync('README.md', 'utf8').includes('Vercel + Supabase'));
});
