import pg from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const mode = process.argv[2];
if (!['migrate', 'bootstrap', 'grant'].includes(mode)) throw new Error('Invalid operation');
for (const key of [
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
  'APP_DB_USER',
  'APP_DB_PASSWORD',
]) {
  if (!process.env[key]) throw new Error(`Missing configuration: ${key}`);
}
const { POSTGRES_USER: owner, APP_DB_USER: user, APP_DB_PASSWORD: password } = process.env;
if (!/^[a-z][a-z0-9_]{2,62}$/.test(user) || user === owner.split('.')[0])
  throw new Error('Use a distinct application role');
const host = process.env.POSTGRES_HOST || 'db';
const port = process.env.POSTGRES_PORT || '5432';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw new Error('Invalid PostgreSQL port');
const url = new URL(`postgresql://${host}:${port}`);
if (url.hostname !== host || url.username || url.password || url.pathname !== '')
  throw new Error('Invalid PostgreSQL host');
const ssl = process.env.POSTGRES_SSL || 'disable';
url.searchParams.set('sslmode', 'disable');
if (!['disable', 'verify'].includes(ssl)) throw new Error('Invalid PostgreSQL SSL mode');
if (ssl === 'verify') {
  const ca = process.env.POSTGRES_SSL_CA_FILE;
  if (!ca) throw new Error('POSTGRES_SSL_CA_FILE is required');
  readFileSync(ca); // Fail before any operation when the trusted CA is unavailable.
  url.searchParams.set('sslmode', 'verify-full');
  url.searchParams.set('sslrootcert', resolve(ca));
}
const publicRoles = (process.env.PUBLIC_API_ROLES || 'anon,authenticated')
  .split(',')
  .map((r) => r.trim());
if (
  publicRoles.some(
    (r) => !/^[a-z][a-z0-9_]{2,62}$/.test(r) || r === user || r === owner.split('.')[0],
  )
)
  throw new Error('Invalid public API role');
url.username = owner;
url.password = process.env.POSTGRES_PASSWORD;
url.pathname = `/${process.env.POSTGRES_DB}`;
const client = new pg.Client({ connectionString: url.href });
try {
  await client.connect();
  if (mode !== 'grant') {
    const command =
      mode === 'migrate' ? ['prisma', 'migrate', 'deploy'] : ['tsx', 'prisma/seed.ts'];
    const childUrl = new URL(url);
    // Prisma Migrate's native connector uses sslcert for the server CA; pg uses sslrootcert.
    if (mode === 'migrate' && ssl === 'verify')
      childUrl.searchParams.set('sslcert', resolve(process.env.POSTGRES_SSL_CA_FILE));
    const result = spawnSync(`node_modules/.bin/${command[0]}`, command.slice(1), {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: childUrl.href },
    });
    if (result.status !== 0) throw new Error('Database operation failed');
  }
  await client.query('BEGIN');
  // Suppress all credential-bearing statements, including managed pgAudit/statistics.
  await client.query("SET LOCAL log_min_error_statement = 'panic'");
  await client.query("SET LOCAL log_statement = 'none'");
  await client.query("SET LOCAL log_min_messages = 'fatal'");
  for (const name of ['pg_stat_statements.track', 'pgaudit.log']) {
    const {
      rows: [setting],
    } = await client.query('SELECT current_setting($1, true) AS value', [name]);
    if (setting.value != null) await client.query(`SET LOCAL ${name} = 'none'`);
  }
  // quote_ident/quote_literal are evaluated in PostgreSQL, never interpolate raw credentials.
  const {
    rows: [quoted],
  } = await client.query('SELECT quote_ident($1) AS role, quote_literal($2) AS password', [
    user,
    password,
  ]);
  await client.query('SELECT pg_advisory_xact_lock(817215)');
  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [user]);
  // PostgreSQL 17 lets only superusers name SUPERUSER in ALTER ROLE; managed owners (Supabase) are not.
  await client.query(
    `${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${quoted.role} LOGIN ${exists.rowCount ? '' : 'NOSUPERUSER '}NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quoted.password}`,
  );
  const {
    rows: [attributes],
  } = await client.query('SELECT rolsuper FROM pg_roles WHERE rolname=$1', [user]);
  if (attributes.rolsuper) throw new Error('Application role must not be superuser');
  await client.query(`ALTER ROLE ${quoted.role} SET statement_timeout = '30s'`);
  // PUBLIC privileges are inherited by anon/authenticated; direct REVOKEs alone are insufficient.
  await client.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);
  await client.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC`);
  await client.query(`ALTER DEFAULT PRIVILEGES REVOKE ALL ON FUNCTIONS FROM PUBLIC`);
  for (const role of publicRoles) {
    const {
      rows: [publicRole],
    } = await client.query('SELECT quote_ident(rolname) AS name FROM pg_roles WHERE rolname=$1', [
      role,
    ]);
    if (!publicRole) continue;
    await client.query(`REVOKE ALL ON SCHEMA public FROM ${publicRole.name}`);
    for (const kind of ['TABLES', 'SEQUENCES', 'FUNCTIONS']) {
      await client.query(`REVOKE ALL ON ALL ${kind} IN SCHEMA public FROM ${publicRole.name}`);
      await client.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ${kind} FROM ${publicRole.name}`,
      );
    }
  }
  await client.query(`GRANT USAGE ON SCHEMA public TO ${quoted.role}`);
  await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${quoted.role}`);
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${quoted.role}`,
  );
  await client.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoted.role}`,
  );
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quoted.role}`);
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoted.role}`,
  );
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${quoted.role}`,
  );
  // Migration bookkeeping is never writable by the web process.
  await client.query(`REVOKE ALL ON TABLE "_prisma_migrations" FROM ${quoted.role}`);
  // Audit history is append-only for the web process: it only inserts and reads these rows.
  await client.query(
    `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "TicketEvent", "UserAudit", "TicketComment", "StockMovement", "StockReview", "StockItemAudit" FROM ${quoted.role}`,
  );
  await client.query('COMMIT');
  console.log(`database_${mode}_complete`);
} catch {
  console.error(`database_${mode}_failed`);
  process.exitCode = 1;
} finally {
  await client.end();
}
