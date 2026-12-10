import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Client } from 'pg';

test('grants fecham API pública atual e futura e preservam app sem DDL nem alteração de histórico', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.match(url.pathname, /^\/central_test_/);
  const owner = new Client({ connectionString: url.href });
  await owner.connect();
  try {
    for (const role of ['central_test_anon', 'central_test_api_app']) {
      if (!(await owner.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount)
        await owner.query(`CREATE ROLE ${role}`);
    }
    await owner.query('GRANT SELECT ON "Ticket" TO central_test_anon');
    await owner.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO central_test_anon',
    );
    await owner.query(
      "CREATE FUNCTION central_test_public_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1'",
    );
    const grant = (roles: string) =>
      spawnSync(process.execPath, ['ops/database.mjs', 'grant'], {
        env: {
          ...process.env,
          POSTGRES_HOST: url.hostname,
          POSTGRES_PORT: url.port || '5432',
          POSTGRES_USER: decodeURIComponent(url.username),
          POSTGRES_PASSWORD: decodeURIComponent(url.password),
          POSTGRES_DB: url.pathname.slice(1),
          POSTGRES_SSL: 'disable',
          APP_DB_USER: 'central_test_api_app',
          APP_DB_PASSWORD: 'fake-test-only-password-1234567890',
          PUBLIC_API_ROLES: roles,
        },
        encoding: 'utf8',
        timeout: 15000,
      });
    const result = grant('central_test_anon');
    assert.equal(result.status, 0, result.stderr);
    const defaults = grant('');
    assert.equal(defaults.status, 0, defaults.stderr);
    const {
      rows: [rights],
    } = await owner.query(`SELECT
      has_table_privilege('central_test_anon','"Ticket"','SELECT') AS anon_read,
      has_schema_privilege('central_test_anon','public','USAGE') AS anon_schema,
      has_function_privilege('central_test_anon','central_test_public_probe()','EXECUTE') AS anon_function,
      has_table_privilege('central_test_api_app','"TicketEvent"','UPDATE') AS app_history_update,
      has_table_privilege('central_test_api_app','"_prisma_migrations"','SELECT') AS app_migrations,
      has_schema_privilege('central_test_api_app','public','CREATE') AS app_ddl,
      has_function_privilege('central_test_api_app','assert_org_reference(text,text,text)','EXECUTE') AS app_function,
      has_table_privilege('central_test_api_app','"Ticket"','SELECT') AS app_read`);
    assert.deepEqual(rights, {
      anon_read: false,
      anon_schema: false,
      anon_function: false,
      app_history_update: false,
      app_migrations: false,
      app_ddl: false,
      app_function: true,
      app_read: true,
    });
    const settings = await owner.query(
      "SELECT setconfig FROM pg_db_role_setting WHERE setrole=(SELECT oid FROM pg_roles WHERE rolname='central_test_api_app')",
    );
    assert.ok(settings.rows.some((r) => r.setconfig.includes('statement_timeout=30s')));
    await owner.query('CREATE TABLE central_test_future (id integer)');
    await owner.query(
      "CREATE FUNCTION central_test_future_function() RETURNS integer LANGUAGE sql AS 'SELECT 1'",
    );
    const future = await owner.query(
      "SELECT has_table_privilege('central_test_anon','central_test_future','SELECT') AS table_read, has_function_privilege('central_test_anon','central_test_future_function()','EXECUTE') AS function_execute",
    );
    assert.deepEqual(future.rows[0], { table_read: false, function_execute: false });
  } finally {
    await owner.query('DROP TABLE IF EXISTS central_test_future');
    await owner.query(
      'DROP FUNCTION IF EXISTS central_test_public_probe(), central_test_future_function()',
    );
    await owner.query('REASSIGN OWNED BY central_test_anon, central_test_api_app TO CURRENT_USER');
    await owner.query('DROP OWNED BY central_test_anon, central_test_api_app');
    await owner.query('DROP ROLE central_test_anon, central_test_api_app');
    await owner.end();
  }
});

test('grant reexecuta com dono sem SUPERUSER, como o postgres do Supabase', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.match(url.pathname, /^\/central_test_/);
  const admin = new Client({ connectionString: url.href });
  await admin.connect();
  const ownerRole = 'central_test_ops_owner';
  const appRole = 'central_test_ops_app';
  const ownerPassword = 'fake-test-only-owner-1234567890';
  try {
    await admin.query(
      // Same attributes as Supabase's postgres owner: no SUPERUSER, but CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS.
      `CREATE ROLE ${ownerRole} LOGIN NOSUPERUSER CREATEDB CREATEROLE REPLICATION BYPASSRLS PASSWORD '${ownerPassword}'`,
    );
    // Membership grants ownership of the migrated objects; SUPERUSER is never inherited.
    const {
      rows: [current],
    } = await admin.query('SELECT quote_ident(current_user) AS name');
    await admin.query(`GRANT ${current.name} TO ${ownerRole}`);
    for (const name of ['log_min_error_statement', 'log_statement', 'log_min_messages'])
      await admin.query(`GRANT SET ON PARAMETER ${name} TO ${ownerRole}`);
    const grant = () =>
      spawnSync(process.execPath, ['ops/database.mjs', 'grant'], {
        env: {
          ...process.env,
          POSTGRES_HOST: url.hostname,
          POSTGRES_PORT: url.port || '5432',
          POSTGRES_USER: ownerRole,
          POSTGRES_PASSWORD: ownerPassword,
          POSTGRES_DB: url.pathname.slice(1),
          POSTGRES_SSL: 'disable',
          APP_DB_USER: appRole,
          APP_DB_PASSWORD: 'fake-test-only-password-1234567890',
          PUBLIC_API_ROLES: '',
        },
        encoding: 'utf8',
        timeout: 15000,
      });
    assert.equal(grant().status, 0, 'primeira execução cria o papel');
    assert.equal(grant().status, 0, 'reexecução altera o papel existente');
    const {
      rows: [role],
    } = await admin.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1', [
      appRole,
    ]);
    assert.deepEqual(role, { rolsuper: false, rolbypassrls: false });
  } finally {
    for (const role of [appRole, ownerRole]) {
      if (!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount)
        continue;
      await admin.query(`REASSIGN OWNED BY ${role} TO CURRENT_USER`);
      await admin.query(`DROP OWNED BY ${role}`);
      await admin.query(`DROP ROLE ${role}`);
    }
    await admin.end();
  }
});

test('pool Vercel usa duas conexões e CA configurada sem perder verificação TLS', async () => {
  const { databasePoolConfig } = await import('../src/lib/db');
  const config = databasePoolConfig({
    APP_HOSTING: 'vercel',
    APP_ENV: 'production',
    DATABASE_URL: 'postgresql://fake:fake@db.example.invalid:6543/postgres?sslmode=require',
    DATABASE_SSL_CA: 'fake-test-only-ca',
  });
  assert.equal(config.max, 2);
  assert.equal('statement_timeout' in config, false);
  assert.deepEqual(config.ssl, { ca: 'fake-test-only-ca', rejectUnauthorized: true });
  assert.equal(new URL(config.connectionString!).searchParams.has('sslmode'), false);
  const local = databasePoolConfig({ APP_ENV: 'production' });
  assert.equal(local.max, 10);
  assert.equal(local.statement_timeout, 30000);
});

test('parâmetro ssl na URL não sobrescreve CA nem desativa TLS no driver', async () => {
  const { databasePoolConfig } = await import('../src/lib/db');
  for (const query of ['ssl=0', 'ssl=true']) {
    const config = databasePoolConfig({
      APP_HOSTING: 'vercel',
      DATABASE_SSL_CA: 'fake-test-only-ca',
      DATABASE_URL: `postgresql://fake:fake@db.example.invalid:6543/postgres?${query}`,
    });
    const client = new Client(config) as unknown as { connectionParameters: { ssl: unknown } };
    assert.deepEqual(client.connectionParameters.ssl, {
      ca: 'fake-test-only-ca',
      rejectUnauthorized: true,
    });
  }
});
