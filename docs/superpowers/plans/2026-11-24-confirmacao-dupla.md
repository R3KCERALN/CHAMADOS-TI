# Confirmação dupla de encerramento Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O técnico resolve, o solicitante confirma ou recusa, e sem resposta o chamado fecha sozinho em 3 dias.

**Architecture:** `RESOLVIDO` continua sendo o clique do técnico. Quatro colunas novas em `Ticket` registram a confirmação (nula = sem confirmação). A recusa reabre o chamado com o evento `REABERTO` (já existe no banco, nunca foi usado). O fechamento e o aviso automáticos entram em `runScheduledMaintenance`, que já roda a cada 15 minutos.

**Tech Stack:** Next.js 16 (Server Actions), Prisma 7 + PostgreSQL 17 (migration SQL à mão), zod, `node:test` via `npm test`, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-24-confirmacao-dupla-design.md` (aprovado, commit 97fd5c0). Em caso de conflito, o desenho vale.

## Global Constraints

- Máquina de status inalterada: `NOVO`, `EM_ATENDIMENTO`, `AGUARDANDO`, `RESOLVIDO`. Nenhum status novo.
- Prazo: **3 dias corridos** (`resolvedAt` + 72 h). Aviso **1 dia (24 h) antes**, uma vez só. Constantes no código, sem configuração.
- Nomes fixos: enum `TicketConfirmation` (`PENDENTE`, `CONFIRMADA`, `AUTOMATICA`); colunas `confirmationStatus`, `confirmationDueAt`, `confirmedAt`, `confirmationReminderAt` (todas anuláveis); `EventType` novos `CONFIRMADO`, `CONFIRMADO_AUTOMATICO`, `CONFIRMACAO_LEMBRETE`; `REABERTO` já existe.
- Ticket + evento + outbox na mesma transação; mutações com row lock (`lockedTicket`) ou `UPDATE` condicional. Organização sempre do ator.
- Migration SQL incremental, sem reescrever as aplicadas e sem preencher chamados antigos (`confirmationStatus` nulo neles). Nada é aplicado em treino ou produção: só o banco `central_test_*` via `npm test`.
- Push só por evento, sem descrição, comentário ou nome pessoal. Destinatário revalidado no despacho.
- Só o solicitante (`Ticket.requesterId`) responde. Outro usuário, inclusive ADMIN, recebe 404. A recusa exige motivo escrito. Depois de `CONFIRMADA` ou `AUTOMATICA` não há reabertura.
- O chamado só fica `PENDENTE` quando o solicitante tem conta, está **ativo**, tem papel `FUNCIONARIO` e **não é quem resolveu**. Nos demais casos fica nulo e fecha como hoje. (Decisão do plano: o papel `FUNCIONARIO` evita pendência que ninguém consegue abrir, já que técnico de outra equipe não vê o chamado.)
- Tempo até a resolução continua parando em `resolvedAt` do clique do técnico. A recusa limpa `resolvedAt`.
- Textos de tela em português do Brasil. Erros sem stack trace.
- Validação: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` e `npm run test:e2e`, com PostgreSQL ativo. Testes direcionados: `npm test -- tests/<arquivo>.test.ts`.

## Review Focus

Os pontos que o desenho implica mas que são fáceis de esquecer, cada um com o teste na tarefa dona:

1. **Clique do solicitante e rotina automática ao mesmo tempo:** só um vence, sem evento duplicado (Task 3).
2. **Chamado reaberto nas métricas:** continua "confiável" (não vira "indisponível"), volta ao backlog e a resolução que conta é a final (Task 4).
3. **Motivo só com espaços, resposta depois do prazo, resposta repetida:** recusados com erro claro, sem mudar o chamado (Task 2).
4. **Solicitante desativado enquanto `PENDENTE`:** o chamado ainda fecha sozinho no prazo (Task 3).
5. **Outro funcionário ou ADMIN tentando confirmar chamado alheio:** 404, sem vazar que o chamado existe (Task 2).

---

### Task 1: Banco e rótulos

**Files:**
- Create: `prisma/migrations/202611240001_confirmacao/migration.sql`
- Modify: `prisma/schema.prisma`, `src/lib/labels.ts`, `src/lib/push-worker.ts` (só o mapa `titles`)
- Create: `src/lib/confirmation.ts`
- Test: `tests/migration.test.ts`, `tests/confirmation-labels.test.ts`

**Interfaces:**
- Produces (`src/lib/confirmation.ts`):
  - `export const CONFIRMATION_DAYS = 3;`
  - `export const CONFIRMATION_REMINDER_HOURS = 24;`
  - `export function confirmationDueAt(resolvedAt: Date): Date` (resolvedAt + 72 h)
  - `export function resolvedLabel(status: TicketStatus, confirmationStatus: TicketConfirmation | null | undefined): string`, que devolve `statusLabels[status]` quando não é `RESOLVIDO`; para `RESOLVIDO`: nulo → "Resolvido", `PENDENTE` → "Resolvido, aguardando confirmação", `CONFIRMADA` → "Resolvido, confirmado", `AUTOMATICA` → "Resolvido, fechado automaticamente".
  - Tipo `TicketConfirmation` vem do Prisma gerado.
- Produces (`labels.ts`): `eventLabels.CONFIRMADO` = "Confirmado pelo solicitante", `CONFIRMADO_AUTOMATICO` = "Fechado automaticamente por falta de resposta", `CONFIRMACAO_LEMBRETE` = "Lembrete de confirmação enviado"; `REABERTO` passa a "Solicitante informou que continua com problema".
- Produces (`push-worker.ts` `titles`): `RESOLVIDO` = "Chamado resolvido, confirme"; `REABERTO` = "Chamado reaberto"; `CONFIRMACAO_LEMBRETE` = "Confirme o chamado resolvido".

- [ ] **Step 1: Escrever os testes que falham**

  Em `tests/migration.test.ts` (no padrão dos testes existentes), asserções sobre o catálogo do banco de teste:
  - o enum `TicketConfirmation` tem exatamente `PENDENTE`, `CONFIRMADA`, `AUTOMATICA`;
  - as quatro colunas existem em `Ticket` e são anuláveis;
  - o enum `EventType` contém `CONFIRMADO`, `CONFIRMADO_AUTOMATICO`, `CONFIRMACAO_LEMBRETE`;
  - o índice parcial `Ticket_confirmation_pending_idx` existe;
  - o CHECK `Ticket_confirmation_check` rejeita (`UPDATE` direto por `db.$executeRaw`, esperando erro `23514`): `PENDENTE` sem `confirmationDueAt`; `PENDENTE` com status diferente de `RESOLVIDO`; `CONFIRMADA` sem `confirmedAt`; `confirmationDueAt` preenchido com `confirmationStatus` nulo;
  - um chamado criado normalmente nasce com as quatro colunas nulas.

  Em `tests/confirmation-labels.test.ts`: `resolvedLabel('RESOLVIDO', null) === 'Resolvido'`, as três variantes acima, `resolvedLabel('EM_ATENDIMENTO', 'PENDENTE') === 'Em atendimento'`, e `confirmationDueAt(new Date('2026-11-24T10:00:00Z')).toISOString() === '2026-11-27T10:00:00.000Z'`.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm test -- tests/migration.test.ts tests/confirmation-labels.test.ts`
  Expected: FAIL (enum, colunas e módulo não existem).

- [ ] **Step 3: Migration, schema e módulo**

  `migration.sql` (SQL à mão, mesmo estilo de `202611180002_vehicles`, dentro de `BEGIN; ... COMMIT;`):
  - `CREATE TYPE "TicketConfirmation" AS ENUM ('PENDENTE','CONFIRMADA','AUTOMATICA');`
  - `ALTER TABLE "Ticket"` com `ADD COLUMN "confirmationStatus" "TicketConfirmation"`, `"confirmationDueAt" TIMESTAMP(3)`, `"confirmedAt" TIMESTAMP(3)`, `"confirmationReminderAt" TIMESTAMP(3)`, todas sem default.
  - `ALTER TYPE "EventType" ADD VALUE` para os três eventos novos.
  - CHECK `"Ticket_confirmation_check"`:
    - nulo ⇒ `dueAt`, `confirmedAt` e `reminderAt` nulos;
    - `PENDENTE` ⇒ `status='RESOLVIDO'`, `dueAt` preenchido, `confirmedAt` nulo;
    - `CONFIRMADA` ou `AUTOMATICA` ⇒ `status='RESOLVIDO'`, `confirmedAt` preenchido, `dueAt` nulo.
  - `CREATE INDEX "Ticket_confirmation_pending_idx" ON "Ticket"("confirmationDueAt") WHERE "confirmationStatus"='PENDENTE';`
  - Não preencher nenhuma linha existente.

  `schema.prisma`: enum, quatro campos em `Ticket`, três valores em `EventType`; comentário apontando que o CHECK e o índice parcial vivem na migration (como `Vehicle`/estoque). Rodar `npm run db:generate`.

  `confirmation.ts`, `labels.ts` e `titles` conforme Interfaces.

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm test -- tests/migration.test.ts tests/confirmation-labels.test.ts`
  Expected: PASS. Depois `npm run typecheck && npm run lint`: limpos.

- [ ] **Step 5: Commit**

  ```bash
  git add prisma src tests
  git commit -m "feat(confirmacao): colunas, eventos e rótulos da confirmação"
  ```

---

### Task 2: Resolver, confirmar e recusar

**Files:**
- Modify: `src/lib/services.ts` (`changeStatus`, duas funções novas), `src/lib/validation.ts`
- Test: `tests/confirmation.test.ts` (novo)

**Interfaces:**
- Consumes: `confirmationDueAt` e constantes da Task 1; helpers privados já existentes em `services.ts` (`actor`, `lockedTicket`, `recordTicketEvent`, `AppError`).
- Produces em `services.ts`:
  - `export async function confirmResolution(actorId: string, ticketId: string): Promise<void>`
  - `export async function rejectResolution(actorId: string, ticketId: string, reason: unknown): Promise<void>`
  - `changeStatus` passa a deixar o chamado `PENDENTE` ao resolver, nos casos das Global Constraints.
- Produces em `validation.ts`: `rejectionSchema = z.object({ reason: z.string().trim().min(3, 'Explique o que continua com problema.').max(1000) })`.

- [ ] **Step 1: Escrever os testes que falham**

  `tests/confirmation.test.ts`, com o `before` copiado do padrão de `tests/vehicles.test.ts` (banco `central_test_*`, organização `APP_ORGANIZATION_ID`, filial, usuários `admin`, `tech` (TI), `employee`, `otherEmployee`). Um helper local `resolved()` cria um chamado do `employee`, `claimTicket` pelo `tech`, e resolve com `changeStatus`. Casos:
  - resolver chamado de solicitante `FUNCIONARIO` ativo ⇒ `confirmationStatus='PENDENTE'`, `confirmationDueAt` = `resolvedAt` + 72 h, `confirmedAt` nulo;
  - resolver quando o solicitante está inativo, ou quando o próprio solicitante resolve (usuário `TI` que abriu o chamado), ou chamado de atendimento rápido só com nome ⇒ `confirmationStatus` nulo;
  - `confirmResolution` pelo solicitante ⇒ `CONFIRMADA`, `confirmedAt` preenchido, `confirmationDueAt` nulo, um evento `CONFIRMADO` e nenhum `PushDelivery`;
  - repetir `confirmResolution` ⇒ erro 409 e continua um só evento `CONFIRMADO`;
  - `otherEmployee`, `tech` e `admin` chamando `confirmResolution` e `rejectResolution` ⇒ `AppError` 404, chamado intacto;
  - `confirmResolution` e `rejectResolution` depois do prazo (`db.ticket.update` puxa `confirmationDueAt` para o passado) ⇒ 409, chamado intacto;
  - `rejectResolution` com motivo `'   '` ou `'ab'` ⇒ erro de validação, chamado intacto;
  - `rejectResolution` válido ⇒ status `EM_ATENDIMENTO`, mesmo `assigneeId`, `resolvedAt` nulo, quatro colunas de confirmação nulas, evento `REABERTO` com `fromStatus='RESOLVIDO'`, `toStatus='EM_ATENDIMENTO'`, `note` = motivo, `actorId` = solicitante;
  - recusa com responsável inativo, ou técnico que saiu da equipe do chamado ⇒ status `NOVO`, `assigneeId` nulo, evento `REABERTO` com `toStatus='NOVO'`;
  - resolver de novo depois da recusa ⇒ novo `PENDENTE` com prazo novo;
  - chamado da Frota recusado volta a aceitar `setTicketVehicle`.
  - chamado resolvido antes da migration (simulado com `resolvedAt` e status `RESOLVIDO` e colunas nulas) ⇒ `confirmResolution` retorna 409 (não está aguardando).

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm test -- tests/confirmation.test.ts`
  Expected: FAIL (funções inexistentes, `changeStatus` não deixa pendente).

- [ ] **Step 3: Implementar**

  - `changeStatus`: depois de decidir `RESOLVIDO`, ler o solicitante dentro da transação (`tx.user.findFirst` com `id: ticket.requesterId`, `organizationId` do ator, `active: true`, `role: 'FUNCIONARIO'`). Se existir e `requester.id !== actorId`, o mesmo `tx.ticket.update` já grava `confirmationStatus: 'PENDENTE'` e `confirmationDueAt: confirmationDueAt(occurredAt)`. Em qualquer outra transição de status, as colunas ficam como estão (nulas).
  - `confirmResolution`: `actor(tx, actorId)` sem restrição de papel, `lockedTicket`; se `ticket.requesterId !== actorId` ⇒ `AppError('Chamado não encontrado.', 404)` (sem usar `visible`, para valer para qualquer papel); se não está `RESOLVIDO` + `PENDENTE` + `confirmationDueAt > agora` ⇒ `AppError('Este chamado não está aguardando confirmação.', 409)`. Atualiza para `CONFIRMADA`, `confirmedAt: agora`, `confirmationDueAt: null`, `confirmationReminderAt` mantido; evento `CONFIRMADO` (`fromStatus`/`toStatus` `RESOLVIDO`).
  - `rejectResolution`: mesma guarda; valida `rejectionSchema` (a validação roda antes de ler o banco); lê o responsável; se ele existe, está ativo e (`role==='ADMIN'` ou `role==='TI'` com `teamId === ticket.teamId`), o novo status é `EM_ATENDIMENTO` mantendo `assigneeId`; senão `NOVO` e `assigneeId: null`. O mesmo `update` limpa `resolvedAt`, `waitingReason`, `waitingNote` e as quatro colunas de confirmação. Evento `REABERTO` com `targetUserId` = responsável mantido (ou nulo), `note` = motivo.
  - Nenhuma outra função muda.

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm test -- tests/confirmation.test.ts tests/vehicles.test.ts tests/critical.test.ts`
  Expected: PASS (os dois últimos garantem que resolver e a Frota continuam iguais).

- [ ] **Step 5: Commit**

  ```bash
  git add src tests
  git commit -m "feat(confirmacao): resolver deixa pendente; solicitante confirma ou recusa"
  ```

---

### Task 3: Aviso, fechamento automático e push

**Files:**
- Create: `src/lib/confirmation-sweep.ts`
- Modify: `src/lib/scheduled-run.ts`, `src/lib/push-worker.ts` (`startPushWorker`), `src/lib/ticket-events.ts` (destinatários)
- Test: `tests/confirmation-sweep.test.ts` (novo), `tests/notifications.test.ts` (ajustar o texto de `RESOLVIDO` se algum teste o afirmar e acrescentar os casos abaixo), `tests/scheduled.test.ts`

**Interfaces:**
- Consumes: constantes de `confirmation.ts`; `recordTicketEvent`.
- Produces: `export async function runConfirmationSweep(now?: Date): Promise<{ reminded: number; closed: number }>` em `confirmation-sweep.ts`. `runScheduledMaintenance` devolve também `confirmationsClosed: number` e `confirmationReminders: number`, e roda o sweep **antes** do despacho de push (para os lembretes saírem na mesma rodada), usando `options.now`.

- [ ] **Step 1: Escrever os testes que falham**

  `tests/confirmation-sweep.test.ts` (mesmo `before` da Task 2):
  - chamado `PENDENTE` com prazo em 20 h (`db.ticket.update` ajusta) ⇒ `runConfirmationSweep()` cria um evento `CONFIRMACAO_LEMBRETE`, grava `confirmationReminderAt`, não fecha; uma segunda chamada não cria outro lembrete (`reminded: 0`);
  - chamado com prazo em 30 h ⇒ nem aviso nem fechamento;
  - prazo vencido ⇒ `AUTOMATICA`, `confirmedAt` preenchido, `confirmationDueAt` nulo, um evento `CONFIRMADO_AUTOMATICO` com `actorId` = responsável do chamado e `metadata.automatic === true`; chamado vencido que nunca recebeu lembrete fecha sem lembrete;
  - **corrida:** `Promise.all` de `confirmResolution` e `runConfirmationSweep(depoisDoPrazo)` sobre o mesmo chamado vencido na hora da disputa ⇒ no fim há exatamente um entre `CONFIRMADO` e `CONFIRMADO_AUTOMATICO`, nunca os dois, e a linha tem um só estado final coerente;
  - solicitante desativado (`active: false`) com chamado vencido ⇒ ainda fecha `AUTOMATICA`;
  - chamado `CONFIRMADA`, nulo ou antigo nunca é tocado;
  - o lembrete gera `PushDelivery` para a assinatura ativa do solicitante, e a recusa (`rejectResolution`) gera `PushDelivery` para o responsável (ou para os técnicos da equipe quando volta `NOVO`); `CONFIRMADO` e `CONFIRMADO_AUTOMATICO` não geram nenhum.

  `tests/scheduled.test.ts`: `runScheduledMaintenance({ dispatch: async () => 0, now })` devolve `confirmationsClosed` e `confirmationReminders` numéricos e fecha um chamado vencido de fixture.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm test -- tests/confirmation-sweep.test.ts tests/scheduled.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implementar**

  - `runConfirmationSweep`: candidatos por `db.ticket.findMany` filtrando `organizationId: APP_ORGANIZATION_ID`, `confirmationStatus: 'PENDENTE'`, em lotes (limite 200, como o expurgo de fotos), um para fechar (`confirmationDueAt <= now`) e um para lembrar (`confirmationReminderAt: null`, `confirmationDueAt > now`, `<= now + 24 h`). Cada chamado em **transação própria**: trava a linha (`SELECT ... FOR UPDATE` como `lockedTicket`), **reconfere** `PENDENTE` e as condições de prazo e só então atualiza e grava o evento; se a reconferência falhar, ignora (outra transação venceu). Autor dos eventos = `assigneeId` do chamado; se for nulo, ignora o chamado e registra `console.error` sem dados pessoais (não deve acontecer).
  - Fechamento: `CONFIRMADO_AUTOMATICO` (`fromStatus`/`toStatus` `RESOLVIDO`, `metadata: { automatic: true }`). Lembrete: `CONFIRMACAO_LEMBRETE`, grava `confirmationReminderAt`.
  - `ticket-events.ts`, em `queueEventNotifications`: `REABERTO` ⇒ `{ id: ticket.assigneeId }` se houver responsável, senão `{ role: 'TI', teamId: ticket.teamId }`; `CONFIRMACAO_LEMBRETE` ⇒ `{ id: ticket.requesterId }`. `CONFIRMADO` e `CONFIRMADO_AUTOMATICO` ficam sem destinatário.
  - `scheduled-run.ts`: chamar o sweep antes do laço de despacho e somar ao retorno.
  - `startPushWorker` (fora da Vercel): dentro de `tick`, rodar `runConfirmationSweep()` no máximo a cada 15 minutos (`lastSweep`, no mesmo estilo de `lastCleanup`).

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm test -- tests/confirmation-sweep.test.ts tests/scheduled.test.ts tests/notifications.test.ts tests/confirmation.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src tests
  git commit -m "feat(confirmacao): aviso e fechamento automático na rotina agendada"
  ```

---

### Task 4: Métricas do chamado reaberto

**Files:**
- Modify: `src/lib/analytics-query.ts`, possivelmente `src/lib/analytics-service.ts` (só se um teste mostrar quebra), `docs/metrics.md`
- Test: `tests/management.test.ts` (ou o arquivo de métricas existente; reutilize o padrão de fixtures dele)

**Interfaces:**
- Consumes: `rejectResolution` e `changeStatus` das tasks anteriores.
- Produces: nenhuma assinatura nova. O resultado esperado de `analytics-query`: chamado reaberto continua `reliable`.

- [ ] **Step 1: Escrever os testes que falham**

  No arquivo de testes de métricas, com chamados criados pelos serviços (resolver → recusar → resolver de novo → confirmar) e os indicadores lidos pelas mesmas funções que as telas usam:
  - chamado resolvido e **depois recusado** (aberto de novo): conta no backlog atual, não conta como resolvido no período, e seus tempos **não** ficam indisponíveis (`reliable` verdadeiro, tempo ativo = soma dos dois trechos em atendimento, sem o intervalo de espera pelo solicitante);
  - o mesmo chamado resolvido pela segunda vez: conta como **uma** resolução, no período do segundo `resolvedAt`, para o responsável final; o tempo até a resolução usa o segundo `resolvedAt`;
  - chamado recusado que volta `NOVO` (sem responsável): conta no backlog como novo, `reliable` verdadeiro, e o responsável anterior não aparece como principal atual;
  - chamado `PENDENTE` conta como resolvido (não está no backlog).

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm test -- tests/management.test.ts`
  Expected: FAIL (o chamado reaberto aparece como não confiável porque `REABERTO` fica fora da lista de eventos de transição).

- [ ] **Step 3: Implementar**

  - `analytics-query.ts`: incluir `'REABERTO'` na lista de tipos da CTE `transitions` e em `assignment_intervals` (`e.type IN ('ASSUMIDO','RESPONSAVEL_ALTERADO')` ... `OR e.type='REABERTO'`), para o intervalo do principal terminar na recusa que devolve `NOVO` e recomeçar na que mantém o responsável (`targetUserId`).
  - Procurar com `grep -n "'RESOLVIDO'" src/lib/analytics-service.ts` qualquer outra consulta que leia tipos de evento e ajustar só se os testes acima falharem por ela.
  - `docs/metrics.md`: nova seção "Confirmação e reabertura" com: a resolução que conta é a última; a recusa limpa `resolvedAt` e devolve o chamado ao backlog; o intervalo de espera pelo solicitante não é tempo do técnico; chamado `PENDENTE` conta como resolvido; a contagem "aguardando confirmação" por filial fica para o perfil Gerente.

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm test -- tests/management.test.ts tests/invalid-filters.test.ts tests/vehicle-analytics.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src tests docs/metrics.md
  git commit -m "feat(confirmacao): métricas reconhecem chamado reaberto"
  ```

---

### Task 5: Telas, ações e documentação

**Files:**
- Modify: `src/app/actions.ts` (`ticketAction`), `src/app/(private)/chamados/[id]/page.tsx`, `src/components/tickets.tsx` (`Status` e `TicketList`), as consultas que alimentam `TicketList` (ver `grep -rn "TicketList" src`), `src/app/globals.css` (só se o banner precisar), `README.md`, `AGENTS.md`
- Create: `tests/e2e/confirmacao.spec.ts`
- Test: `tests/confirmation-ui.test.ts` (novo, no padrão de `tests/vehicle-ui.test.ts`)

**Interfaces:**
- Consumes: `confirmResolution`, `rejectResolution`, `resolvedLabel`, `eventLabels`.
- Produces: intents `confirm` e `reject` em `ticketAction` (`reject` lê o campo `reason`); `Status` aceita `confirmation?: TicketConfirmation | null`.

- [ ] **Step 1: Escrever os testes que falham**

  `tests/confirmation-ui.test.ts` (padrão de `vehicle-ui.test.ts`: renderização/ação ligada ao serviço, sem navegador): a ação `ticketAction` com `intent=confirm` e `intent=reject` chama o serviço certo e devolve `success`; `reject` sem `reason` devolve erro de formulário; um POST de outra origem é rejeitado como nas outras intents.

  `tests/e2e/confirmacao.spec.ts` (copiar `login`/`logout` e o uso de `stockFixture` de `tests/e2e/veiculo-chamado.spec.ts`): fluxo completo:
  1. funcionário abre um chamado, técnico assume e resolve;
  2. o funcionário abre o chamado e vê a faixa "O técnico marcou como resolvido…" com os botões "Resolveu" e "Continua com problema"; o técnico vê o selo "Resolvido, aguardando confirmação";
  3. "Continua com problema" sem motivo mostra erro; com motivo, o chamado volta "Em atendimento" e a linha do tempo mostra "Solicitante informou que continua com problema";
  4. o técnico resolve de novo, o funcionário clica "Resolveu", a faixa some e aparece "Resolvido, confirmado";
  5. um segundo funcionário abrindo a URL do chamado recebe a página de não encontrado.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm test -- tests/confirmation-ui.test.ts`
  Expected: FAIL (intents inexistentes). O e2e é rodado no Step 4.

- [ ] **Step 3: Implementar**

  - `ticketAction`: `case 'confirm'` ⇒ `service.confirmResolution(user.id, id)`; `case 'reject'` ⇒ `service.rejectResolution(user.id, id, value(form, 'reason'))`. Mesmo `sameOrigin()`, mesmo `revalidatePath` e `schedulePushDispatch()` do restante.
  - Detalhe do chamado: para o solicitante com `confirmationStatus === 'PENDENTE'` e `ticket.requesterId === user.id`, faixa no topo com o texto "O técnico marcou como resolvido. Confira se está funcionando. Se não responder, fecha sozinho em N dias." (N a partir de `confirmationDueAt`, arredondando para cima, mínimo 1), botão "Resolveu" e um `<details>` "Continua com problema" com `textarea name="reason"` obrigatório (`maxLength` 1000) e botão de envio. Para técnico e ADMIN, o selo `resolvedLabel(...)` e, quando `PENDENTE`, o prazo formatado. Os rótulos novos de `eventLabels` já aparecem na linha do tempo; incluir `CONFIRMADO` e `CONFIRMADO_AUTOMATICO` no ponto "completed" (`timeline-dot`) junto de `RESOLVIDO`, e mostrar a `note` do `REABERTO`.
  - O texto do formulário "Resolver chamado" (`O solicitante verá o chamado como resolvido.`) passa a: "O solicitante será avisado e terá 3 dias para confirmar."
  - `Status` em `tickets.tsx`: usa `resolvedLabel(status, confirmation)`; `TicketList` e suas consultas passam `confirmationStatus`. As tabelas gerenciais, o CSV e o PDF **não mudam** (continuam "Resolvido").
  - `README.md`: atualizar a frase "Reabertura está prevista no enum de auditoria, mas não é oferecida na V1" e descrever o fluxo de confirmação (prazo de 3 dias, aviso 1 dia antes, recusa com motivo, fechamento automático, quem não passa por confirmação). `AGENTS.md`: trocar "reabertura" na lista do Escopo por "reabertura fora da confirmação do solicitante" e acrescentar uma linha em "Segurança e permissões" sobre quem responde a confirmação (só o solicitante, 404 para os demais) e uma em "Persistência e concorrência" sobre o `UPDATE` condicional com reconferência do sweep.

- [ ] **Step 4: Rodar e validar tudo**

  Run: `npm test -- tests/confirmation-ui.test.ts`; depois, com PostgreSQL ativo, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` e `npm run test:e2e`.
  Expected: tudo passa; o `workflow.spec.ts` e o axe de "detalhe resolvido" continuam verdes.

- [ ] **Step 5: Commit**

  ```bash
  git add src tests README.md AGENTS.md
  git commit -m "feat(confirmacao): telas de confirmação e documentação"
  ```
