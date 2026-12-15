# Relatórios modulares de chamados Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gestor e Administrador marcam, por categoria, os blocos de um relatório de chamados, escolhem o período (inclusive personalizado) e baixam um PDF com o visual do modelo salvo.

**Architecture:** Um catálogo fixo de blocos e uma função pura de leitura de parâmetros (`report-blocks.ts`); um serviço de consultas agregadas no PostgreSQL escopado pela organização do ator (`report-service.ts`); um renderizador pdfkit novo, separado dos PDFs atuais (`report-pdf.ts`); uma página GET com caixas (`/gestor/relatorios`) e uma rota GET de leitura que devolve o PDF (`/gestor/relatorios/pdf`).

**Tech Stack:** Next.js 16 App Router (Server Components, Route Handlers), TypeScript strict, Prisma 7 + adapter-pg, PostgreSQL 17, pdfkit, `node:test` via `npm test` (cria banco `central_test_*`).

**Spec:** `docs/superpowers/specs/2026-12-15-relatorios-modulares-design.md` (commit fff93a5). Modelo visual: `docs/modelos/relatorio-chamados/` (worktree `wreckfish`, commit 44f9d20; `exemplo.pdf` e `gerar-relatorio.ts` com as consultas de referência).

## Global Constraints

- Acesso: só ADMIN e GESTOR (`managementAccess`); TI e FUNCIONARIO recebem 403. Sem sessão: 401.
- Organização vem sempre do ator (`managementAccess(actorId).organizationId`), nunca da URL.
- Só leitura: nenhuma gravação, nenhuma migration.
- GET apenas; resposta `Cache-Control: private, no-store`; `Content-Disposition: attachment` com nome fixo `central-suporte-relatorio.pdf`.
- Helvetica embutida; todo texto do banco passa por `pdfText` antes de entrar no PDF.
- Janela de período: `resolvePeriod` (até 5 anos); padrão `30dias`.
- Limite de 2.000 linhas nas listas de chamados e pendentes; acima disso, aviso no PDF.
- Descrição e nota cortadas em 220 caracteres (`short` do modelo).
- Erros sem stack trace; parâmetros inválidos → 400 com mensagem em PT-BR.
- Testes só em `central_test_*` (o `npm test` cria o banco).
- PT-BR em toda a UI; mobile-first; alvos de toque ≥ 48 px.

## Review Focus

1. Equipe de outra organização na URL → 400, sem dados de outra organização. Teste em Task 2.
2. Período personalizado inválido (início depois do fim, data inexistente, mais de 5 anos) → 400 com mensagem. Teste em Task 1.
3. Chamado resolvido sem responsável, sem categoria, sem complexidade, sem nota ou sem explicação de espera → "Sem responsável", "Sem categoria", "Não classificada", "Sem nota registrada", "Sem explicação". Nunca some do relatório. Teste em Task 2.
4. Duração inválida (resolvido antes da abertura, timestamp nulo) → `—`, nunca zero nem negativo; amostra vazia → `—`. Teste em Task 2.
5. Mais de 2.000 linhas, ou texto com caractere fora de WinAnsi (emoji), → aviso de corte e nenhum erro. Teste em Task 3.

## Task 1: Catálogo de blocos e leitura dos parâmetros

**Files:**

- Create: `src/lib/report-blocks.ts`
- Test: `tests/report-blocks.test.ts`

**Interfaces:**

- Produces:
  - `export const reportBlockKeys` — ordem fixa dos blocos: `'resumo' | 'tempos' | 'esperas' | 'chamados' | 'pendencias'`.
  - `export const reportSubOptionKeys` — `'descricao' | 'solucao' | 'complexidade' | 'datas' | 'explicacao' | 'listaPendentes'`, cada uma ligada a um bloco (`resumo` e `tempos` não têm subopções).
  - `export const reportCatalog` — grupos com `key`, `label`, `blocks: { key, label, hint, options?: { key, label }[] }[]` (usado pela página).
  - `export type ReportRequest = { period: ResolvedPeriod; teamId: string | null; blocks: ReportBlockKey[]; options: ReportSubOptionKey[] }`.
  - `export function parseReportRequest(input: SearchParams, now?: Date): ReportRequest` — lança `AppError` 400.

**Regras de `parseReportRequest`:**

- Usa `resolvePeriod(input, now)` (de `src/lib/period.ts`); o erro dele já é `AppError` 400.
- `equipe`: string opcional de até 100 caracteres; vazio vira `null`. Não valida organização aqui (Task 2 faz).
- Blocos: campo repetido `bloco` (um valor por caixa). Valor fora da lista → 400. Nenhum bloco → 400 "Marque pelo menos um bloco.".
- Subopções: campo repetido `opcao`. Cada subopção vale só se um dos blocos que a usam estiver marcado; caso contrário, 400 "Opção inválida." (evita parâmetros soltos).
- Mapa de uso (decisão minha, registrada no plano): `descricao` → `chamados`, `esperas`, `pendencias`; `solucao`, `complexidade`, `datas` → `chamados`; `explicacao` → `esperas`; `listaPendentes` → `pendencias`. No formulário, `descricao` aparece no grupo de chamados, com a nota "também vale para esperas e pendências".
- Campos desconhecidos são ignorados (como em `analyticsFilters`).

- [ ] **Step 1: Escrever os testes**

Casos (em `tests/report-blocks.test.ts`, `node:test` + `assert/strict`, sem banco):

- `parseReportRequest({ bloco: ['resumo','chamados'], opcao: ['descricao'] })` → blocos `['resumo','chamados']`, opções `['descricao']`, período `30dias`, `teamId` null.
- Bloco `xpto` → `AppError` com status 400.
- Sem bloco → 400.
- `opcao=descricao` sem o bloco `chamados` marcado → 400.
- `periodo=personalizado&inicio=2026-09-30&fim=2026-09-01` → 400.
- `periodo=personalizado&inicio=2026-02-30&fim=2026-03-01` → 400 (data inexistente).
- `periodo=personalizado&inicio=2020-01-01&fim=2026-01-01` → 400 (mais de 5 anos).
- `equipe=''` → `teamId` null; `equipe` com 101 caracteres → 400.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx tsx --test tests/report-blocks.test.ts`
Expected: FAIL (módulo não existe).

- [ ] **Step 3: Implementar `src/lib/report-blocks.ts`**

Usar `z` (zod, já usado em `analytics-query.ts`) para o schema dos campos; `resolvePeriod` para o período. Os rótulos do catálogo seguem o modelo: "Resumo", "Tempos", "Esperas", "Chamados resolvidos", "Pendências atuais"; subopções: "Descrição", "Nota de resolução", "Complexidade", "Datas", "Explicação registrada", "Lista de pendentes".

- [ ] **Step 4: Rodar os testes e ver passar**

Run: `npx tsx --test tests/report-blocks.test.ts`
Expected: PASS, 8 testes.

- [ ] **Step 5: Commit**

```bash
git add src/lib/report-blocks.ts tests/report-blocks.test.ts
git commit -m "feat(relatorios): catálogo de blocos e leitura dos parâmetros"
```

## Task 2: Consultas e montagem do modelo

**Files:**

- Create: `src/lib/report-service.ts`
- Test: `tests/report-service.test.ts`

**Interfaces:**

- Consumes: `ReportRequest`, `parseReportRequest`, `reportBlockKeys` (Task 1); `managementAccess` (`analytics-service.ts`); `db` (`db.ts`); `formatDuration` não é usado aqui (a formatação é do renderizador).
- Produces:
  - `export async function buildReportModel(actorId: string, input: SearchParams, now?: Date): Promise<ReportModel>` — chama `managementAccess`, depois `parseReportRequest`, depois valida `teamId` contra a organização (`db.team.findFirst({ where: { id, organizationId } })`; se não achar → `AppError('Equipe não encontrada.', 400)`), depois consulta só o que os blocos marcados pedem.
  - `ReportModel` (exportado de `report-service.ts`):
    - `organizationName: string`, `generatedBy: string`, `generatedAt: Date`, `zone: string`
    - `periodLabel: string` (ex.: "Últimos 30 dias" ou "01/09/2026 a 30/09/2026"), `team: string | null` (nome da equipe)
    - `notices: string[]`
    - `summary?: { resolved: number; queue: number; quick: number; meanResolution: number | null; meanQueue: number | null; meanQuick: number | null; waited: number; waitSeconds: number | null; complexity: { key: string | null; count: number }[] }`
    - `cards?: { tech: string; area: string; teamKey: string; resolved: number; queue: number; quick: number; meanResolution: number | null; waited: number; waitSeconds: number | null; complexity: { key: string | null; count: number }[] }[]`
    - `assume?: { tech: string; area: string; teamKey: string; n: number; mean: number | null; median: number | null }[]`
    - `resolutionTimes?: { tech: string; area: string; teamKey: string; queue: number | null; quick: number | null; all: number | null }[]`
    - `waitReasons?: { reason: string | null; label: string; tickets: number; times: number; seconds: number | null; meanPerTicket: number | null }[]`
    - `waits?: { ticket: number; tech: string; area: string; quick: boolean; description: string | null; reason: string | null; note: string | null; since: Date; seconds: number | null }[]`
    - `resolved?: { area: string; teamKey: string; tech: string; tickets: { number: number; quick: boolean; category: string | null; description: string | null; solution: string | null; complexity: string | null; created: Date | null; resolved: Date | null; seconds: number | null; waitSeconds: number | null }[] }[]`
    - `pending?: { rows: { area: string; teamKey: string; tech: string; total: number; open: number; waiting: number; oldestSeconds: number | null }[]; list?: { number: number; area: string; tech: string; status: string; created: Date | null; seconds: number | null; description: string | null }[]; listCut: boolean }`
  - Chaves de `teamKey`: `TI`, `ELETRICA`, `FROTA`, `OBRAS` (vem de `Team.key`).

**Semântica das consultas** (referência de SQL: `gerar-relatorio.ts` no worktree `wreckfish`; reescrever com `Prisma.sql`, parâmetros e `organizationId`):

- **Resolvidos (período):** `status='RESOLVIDO' AND resolvedAt ∈ [start, end)`. Área = `Team.name` atual; técnico = `assigneeId` (ou "Sem responsável"). Nota = `note` do último evento `toStatus='RESOLVIDO'`. Espera = soma das esperas do chamado (ver abaixo). Limite de 2.000 linhas por lista: se houver mais, `notices` ganha "Lista cortada em 2.000 chamados; use o CSV para o total.".
- **Cards e resumo:** mesma coorte de resolvidos. `queue` = origem `PORTAL`; `quick` = `ATENDIMENTO_RAPIDO`.
- **Tempo para assumir (`assume`):** coorte = chamados **abertos** no período (`createdAt ∈ [start, end)`), exceto `ATENDIMENTO_RAPIDO`; primeiro evento `ASSUMIDO` (`DISTINCT ON`), creditado a `coalesce(targetUserId, actorId)`; `mean`/`median` (`percentile_cont(0.5)`) do intervalo `ASSUMIDO.createdAt - Ticket.createdAt`, só valores não negativos; `n` = quantidade desses valores. Se `n = 0`, `mean` e `median` são `null`.
- **Tempos de resolução (`resolutionTimes`):** mesma coorte de resolvidos; `queue`, `quick`, `all` = média de `resolvedAt - createdAt` (segundos), `null` se não houver valor válido.
- **Esperas (`waitReasons`, `waits`):** intervalos `AGUARDANDO` (evento com `toStatus='AGUARDANDO'`, do chamado resolvido **que intersecta o período**), com duração = `LEAST(próxima transição, resolvedAt) - início`, recortada ao período e a `agora` (se ainda não resolvido, não entra). Motivo do evento de entrada; "Sem motivo" para `null`. `tickets` = chamados distintos; `times` = número de intervalos; `meanPerTicket` = soma/tickets.
- **Pendentes (`pending`):** `status <> 'RESOLVIDO'`, sem corte de período, respeitando `teamId` se informado. `open` = `NOVO`+`EM_ATENDIMENTO`; `waiting` = `AGUARDANDO`; `oldestSeconds` = `now - createdAt` do mais antigo da linha. `list` só se a opção `listaPendentes` foi marcada, limitada a 2.000 (`listCut`).
- Textos: `description` entra em `resolved`, `waits` e `pending.list` só se a opção `descricao` foi marcada; `solution` só com `solucao`; `note` das esperas só com `explicacao`; `complexity` e datas só com `complexidade` e `datas` (em `resolved`). Sem a opção, o campo fica `null` e não é renderizado.
- Todos os valores de tempo que não têm amostra são `null` (renderizador mostra `—`). Nunca zero por falta de dado.
- Equipe (`teamId`): filtra pelo `Ticket.teamId` **atual** (regra de `metrics.md`).

- [ ] **Step 1: Escrever os testes (com banco)**

Em `tests/report-service.test.ts`, seguir o padrão de `tests/management.test.ts` (fixtures de `tests/fixtures.ts`: `teamId`, `syntheticCnpj`; `createTicket`, `claimTicket`, `changeStatus` de `services.ts`; `now` fixo). Casos obrigatórios (um `test` cada):

- TI como ator → `AppError` status 403; FUNCIONARIO → 403.
- Equipe de outra organização (criar uma `Organization` de teste) → 400 "Equipe não encontrada.".
- Chamado de outra organização não aparece em `resolved`, `pending` nem `cards`.
- Resolvido com `resolvedAt` fora do período não entra em `summary.resolved`.
- Espera que começa antes do período e termina dentro dele entra só com a parte recortada (`seconds` igual à interseção).
- Chamado resolvido sem responsável → `tech = 'Sem responsável'`; sem categoria → `category: null`; sem nota → `solution: null`; sem complexidade → `complexity: null`.
- Tempo negativo (criação posterior ao ASSUMIDO) não entra em `assume`; sem amostra → `mean: null`, `n: 0`.
- Lista com mais de 2.000 chamados → `notices` com "Lista cortada"; checar com `maxRows` injetável (parâmetro opcional `{ maxRows }` de `buildReportModel`, default 2000).

- [ ] **Step 2: Rodar e ver falhar**

Run: `npm test -- tests/report-service.test.ts`
Expected: FAIL (módulo não existe).

- [ ] **Step 3: Implementar `src/lib/report-service.ts`**

Usar `Prisma.sql` e `db.$queryRaw` (ou `db.$transaction` com `RepeatableRead` para os quatro blocos de consulta, como o CSV). Consultar só o que os blocos marcados pedem. Assinatura do 3º parâmetro: `options: { now?: Date; maxRows?: number } = {}`.

- [ ] **Step 4: Rodar os testes e ver passar**

Run: `npm test -- tests/report-service.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/report-service.ts tests/report-service.test.ts
git commit -m "feat(relatorios): consultas agregadas do relatório modular"
```

## Task 3: Renderizador PDF

**Files:**

- Create: `src/lib/report-pdf.ts`
- Test: `tests/report-pdf.test.ts`

**Interfaces:**

- Consumes: `ReportModel` (Task 2), `pdfText` de `src/lib/pdf-report.ts` (não alterar o arquivo).
- Produces: `export async function renderModularReportPdf(model: ReportModel): Promise<Buffer>`.

**Layout (espelha `exemplo.pdf`):** A4 paisagem, margem 11 mm; rodapé "Central de Suporte · Relatório de chamados" e "Página N de M" em 7.5 pt; cabeçalho escuro (`#0f172a`) com título, período e data de geração; faixa de indicadores (4 cartões com borda superior colorida); cartões por técnico com a cor da equipe (TI azul `#2563eb`, Elétrica laranja `#d97706`, Frota verde `#059669`, Obras cinza `#64748b`, demais cinza neutro); barras de complexidade (cores: crítica `#dc2626`, alta `#f97316`, média `#eab308`, baixa `#22c55e`, não classificada `#cbd5e1`); tabelas com cabeçalho `#f1f5f9`; chamado de atendimento rápido com faixa roxa `#7c3aed`; espera em laranja `#c2410c`. Cada bloco marcado começa em nova página quando não cabe.

- [ ] **Step 1: Escrever os testes**

Em `tests/report-pdf.test.ts` (sem banco), com um `ReportModel` montado à mão:

- Retorna Buffer que começa com `%PDF`.
- Texto com emoji (`'Impressora 🖨️ parada'`) não lança e gera PDF.
- Lista com 2.001 linhas: `notices` já vem com o aviso; o PDF gera sem erro.
- Model com `resolved` vazio e demais blocos `undefined` gera PDF de uma página com o aviso "Nenhum chamado no período.".
- `null` em `meanResolution` renderiza `—` (checar via `pdfText` exportado? usar função `formatDuration` de `analytics-service` no renderizador; teste: a função `duration(null)` retorna `'—'` — exportar `reportDuration` de `report-pdf.ts`).

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx tsx --test tests/report-pdf.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `src/lib/report-pdf.ts`**

Usar `pdfkit` como `pdf-report.ts` faz (`bufferPages: true`, rodapé em todas as páginas no fim, `doc.end()` e promessa com os chunks). Para cada bloco marcado, uma função `drawX(doc, model)`. Duração via `reportDuration(seconds: number | null): string` (exportada): `null` → `'—'`, senão usa a mesma escala de `formatDuration`. Texto cortado a 220 caracteres via `shortText(value, 220)`, com reticências, já sanitizado.

- [ ] **Step 4: Rodar os testes e ver passar**

Run: `npx tsx --test tests/report-pdf.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/report-pdf.ts tests/report-pdf.test.ts
git commit -m "feat(relatorios): renderizador PDF do relatório modular"
```

## Task 4: Rota de download

**Files:**

- Create: `src/app/gestor/relatorios/pdf/route.ts`

**Interfaces:**

- Consumes: `buildReportModel` (Task 2), `renderModularReportPdf` (Task 3), `getSessionUser`, `SESSION_COOKIE`, `AppError` (como `src/app/gestor/relatorio/route.ts`).
- Produces: `GET /gestor/relatorios/pdf` → `application/pdf`.

- [ ] **Step 1: Implementar a rota**

Copiar o esqueleto de `src/app/gestor/relatorio/route.ts`: sessão → 401; `mustChangePassword` ou papel fora de GESTOR/ADMIN → 403; `buildReportModel(user.id, input)` dentro de `try`; `AppError` com status < 500 → resposta com a mensagem; outro erro → 500 "Não foi possível gerar o PDF. Tente novamente.". Cabeçalhos: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="central-suporte-relatorio.pdf"`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`. `export const dynamic = 'force-dynamic'`.

- [ ] **Step 2: Verificar tipos**

Run: `npm run typecheck`
Expected: sem erros novos.

- [ ] **Step 3: Verificar a rota no servidor de desenvolvimento**

Run: `npm run dev` (em outra aba) e abrir `http://127.0.0.1:3000/gestor/relatorios/pdf?bloco=resumo&periodo=30dias` logado como GESTOR no navegador; conferir o PDF baixado. Sem sessão, deve responder 401. Sem bloco, 400.
Expected: PDF válido; 401/400 nos casos previstos.

- [ ] **Step 4: Commit**

```bash
git add src/app/gestor/relatorios/pdf/route.ts
git commit -m "feat(relatorios): rota GET do PDF modular"
```

## Task 5: Página de emissão e entrada no menu

**Files:**

- Create: `src/app/(private)/gestor/relatorios/page.tsx`
- Create: `src/components/management/report-form.tsx`
- Modify: `src/components/navigation.tsx` (adicionar item "Relatórios" para GESTOR e ADMIN, logo depois de "Indicadores")

**Interfaces:**

- Consumes: `reportCatalog`, `reportBlockKeys` (Task 1); `teamOptions` de `src/lib/teams.ts` (para a lista de equipes; ele filtra as habilitadas, o que é aceitável para emissão), `requireUser`.
- Produces: `ReportForm` (Server Component, sem JS) — `<form method="get" action="/gestor/relatorios/pdf">`.

**Página:**

- `requireUser()`; `notFound()` se o papel não for GESTOR ou ADMIN.
- Título "Relatórios", eyebrow "GESTÃO · RELATÓRIOS", subtítulo "Escolha as informações e o período. O PDF sai com o mesmo visual do modelo."
- Seção **Período**: radios `periodo` com as opções de `periodLabels`; `inicio`/`fim` como `input type="date"` (aparecem sempre, com rótulo "Se escolher Personalizado").
- Seção **Equipe**: `select name="equipe"` com "Todas as equipes" (value vazio) e as opções de `teamOptions`.
- Seção **Conteúdo**: para cada grupo do catálogo, `fieldset` com `legend`; cada bloco é um `label` com `input type="checkbox" name="bloco"`; subopções de `chamados` e `pendencias` aparecem indentadas com `name="opcao"`. Tudo com `min-height: 48px`.
- Botão primário "Gerar PDF" (`button primary`). Sem JS: o navegador envia a URL com os parâmetros para a rota.
- Mensagem de ajuda: "Nada marcado? Marque pelo menos um bloco." (o servidor também valida).

**Menu:** em `navigationItems(role)`, adicionar `{ href: '/gestor/relatorios', label: 'Relatórios', icon: FileText }` (ícone de `lucide-react`, já usado no arquivo) para `['GESTOR','ADMIN']`, junto de "Indicadores". Checar `activePrefix` se necessário.

- [ ] **Step 1: Implementar página e componente**

Reaproveitar classes de `src/app/(private)/gestor/page.tsx` (`page-heading`, `eyebrow`, `panel`, `button primary`). Procurar em `src/app/redesign.css` ou `globals.css` uma classe de checkbox; se não houver, criar uma classe mínima no componente via classes existentes, **sem** CSS novo sem necessidade.

- [ ] **Step 2: Entrada no menu**

Editar `navigationItems` em `src/components/navigation.tsx`.

- [ ] **Step 3: Verificar tipos e lint**

Run: `npm run typecheck && npm run lint`
Expected: sem erros.

- [ ] **Step 4: Verificação visual**

Com `npm run dev` rodando como GESTOR: abrir `/gestor/relatorios` no celular (largura ~390 px) e no computador; marcar blocos, escolher período personalizado, baixar o PDF. Conferir: sem rolagem horizontal, alvos ≥ 48 px, PDF abre com o mesmo visual do `exemplo.pdf`.
Expected: página e download funcionam nos dois tamanhos.

- [ ] **Step 5: Commit**

```bash
git add "src/app/(private)/gestor/relatorios/page.tsx" src/components/management/report-form.tsx src/components/navigation.tsx
git commit -m "feat(relatorios): página de emissão e item no menu"
```

## Task 6: Regra de permissão e documentação

**Files:**

- Modify: `AGENTS.md` (duas passagens: "Segurança e permissões", que diz "GESTOR não acessa detalhe operacional", e "Equipes", que diz "GESTOR continua sem detalhe operacional")
- Modify: `docs/metrics.md` (seção "Fontes e instante de consulta" não muda; acrescentar, em "Transferências e equipe", uma linha: relatório modular tem mesma regra de coorte)
- Modify: `docs/superpowers/specs/2026-12-15-relatorios-modulares-design.md` (status "implementado" e link para este plano)

- [ ] **Step 1: Atualizar `AGENTS.md`**

Texto novo, no lugar de "GESTOR não acessa detalhe operacional": "GESTOR não acessa detalhe operacional de chamado (fila, detalhe, comentários, ações); descrição e nota de resolução só aparecem no PDF de `/gestor/relatorios`, somente leitura, com a mesma permissão de Gestão." Na passagem de Equipes, manter "GESTOR continua sem detalhe operacional" e acrescentar a mesma ressalva.

- [ ] **Step 2: Atualizar `docs/metrics.md`**

Uma linha em "Transferências e equipe" ou em "Tempos" dizendo que o relatório modular usa as mesmas coortes (abertos para resposta, resolvidos para resolução, esperas recortadas, pendentes sem corte).

- [ ] **Step 3: Verificar documentação**

Run: `npm test -- tests/deploy-docs.test.ts`
Expected: PASS (testes de documentação do projeto continuam verdes).

- [ ] **Step 4: Commit**

```bash
git add AGENTS.md docs/metrics.md docs/superpowers/specs/2026-12-15-relatorios-modulares-design.md
git commit -m "docs: permissão do relatório modular e coortes"
```

## Verificação final

- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm test` (todos os testes, inclusive os novos)
- [ ] `npm run build`
- [ ] `npm run test:e2e` (com PostgreSQL ativo)
- [ ] Revisão do diff contra `origin/main`: nenhuma alteração fora do escopo (PDFs atuais, CSV e permissões de TI/FUNCIONARIO intactos).
- [ ] Não fazer push nem merge sem OK do dono.
