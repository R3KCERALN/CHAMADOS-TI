# Deploy Vercel + Supabase (MVP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the Central de Suporte on Vercel Hobby (app) and Supabase Free (PostgreSQL) without changing business rules, staying within the free limits for 15 concurrent people.

**Architecture:** An explicit hosting mode (`APP_HOSTING=vercel`) replaces what the VPS did:
- `setInterval` workers become `after()` plus a scheduled POST every 15 min;
- the Caddy client IP becomes the IP Vercel provides;
- the Caddy headers and limits move into the app.

The database keeps the owner/`central_app` split. It also closes the Supabase public roles, and the runtime connects through the transaction pooler.

**Tech Stack:** Next.js 16 (webpack), Prisma 7 + adapter-pg, PostgreSQL 17 (Supabase), sharp, node:test via tsx, Playwright, Vercel CLI.

**Spec:** `docs/superpowers/specs/2026-11-12-deploy-vercel-supabase-design.md`

## Global Constraints

- Hosting mode is `APP_HOSTING=vercel`. Without it, the current VPS/local behavior must stay byte-for-byte the same in effect: `setInterval` workers, `x-client-ip`, `PUSH_WORKER_ENABLED`.
- The scheduled endpoint is `POST /api/operacao/agendada`. It authenticates with `Authorization: Bearer <CRON_SECRET>`, compared in constant time. `CRON_SECRET` has at least 32 characters. There is no session and no Origin check.
- Ruling, a deviation from the spec: the spec assumed the scheduler only calls with GET. Vercel Schedules default to POST (`requestMethod`), so the endpoint is POST and the "never GET" rule stays intact. The AGENTS.md exception covers only replacing Origin with the bearer secret on this one route.
- Schedule: `*/15 * * * *` in `vercel.json` `schedules`, not the legacy `crons`. Region `["gru1"]`.
- Polling is `30000` ms when `APP_ENV=production` and `5000` ms otherwise.
- Photo limits:
  - input at most `4 * 1024 * 1024` bytes;
  - target stored size at most `400 * 1024` bytes;
  - hard cap `2 * 1024 * 1024` bytes (DB CHECK);
  - longest side at most 1600 px;
  - retention unchanged (1 year).
- Error copy:
  - `A foto passa de 4 MB. Tire um print menor ou reduza a imagem.`
  - Form hint: `JPEG, PNG ou WebP, até 4 MB.`
- Pool: in Vercel mode `max: 2` and no `statement_timeout` client option. `statement_timeout` is set on the role as `30s`.
- Supabase public API roles default to `anon,authenticated`, configurable through `PUBLIC_API_ROLES`. They lose all privileges on `public`, current and default.
- Production env vars live only in the Vercel **Production** environment. Previews never get the production `DATABASE_URL`.
- The JSON API body cap the spec asks for is already met: `src/app/api/push/subscriptions/route.ts` stops at 4096 bytes and there is no other JSON POST. No change is needed.
- AGENTS.md rules stay in force: tests only on `central_test_*` through `npm test`, Server Actions with Origin checks, organization taken from the actor, append-only history, incremental migrations. No new migration is expected in this plan.

## Review Focus

1. **The scheduled run and an `after()` dispatch hit the same outbox at the same time.** Each delivery must still be sent exactly once, which the lease guarantees. Test in Task 2.
2. **`CRON_SECRET` unset or empty in Vercel mode.** A request with `Authorization: Bearer ` (empty) must be refused, never treated as matching an empty secret. Test in Task 2.
3. **`x-forwarded-for` missing, or carrying several comma-separated values, on Vercel.** If it is missing, login must refuse with the existing "Origem de acesso inválida." (403). If it has several values, the first one is used. Test in Task 1.
4. **The phone's browser cannot decode the chosen file** (for example HEIC). The client resize must fall back to sending the original file. The person then sees the server's message, not a silent stuck form. Test in Task 3 (E2E).
5. **A large outbox backlog when the scheduled run starts.** The run must stop within its time budget and leave the rest pending for the next run, never run into the 300 s function limit. Test in Task 2.

## Model and effort per task

| Task | Model | Effort | Why |
|---|---|---|---|
| 1 Hosting mode, config, login IP | Sonnet 5.5 | high | permissions/login boundary |
| 2 Scheduled run, `after()`, worker | Opus 5.5 | high | push outbox concurrency, production |
| 3 Photo 4 MB / 400 KB / client resize | Sonnet 5.5 | high | upload boundary + UI |
| 4 Polling, HSTS, `/_next/image` | Sonnet 5.5 | medium | config + small UI |
| 5 Database script and pool for Supabase | Opus 5.5 | high | grants/roles, hard to undo |
| 6 Docs and AGENTS.md | Haiku 4.5 | low | text |
| 7 Create projects and deploy (interactive, with the user) | Opus 5.5 | high | production, irreversible |

---

### Task 1: Hosting mode, production config and login IP

**Files:**
- Create: `src/lib/hosting.ts`
- Modify: `src/lib/production-config.ts`, `src/app/actions.ts:51-58` (loginAction address)
- Test: `tests/production.test.ts`

**Interfaces:**
- Produces:
  - `isVercel(env?: Record<string, string | undefined>): boolean`, which is true iff `env.APP_HOSTING === 'vercel'`.
  - `loginAddress(headers: Headers, env?): string | null | undefined`:
    - `undefined` when `env.APP_ENV !== 'production'`;
    - in Vercel mode, the first comma-separated value of `x-forwarded-for`, trimmed, or `null`;
    - otherwise `x-client-ip`, or `null`.

- [ ] **Step 1: Write the failing tests** in `tests/production.test.ts`:
  - `test('modo Vercel exige CRON_SECRET longo e dispensa o worker persistente')`:
    - `validateProductionConfig({ ...valid, APP_HOSTING: 'vercel', PUSH_WORKER_ENABLED: undefined, CRON_SECRET: 'x'.repeat(32) })` does not throw;
    - with `CRON_SECRET` missing, `''` or `'x'.repeat(31)`, it throws;
    - VPS mode still throws with `PUSH_WORKER_ENABLED: 'false'`.
  - `test('IP do login vem do cabeçalho certo em cada hospedagem')`:
    - Vercel production with `x-forwarded-for: '203.0.113.7, 10.0.0.1'` gives `'203.0.113.7'`;
    - Vercel production with no header gives `null`;
    - Vercel production with `x-client-ip` only gives `null`;
    - VPS production with `x-client-ip: '198.51.100.2'` gives `'198.51.100.2'`;
    - `APP_ENV` unset gives `undefined`.
- [ ] **Step 2:** `npm test -- tests/production.test.ts`. Expected: FAIL (`hosting` module missing, Vercel config rejected).
- [ ] **Step 3:** Implement `src/lib/hosting.ts`. In `validateProductionConfig`, Vercel mode replaces the `PUSH_WORKER_ENABLED` requirement with `CRON_SECRET?.length >= 32`; the VAPID checks remain. `loginAction` uses `loginAddress(await headers())`. The rest of the flow (`limitLoginAddress` when the address is not `undefined`) stays the same.
- [ ] **Step 4:** `npm test -- tests/production.test.ts` passes. `npm run typecheck` exits 0.
- [ ] **Step 5:** Commit `feat(deploy): modo de hospedagem Vercel e IP do login`.

### Task 2: Scheduled run, `after()` dispatch, worker off on Vercel

**Files:**
- Create: `src/lib/scheduled-run.ts`, `src/lib/push-dispatch.ts`, `src/app/api/operacao/agendada/route.ts`, `vercel.json`
- Modify:
  - `src/lib/push-worker.ts`: extract the hourly cleanup into an export;
  - `src/instrumentation.ts`;
  - `src/app/actions.ts`: `createTicketAction`, `ticketAction`, `stockAction`, after a successful mutation;
  - `src/app/api/estoque/uso-avulso/route.ts`: after success.
- Test: `tests/scheduled.test.ts` (new)

**Interfaces:**
- Consumes: `isVercel` (Task 1), `dispatchPushBatch(sender?: PushSender): Promise<number>`, `purgeExpiredPhotos(now?, limit?): Promise<number>`.
- Produces:
  - `cleanupPushBookkeeping(): Promise<void>`: the two DELETEs currently inline in `startPushWorker`, unchanged. `startPushWorker` calls it.
  - `scheduledAuthorized(authorization: string | null, secret?: string): boolean`. It is false when `secret` is falsy or shorter than 32 characters. Otherwise it is a constant-time comparison of SHA-256 digests of `authorization` and `` `Bearer ${secret}` ``.
  - `runScheduledMaintenance(options?: { dispatch?: () => Promise<number>; now?: Date; budgetMs?: number }): Promise<{ pushJobs: number; photosPurged: number; databaseBytes: number }>`:
    - `dispatch` defaults to `() => dispatchPushBatch()`; tests pass a stub or `() => dispatchPushBatch(fake)`;
    - loops `dispatch` while it returns > 0 and the elapsed time is below `budgetMs` (default `120000`);
    - always runs at least one batch;
    - then `cleanupPushBookkeeping()`, `purgeExpiredPhotos(now)` and `SELECT pg_database_size(current_database())`.
  - `schedulePushDispatch(): void`. In Vercel mode it calls `after(() => dispatchPushBatch().catch(() => console.error('push_dispatch_failed')))`; otherwise it does nothing, because the persistent worker handles it.
  - Route `POST`:
    - 401 with an empty body when not authorized;
    - otherwise runs the maintenance, logs one line `scheduled_run pushJobs=… photosPurged=… databaseBytes=…`, and returns 200 JSON with the counts;
    - `Cache-Control: no-store`;
    - `export const maxDuration = 300`.
- `vercel.json`: `{"$schema":"https://openapi.vercel.sh/vercel.json","regions":["gru1"],"schedules":{"manutencao":{"schedule":"*/15 * * * *","path":"/api/operacao/agendada","requestMethod":"POST"}}}`.
- `src/instrumentation.ts`: when `isVercel()`, skip `startPushWorker()` and `startStockMaintenance()`. Validation is unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/scheduled.test.ts`. Use the existing outbox fixtures and fake sender patterns from `tests/notifications.test.ts`.
  - `scheduledAuthorized` refuses:
    - `(null, s)`, `('Bearer ', '')`, `('Bearer ', undefined)`;
    - `('Bearer ' + s.slice(1), s)`;
    - `('bearer ' + s, s)`;
    - `('Bearer ' + 'x'.repeat(31), 'x'.repeat(31))`.

    It accepts `('Bearer ' + s, s)` with `s = 'k'.repeat(40)`.
  - `runScheduledMaintenance({ dispatch: () => dispatchPushBatch(fake) })` sends a queued delivery (`pushJobs >= 1`, the delivery leaves PENDING). It purges a photo whose review expired, using the stock-photo fixtures with `now` set 1 year + 1 day after the review. It returns `databaseBytes > 0`.
  - Review Focus 1: two concurrent `dispatchPushBatch(fake)` calls over one queued delivery result in the fake sender being called exactly once.
  - Review Focus 5:
    - a `dispatch` stub that always returns 5 is called exactly once with `budgetMs: 0`;
    - a stub returning 5, 5, 0 is called exactly 3 times with the default budget.
- [ ] **Step 2:** `npm test -- tests/scheduled.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the interfaces above. Call `schedulePushDispatch()` only on the success path of the three actions and of the upload route.
- [ ] **Step 4:** `npm test -- tests/scheduled.test.ts tests/notifications.test.ts` passes. `npm run typecheck` and `npm run build` exit 0.
- [ ] **Step 5:** Commit `feat(deploy): rodada agendada e envio de push após a ação na Vercel`.

### Task 3: Photo within the Vercel body limit

**Files:**
- Modify:
  - `src/lib/stock-photo.ts` (`MAX_PHOTO_BYTES`, encode ladder, copy);
  - `src/app/api/estoque/uso-avulso/route.ts` (content-length bound follows `MAX_PHOTO_BYTES`);
  - `src/components/stock/off-ticket-use-form.tsx` (client resize, hint copy).
- Test: `tests/stock-photo.test.ts`, `tests/e2e/stock.spec.ts`

**Interfaces:**
- Produces:
  - `MAX_PHOTO_BYTES = 4 * 1024 * 1024`;
  - `PHOTO_TARGET_BYTES = 400 * 1024`;
  - `processAuthorizationPhoto(bytes)` keeps its signature. The ladder is:
    - longest side 1600 at WebP quality 80, 65 and 50;
    - then 1200 at 65 and 50;
    - then 800 at 50.

    It returns the first output at or below the target. If none qualifies, it returns the smallest output when that is at or below 2 MiB. Otherwise it raises the existing "A foto ficou muito grande…". Decode once and clone the pipeline if sharp allows.
  - Client: before `fetch`, if `photo` is a File, decode it with `createImageBitmap(file, { imageOrientation: 'from-image' })`. Draw it on a canvas with the longest side at most 1600 and encode it with `canvas.toBlob(…, 'image/jpeg', 0.85)`. Replace `photo` in the FormData with the blob, keeping the file name with a `.jpg` extension. Any failure falls back to sending the original file. Native canvas only, no new dependency.

- [ ] **Step 1: Update and add tests** in `tests/stock-photo.test.ts`:
  - the existing 5 MB message test becomes 4 MB, with input `MAX_PHOTO_BYTES + 1` and the exact new copy;
  - new `test('print de tela com texto fica até 400 KB')`: a 1170×2532 PNG built with sharp (white background with dark text-like rectangles) produces `size <= 400 * 1024` and a valid WebP;
  - the existing "PNG válido abaixo de 5 MB…" test keeps its input and asserts `size <= 2 * 1024 * 1024`.

  In `tests/e2e/stock.spec.ts`, Review Focus 4: uploading a file named `autorizacao.jpg` with non-image bytes shows `Envie uma imagem JPEG, PNG ou WebP.` and re-enables the button. The existing valid upload scenario still passes.
- [ ] **Step 2:** `npm test -- tests/stock-photo.test.ts`. Expected: FAIL on the copy and the 400 KB assertion.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test -- tests/stock-photo.test.ts` passes. `npm run build && npm run test:e2e -- tests/e2e/stock.spec.ts` passes.
- [ ] **Step 5:** Commit `feat(deploy): foto de autorização cabe no limite da Vercel`.

### Task 4: Polling interval, HSTS and `/_next/image`

**Files:**
- Modify:
  - `src/lib/config.ts` (add `LIVE_POLL_MS`);
  - `src/components/live-updates.tsx` (prop `intervalMs`);
  - the three pages that render `<LiveUpdates>`: `src/app/(private)/page.tsx`, `src/app/(private)/chamados/page.tsx`, `src/app/(private)/chamados/[id]/page.tsx`;
  - `next.config.ts`;
  - `src/proxy.ts`.
- Test: `tests/production.test.ts`, `tests/e2e/workflow.spec.ts`

**Interfaces:**
- Produces:
  - `LIVE_POLL_MS: number`: `30000` when `APP_ENV === 'production'`, else `5000`.
  - `LiveUpdates({ initialRevision, intervalMs })`. The retry delay becomes `Math.min(120000, intervalMs * 2 ** failures)`.
  - In `next.config.ts`, when `APP_ENV === 'production'`, the `'/:path*'` headers include `Strict-Transport-Security: max-age=31536000`; `images: { unoptimized: true }`.
  - In `src/proxy.ts`, `/_next/image` (and `/_next/image/*`) responds 404 before anything else. Add it to the matcher without breaking the existing exclusions.

- [ ] **Step 1: Write the failing tests:**
  - `tests/production.test.ts`, `test('HSTS só em produção')`: import `next.config.ts`, call `headers()` with `APP_ENV` set to `production` and then unset, and assert presence and absence of `Strict-Transport-Security` on `/:path*`.
  - `tests/e2e/workflow.spec.ts`: `request.get('/_next/image?url=%2Ficons%2Ficon-192.png&w=64&q=75')` has status 404. Use an icon path that exists in `public/icons`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. The three pages pass `intervalMs={LIVE_POLL_MS}`.
- [ ] **Step 4:** `npm test -- tests/production.test.ts` passes. `npm run build && npm run test:e2e` passes; the E2E still runs with 5 s polling.
- [ ] **Step 5:** Commit `feat(deploy): polling de 30 s em produção e proteções do Caddy no app`.

### Task 5: Database script and pool for Supabase

**Files:**
- Modify: `ops/database.mjs`, `src/lib/db.ts`
- Test: `tests/database-ops.test.ts` (new)

**Interfaces:**
- `ops/database.mjs` reads optional variables:
  - `POSTGRES_HOST` (default `db`) and `POSTGRES_PORT` (default `5432`);
  - `POSTGRES_SSL` (`disable` by default; `verify`);
  - `POSTGRES_SSL_CA_FILE` (required when `POSTGRES_SSL=verify`; the certificate is verified, never `rejectUnauthorized: false`);
  - `PUBLIC_API_ROLES` (default `anon,authenticated`; each name matches `^[a-z][a-z0-9_]{2,62}$`).

  The migrate/bootstrap child gets an equivalent `DATABASE_URL`, including SSL. `POSTGRES_USER` may carry the pooler suffix (`postgres.<ref>`). SQL never uses it as a role name. In the same transaction as the existing grants, the script adds:
  - `ALTER ROLE <app> SET statement_timeout = '30s'`;
  - for each role in `PUBLIC_API_ROLES` that exists in `pg_roles`: `REVOKE ALL ON ALL TABLES|SEQUENCES|FUNCTIONS IN SCHEMA public FROM <role>`, `REVOKE USAGE ON SCHEMA public FROM <role>`, and `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES|SEQUENCES|FUNCTIONS FROM <role>`. Quote each name with `quote_ident`, as the script already does.
- `src/lib/db.ts`: in Vercel mode `max: 2` and no `statement_timeout` option; otherwise unchanged. Check that no code path runs a top-level `db` query while holding a `$transaction` in the same request, which could deadlock at `max: 2`. Report what you found.

- [ ] **Step 1: Write the failing test** `tests/database-ops.test.ts`:
  - assert that `DATABASE_URL` points to `/central_test_`;
  - create roles `central_test_anon` and `central_test_api_app` if they are missing (cluster-level, test-prefixed);
  - `GRANT SELECT ON "Ticket" TO central_test_anon`;
  - run `node ops/database.mjs grant` with:
    - `POSTGRES_HOST`/`PORT`/`USER`/`PASSWORD`/`DB` taken from `DATABASE_URL`;
    - `APP_DB_USER=central_test_api_app` and `APP_DB_PASSWORD` set to a random 32-character hex string;
    - `PUBLIC_API_ROLES=central_test_anon`.

  Assert:
  - exit code 0;
  - `has_table_privilege('central_test_anon','"Ticket"','SELECT')` is false;
  - `has_table_privilege('central_test_api_app','"TicketEvent"','UPDATE')` is false;
  - `has_table_privilege('central_test_api_app','"Ticket"','SELECT')` is true;
  - `pg_db_role_setting` for the app role contains `statement_timeout=30s`;
  - a table created afterwards by the owner is not selectable by `central_test_anon`.

  Clean up by dropping the two test roles after `REASSIGN`/`DROP OWNED`.
- [ ] **Step 2:** `npm test -- tests/database-ops.test.ts`. Expected: FAIL (the script ignores `POSTGRES_HOST` and the anon privilege remains).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` (full suite) passes. `npm run typecheck` exits 0.
- [ ] **Step 5:** Commit `feat(deploy): script de banco e pool prontos para o Supabase`.

### Task 6: Documentation

**Files:**
- Modify: `docs/production.md` (new first section "Vercel + Supabase"; VPS marked as an alternative), `AGENTS.md`, `README.md` (polling, hosting), `.env.example` if it exists (new variables, no values).

- [ ] **Step 1:** Write the "Vercel + Supabase" section in `docs/production.md` with the steps from spec §8–§9, using the exact names from Tasks 1–5:
  - Supabase in `sa-east-1`, with the session pooler (5432) for `ops/database.mjs` and the transaction pooler (6543) for `DATABASE_URL`, as `central_app.<project-ref>`;
  - Data API off, plus the check that a REST call with the `anon` key gets no data;
  - variables (Production only): `APP_HOSTING=vercel`, `CRON_SECRET`, VAPID, `APP_URL`/`APP_DOMAIN` for the `.vercel.app` host, `COOKIE_SECURE=true`, `APP_ENV=production`;
  - Fluid compute on, region `gru1`;
  - order: `supabase db dump` backup, `node ops/database.mjs migrate`, `vercel deploy --prod`; Git auto-deploy for production off;
  - one-time bootstrap;
  - monthly routine: Vercel usage page, Supabase usage page (database and disk), project not paused;
  - the RLS advisor warning and why it is accepted (only if Task 7 confirms that `BYPASSRLS` is unavailable).
- [ ] **Step 2:** In AGENTS.md, update:
  - the production target;
  - the "Polling 5 s" line to "5 s em desenvolvimento, 30 s em produção";
  - the worker line to "outbox + `after()` + `POST /api/operacao/agendada` (Bearer CRON_SECRET) na Vercel; `setInterval` só fora dela";
  - the mutation exception list to add that route's bearer-instead-of-Origin rule.
- [ ] **Step 3:** `npm run lint` exits 0.
- [ ] **Step 4:** Commit `docs(deploy): operação na Vercel e Supabase`.

### Task 7: Create the projects and deploy (interactive, done with the user)

This task touches the user's accounts and production. The controller runs it inline, not a subagent, and asks before every outward action.

- [ ] **Step 1:** Full validation on the branch: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`. All must pass. Then merge to `main` per the user's go-ahead.
- [ ] **Step 1b (before any CLI call that touches an account): confirm the CLI identities.** The user's Vercel and Supabase CLIs may still be logged into another project's accounts. Do not run `vercel link`, `vercel env`, `vercel deploy`, `supabase link` or any `supabase projects`/`db` command until the user confirms the right accounts. The user logs out and in again themselves (`! npx vercel logout`, `! npx vercel login`, `! npx supabase logout`, `! npx supabase login`). Then check identity with `npx vercel whoami` and the Supabase dashboard account, and have the user confirm both names. Never list or open the other account's projects, and never reuse a token or env var from the other project. Also check that no `.vercel/` directory, `VERCEL_*` or `SUPABASE_*` environment variable points at the old project.
- [ ] **Step 2:** The user creates the Supabase project (`sa-east-1`, a strong DB password kept by the user) and the Vercel account. The user logs in with `! npx vercel login` and `! npx supabase login`. Never print secrets in the session. Env values go to Vercel through `vercel env add … production`, typed by the user or piped from a local file the user controls.
- [ ] **Step 3:** In the Supabase dashboard, turn off the Data API. Check whether the app role can get `BYPASSRLS` and record the result for Task 6.
- [ ] **Step 4:** From the developer machine, with the session pooler and `POSTGRES_SSL=verify` plus the Supabase CA file: run `node ops/database.mjs migrate`, then `bootstrap` once. Remove `INITIAL_ADMIN_PASSWORD` afterwards.
- [ ] **Step 5:** `vercel link` (add `.vercel` to `.gitignore` first, since the link file holds project ids). Set Production-only env vars. Confirm that Fluid compute is on and that Git production auto-deploy is off. Then `vercel deploy --prod`.
- [ ] **Step 6:** Smoke checks, each recorded with its result:
  - `GET /api/health` returns 200;
  - login and change the mandatory password;
  - open a ticket;
  - a push is received on a phone;
  - an off-ticket photo is sent from a phone (and a real chat screenshot is legible after the 400 KB encode);
  - `curl -X POST /api/operacao/agendada` without the secret returns 401;
  - the scheduled run appears in the Vercel logs within 30 min;
  - `curl -I /_next/image?...` returns 4xx;
  - a REST call with the `anon` key gets no data;
  - the prepared-statement smoke: login and ticket pages load through the 6543 pooler. If they fail with prepared-statement errors, stop and report to the user; do not switch modes silently.
