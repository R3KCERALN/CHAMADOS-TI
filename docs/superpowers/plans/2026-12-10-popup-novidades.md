# Popup de novidades Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mostrar na abertura do app um popup visual de novidades por perfil, que reaparece a cada abertura até o usuário marcar "Já li as novidades" (gravado na conta).

**Architecture:** Uma coluna nova em `User` guarda a última versão de notas lida. O conteúdo da versão vive em `src/lib/release-notes.ts` (cards por perfil). O layout privado (Server Component) decide se mostra e passa só os cards do papel a um componente cliente com `<dialog>` nativo; uma Server Action grava a leitura. Testes E2E existentes rodam com o popup desligado por variável de ambiente (ignorada em produção) e o teste do popup roda numa segunda instância do app.

**Tech Stack:** Next.js 16 (App Router, Server Actions), Prisma 7 + PostgreSQL 17, lucide-react, `node:test` (`npm test`), Playwright (`npm run test:e2e`).

**Spec:** `docs/superpowers/specs/2026-12-10-popup-novidades-design.md`

## Global Constraints

- "Já li" fica na CONTA do usuário (`User.releaseNotesAckedVersion String?`); migration só de acréscimo, incremental, sem reescrever migration aplicada.
- Aparece a cada abertura do app até marcar "Já li as novidades"; X fecha sem marcar e o popup volta na próxima abertura (não reabre ao navegar na mesma aba).
- Marcar a caixa grava na conta e fecha o popup na hora.
- Nova versão de notas reabre o popup mesmo para quem marcou a anterior.
- Nunca aparece na troca obrigatória de senha nem no login (essas telas ficam fora do layout privado); só para usuário com cards para o seu papel.
- Server Action: Origin contra APP_URL (`sameOrigin`), usuário da sessão fresca (`requireActionUser`), nunca ID vindo do cliente; grava só a versão atual definida no servidor.
- `<dialog>` nativo (`showModal`, Esc = X), 1 coluna no celular, alvos ≥ 48 px, contraste AA, sem overflow a 390 px, sem fonte externa, só tokens de cor existentes em `src/app/redesign.css`.
- PT-BR simples, sem termos técnicos nos cards.
- AGENTS.md: org e usuário vêm do servidor; testes só em banco descartável `central_test_*`; produção nunca tocada; `npm run build` antes do e2e (o e2e roda o ÚLTIMO build).
- Variável `RELEASE_NOTES_DISABLED=true` só desliga o popup quando `APP_ENV !== 'production'`.

## Review Focus

1. Usuário A marca "Já li" e usuário B (mesma organização) continua vendo o popup: a gravação afeta só a conta da sessão. (Task 1, teste de serviço.)
2. Cliente tenta gravar uma versão arbitrária ou de outro usuário (campo extra no formulário): a action ignora o corpo e grava só a versão atual para o usuário da sessão. (Task 1.)
3. Usuário sem cards para o seu papel nunca vê popup, mesmo sem ter lido. (Task 1, `cardsFor`.)
4. Popup não vaza para o primeiro acesso obrigatório de senha e não bloqueia a navegação depois do X. (Task 2, e2e.)
5. Fechar com X e navegar não reabre; nova aba/abertura reabre; marcar a caixa não reabre nem após novo login. (Task 2, e2e.)
6. `RELEASE_NOTES_DISABLED=true` com `APP_ENV=production` não desliga o popup. (Task 1, teste unitário.)

---

### Task 1: Núcleo — coluna, conteúdo, regra de exibição e gravação

**Modelo sugerido:** Sonnet 5.5, esforço alto (migration + permissão por perfil).

**Files:**
- Create: `prisma/migrations/202612100001_release_notes/migration.sql`, `src/lib/release-notes.ts`, `tests/release-notes.test.ts`
- Modify: `prisma/schema.prisma` (model `User`), `src/lib/auth-service.ts` (`publicUserSelect` + `acknowledgeReleaseNotes`), `src/app/actions.ts` (nova action)

**Interfaces:**
- Produces (`src/lib/release-notes.ts`, sem import de servidor, só tipos `Role`):
  - `type ReleaseIcon = 'sparkles' | 'tabs' | 'check' | 'plus' | 'filter' | 'truck' | 'users' | 'clipboard'`
  - `type ReleaseCard = { icon: ReleaseIcon; title: string; text: string; roles: Role[] }`
  - `const currentRelease: { id: string; title: string; cards: ReleaseCard[] }` (id `'2026-12'`)
  - `cardsFor(role: Role): ReleaseCard[]`
  - `releaseNotesFor(user: { role: Role; releaseNotesAckedVersion: string | null }, env?: NodeJS.ProcessEnv): { id: string; title: string; cards: ReleaseCard[] } | null` — `null` se já leu a versão atual, se não há cards para o papel, ou se `env.RELEASE_NOTES_DISABLED === 'true' && env.APP_ENV !== 'production'`.
- Produces (`src/lib/auth-service.ts`): `acknowledgeReleaseNotes(userId: string): Promise<void>` — grava `currentRelease.id` para o usuário ativo da organização; idempotente.
- Produces (`src/app/actions.ts`): `releaseNotesAckAction(): Promise<void>` (`'use server'`, sem argumentos).
- `publicUserSelect` passa a incluir `releaseNotesAckedVersion: true` (consumido por Task 2 no layout).

Cards desta versão (texto final em PT-BR simples, ≤ 90 caracteres por frase; o dono aprova nas capturas antes do merge):
- todos: `sparkles` "Visual novo" ; `tabs` "Chamado em abas" (Atendimento, Histórico e Detalhes).
- FUNCIONARIO, GESTOR: `check` "Confirme a solução" (diga se o problema foi resolvido).
- ADMIN, GESTOR: `plus` "Abrir chamado" ; `filter` "Filtros em gaveta".
- TI, ADMIN: `users` "Equipes e apoio" ; `truck` "Frota com veículo" ; `clipboard` "Relatório ao resolver".
(TI = Técnico. Cada card lista exatamente os papéis acima.)

- [ ] **Step 1: Escrever os testes que falham** em `tests/release-notes.test.ts` (padrão de `tests/requester-access.test.ts`, banco descartável): `cardsFor` retorna ao menos um card para cada um dos 4 papéis e nenhum card de TI/ADMIN-only para FUNCIONARIO; `releaseNotesFor` devolve `null` quando `releaseNotesAckedVersion === currentRelease.id`, devolve a versão quando é `null` ou `'1999-01'`, devolve `null` com `RELEASE_NOTES_DISABLED='true'` e `APP_ENV` indefinido, e NÃO devolve `null` com `RELEASE_NOTES_DISABLED='true'` e `APP_ENV='production'`; `acknowledgeReleaseNotes(a)` grava `currentRelease.id` só em `a` (usuário `b` da mesma organização continua `null`), é idempotente e não grava para usuário inativo; a coluna existe com default `null` para usuário recém-criado.
- [ ] **Step 2: Rodar `npm test tests/release-notes.test.ts` e ver falhar** (módulo e coluna ausentes).
- [ ] **Step 3: Implementar** a migration (`ALTER TABLE "User" ADD COLUMN "releaseNotesAckedVersion" TEXT;` dentro de `BEGIN; … COMMIT;`, sem backfill: `NULL` = ainda não leu), o campo no `schema.prisma`, `release-notes.ts`, `acknowledgeReleaseNotes` (`db.user.updateMany({ where: { id, active: true, organizationId }, data: { releaseNotesAckedVersion: currentRelease.id } })`) e `releaseNotesAckAction` (`sameOrigin()` → `requireActionUser()` → `acknowledgeReleaseNotes(user.id)` → `revalidatePath('/', 'layout')`; ignora qualquer `FormData`; erros pelo mesmo padrão `failure` das outras actions só se já houver retorno de estado — esta action retorna `void` e deixa `AppError` subir).
- [ ] **Step 4: Rodar o arquivo de teste e `npm test`** (a suíte inteira, incluindo `tests/migration.test.ts`; ajustar só o que enumera migrations, se algo exigir) — esperado: verde. Rodar `npx prettier --check` nos arquivos tocados, `npm run lint`, `npm run typecheck`.
- [ ] **Step 5: Commit** — `feat(novidades): conta guarda a leitura das novidades e conteúdo por perfil`.

---

### Task 2: Popup, montagem no layout, desligamento nos testes e e2e

**Modelo sugerido:** Sonnet 5.5, esforço alto (muda o layout de todas as telas e a infraestrutura e2e).

**Files:**
- Create: `src/components/release-notes-dialog.tsx` (client), `tests/e2e/novidades.spec.ts`
- Modify: `src/app/(private)/layout.tsx`, `src/components/shell.tsx` (aceita a prop e renderiza o diálogo), `src/app/redesign.css` (seção "Novidades"), `playwright.config.ts`, `README.md` (uma frase sobre a variável de teste)

**Interfaces:**
- Consumes (Task 1): `releaseNotesFor(user, process.env)`, `releaseNotesAckAction`, `ReleaseCard`, `ReleaseIcon`, `user.releaseNotesAckedVersion` vindo de `requireUser()`.
- Produces: `ReleaseNotesDialog({ release }: { release: { id: string; title: string; cards: ReleaseCard[] } })` (client); `Shell` ganha prop opcional `releaseNotes?: { id: string; title: string; cards: ReleaseCard[] } | null`.

Comportamento do componente:
- Abre com `showModal()` ao montar, a menos que `sessionStorage['novidades-fechado'] === release.id` (try/catch; sem storage ele abre).
- X (botão com `aria-label="Fechar novidades"`) e `Esc` gravam `sessionStorage['novidades-fechado'] = release.id` e fecham, sem chamar a action.
- Caixa `<input type="checkbox">` com rótulo visível "Já li as novidades": ao marcar, submete um `<form action={releaseNotesAckAction}>` (via `requestSubmit`) e fecha o diálogo; sem outro botão.
- Cards: ícone lucide 32 px em círculo colorido (tokens existentes), título curto, frase; grade de 1 coluna < 700 px e 2 colunas ≥ 700 px; corpo com rolagem interna (`max-height` < altura da tela), diálogo quase em tela cheia no celular.
- O ícone vem do nome (`ReleaseIcon`) mapeado no componente cliente para `Sparkles`, `Layers`, `CheckCircle2`, `PlusCircle`, `Filter`, `Truck`, `Users`, `ClipboardCheck`.

- [ ] **Step 1: Escrever o e2e que falha** em `tests/e2e/novidades.spec.ts` (fixtures próprias como `redesign.spec.ts`: organização/usuários criados no próprio `beforeAll`, sem depender de outras specs): (a) usuário com `releaseNotesAckedVersion` nulo faz login → `dialog[open]` visível com o título e só os cards do papel; FUNCIONARIO não vê "Relatório ao resolver", TI vê; (b) X fecha; navegar para outra tela na mesma aba não reabre; nova página/contexto (nova abertura) reabre; (c) marcar "Já li as novidades" fecha, grava `releaseNotesAckedVersion` igual à versão atual (consulta ao banco) e, após `context` novo e novo login, o diálogo não aparece; (d) usuário com `mustChangePassword: true` não vê popup em `/alterar-senha`; (e) usuário que já leu mas com versão antiga (`'1999-01'`) volta a ver; (f) axe (wcag2a, wcag2aa, wcag21aa) e ausência de overflow horizontal a 390 px e 1440 px com o diálogo aberto; teclado: foco entra no diálogo, `Esc` fecha. Gerar capturas `test-results/screenshots/novidades-*.png` (TI, FUNCIONARIO, ADMIN a 390 e 1440).
- [ ] **Step 2: Configurar o Playwright** (`playwright.config.ts`): dois servidores (`webServer` como lista) — porta 3100 com `env: { APP_URL: 'http://localhost:3100', COOKIE_SECURE: 'false', RELEASE_NOTES_DISABLED: 'true' }` e porta 3101 com `APP_URL: 'http://localhost:3101'`, `COOKIE_SECURE: 'false'` e SEM a variável; dois `projects`: `app` (todas as specs exceto `novidades.spec.ts`, `baseURL` 3100) e `novidades` (só `novidades.spec.ts`, `baseURL` 3101). Garantir que `npm run test:e2e` continue executando todo o conjunto pelo runner existente.
- [ ] **Step 3: Rodar `npm run build` e `npm run test:e2e`** e ver a spec nova falhar pelo motivo certo (diálogo ausente); as specs existentes continuam verdes (popup ainda não montado).
- [ ] **Step 4: Implementar** o componente, a montagem (layout: `const releaseNotes = releaseNotesFor(user, process.env)` e `<Shell … releaseNotes={releaseNotes}>`; Shell renderiza `{releaseNotes && <ReleaseNotesDialog release={releaseNotes} />}` fora do `<main>`) e o CSS (seção "Novidades" em `redesign.css`, `::backdrop` com token, foco visível, alvo ≥ 48 px, X no canto).
- [ ] **Step 5: Validar:** `npx prettier --check` nos arquivos tocados, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e` (90 existentes + os novos, sem skips); inspecionar as capturas e descrever no relatório (cards por perfil, X, caixa, rolagem no celular).
- [ ] **Step 6: Commit** — `feat(novidades): popup de novidades na abertura do app`.
