# OS da Manutenção — plano de implementação

> Spec: `docs/superpowers/specs/2026-12-19-os-manutencao-design.md` (aprovada, com retenção de 60 dias). Execução: agente Codex no Orca escreve cada task; Claude revisa e roda os testes com banco.

**Goal:** o Paulo Henrique Portela (único com `podeAbrirOS`) abre uma OS para um cliente, com produto, defeito, nome e telefone do cliente, pedido (PDF ou imagem) e técnico da Manutenção. O técnico avalia, organiza a prioridade das suas OS, executa, faz visita técnica se preciso e conclui. Dados pessoais do cliente são apagados até 60 dias após a conclusão.

**Architecture:** tabelas `WorkOrder`, `WorkOrderAttachment` e `WorkOrderEvent`; campo `User.podeAbrirOS`; nova equipe `MANUTENCAO` (trigger de criação por organização, como as demais). Serviço em `src/lib/work-orders.ts`. Abertura com anexo por API multipart (atômica). Páginas `/os`, `/os/novo`, `/os/[id]`. Marcação de `podeAbrirOS` na administração de usuários. Limpeza de dados pessoais na rotina agendada.

## Regras globais

- Abrir OS: só `podeAbrirOS` (qualquer papel). Os outros: 404.
- Ver lista e detalhe: quem abriu, o técnico responsável, técnicos ativos da equipe MANUTENCAO e ADMIN. Outros: 404. GESTOR nunca.
- Avaliar, mudar etapa, concluir: técnico responsável e ADMIN. Organizar prioridade: só o técnico responsável, só as OS dele.
- Reatribuir: ADMIN e quem abriu. O técnico precisa estar ativo e na equipe MANUTENCAO.
- Etapas em ordem: ABERTA → EM_AVALIACAO → EM_MANUTENCAO ⇄ EM_VISITA_TECNICA → CONCLUIDA. Sem volta depois de concluída.
- Produto: tipo (texto, 2 a 60), marca (2 a 60), modelo (2 a 60), número de série opcional (até 60).
- Defeito relatado: 10 a 500 caracteres.
- Cliente: nome (2 a 100), telefone (8 a 20, só dígitos, espaço, parênteses, hífen e +).
- Pedido: 1 arquivo obrigatório na abertura, PDF até 5 MB (tipo por `%PDF-`) ou imagem até 4 MB (convertida como os pedidos de compra).
- Avaliação: 10 a 1000 caracteres, registrada ao sair de EM_AVALIACAO.
- Conclusão: relatório de 10 a 1000 caracteres.
- Prioridade: posições 1..n por técnico, sem buracos, reordenadas em transação.
- Erros sem stack trace; PT-BR; organização sempre do ator.
- Sem pagamento, valor, push ou compra. Cliente e telefone nunca em logs ou eventos.

## Task 1: Modelo, migrations e equipe MANUTENCAO

**Files:** `prisma/schema.prisma`, `prisma/migrations/202612200001_work_orders/migration.sql`, `prisma/migrations/202612200002_manutencao_team/migration.sql`, `src/lib/teams.ts` (adicionar `MANUTENCAO` a `TEAM_KEYS` e `teamLabels`, **sem** pôr em `ENABLED_TEAM_KEYS`), `src/lib/work-orders.ts` (só tipos e constantes), `tests/work-orders-schema.test.ts`.

- `User.podeAbrirOS Boolean @default(false)`.
- Enum `WorkOrderStatus { ABERTA EM_AVALIACAO EM_MANUTENCAO EM_VISITA_TECNICA CONCLUIDA }`; enum `WorkOrderAttachmentKind { PDF IMAGEM }`; enum `WorkOrderEventType` com CRIADA, ETAPA_ALTERADA, ATRIBUIDA, PRIORIDADE_ALTERADA, AVALIACAO_REGISTRADA, CONCLUIDA, DADOS_PESSOAIS_REMOVIDOS.
- `WorkOrder`: campos da spec, com `customerName String?`, `customerPhone String?`, `personalDataPurgedAt DateTime?`, `priorityPosition Int`, `concludedAt DateTime?`, `assessment String?`, `conclusion String?`, `openedById`, `assigneeId`, `organizationId`.
- `WorkOrderAttachment` (1 por OS, unique em `workOrderId`) e `WorkOrderEvent`.
- Migration 1: as tabelas, enums, CHECKs (status/concluded_at coerentes; mime e tamanho do anexo; `concludedAt` obrigatório quando CONCLUIDA; `customerName` e `customerPhone` ou ambos nulos ou ambos preenchidos), FKs `ON DELETE RESTRICT`, trigger de organização cruzada (padrão de `202612180001_purchase_requests`).
- Migration 2: insere a equipe MANUTENCAO nas organizações existentes e atualiza a função de criação de equipes da organização (seguir o padrão de `202611100001_teams`).
- Testes DB: CHECKs; organização cruzada recusada; equipe MANUTENCAO criada para organizações existentes e novas.
- Validar: `npm run db:generate`; `npm test -- tests/work-orders-schema.test.ts`.

## Task 2: Serviço

**File:** `src/lib/work-orders.ts`.

- `createWorkOrder(actorId, input, attachment)`: exige `podeAbrirOS`; técnico responsável ativo da equipe MANUTENCAO; grava OS, anexo e evento CRIADA na mesma transação. Posição de prioridade = última + 1 do técnico.
- `listWorkOrders(actorId, { status?, assigneeId?, page })`, `getWorkOrder(actorId, id)` (sem dados pessoais para quem não pode vê-los: quem vê a OS vê; só ver).
- `startAssessment`, `registerAssessment`, `moveToMaintenance`, `moveToVisit`, `backToMaintenance`, `conclude`: cada uma valida etapa, grava evento com ator; `conclude` exige relatório.
- `reorderPriorities(actorId, orderedIds)`: só o responsável; só as OS dele não concluídas; reatribui posições 1..n em transação com row lock.
- `reassignWorkOrder(actorId, id, newAssigneeId)`: ADMIN ou quem abriu; grava ATRIBUIDA.
- `readWorkOrderAttachment(actorId, id)`: mesma regra de ver.
- `purgeExpiredWorkOrderPersonalData(now, limit)`: OS CONCLUIDA com `concludedAt <= now - 60 dias` e `personalDataPurgedAt` nulo: zera nome e telefone, apaga anexo, grava `personalDataPurgedAt` e evento DADOS_PESSOAIS_REMOVIDOS. Falha de uma OS não interrompe as outras.
- Testes DB (padrão de `tests/purchase-request-service.test.ts`): permissões por papel e por marcação; etapas fora de ordem recusadas; conclusão sem relatório recusada; reordenação 1..n sem buracos; técnico não reordena OS de outro; reatribuição só para técnico da MANUTENCAO ativo; retenção (46 dias apaga, 44 fica, OS não concluída nunca); cliente e telefone ausentes dos eventos.

## Task 3: Rotas de API e rotina agendada

**Files:** `src/app/api/os/route.ts` (POST), `src/app/api/os/[id]/anexo/route.ts` (GET), `src/lib/scheduled-run.ts` (novo passo de retenção, com contador e falha isolada).

- POST: `verifyOrigin`, `operationalSession()`, multipart, `Content-Length` ≤ 5 MB + 64 KB; campos de produto, cliente, defeito, `assigneeId`, `attachment` (1 arquivo obrigatório). Resposta 201 com `{ id }`.
- GET anexo: PDF com `attachment`, imagem com `inline`; `privateHeaders` e `nosniff`.
- Testes: `tests/work-order-routes.test.ts` (stub de `next/headers` como em `tests/report-route.test.ts`): sem sessão 401; origem errada 403; funcionário sem marcação e gestor recusados; Paulo com marcação cria com PDF (201); técnico da MANUTENCAO lê o PDF (200); outro técnico 404.
- Rotina: passo de retenção com contador `workOrderPersonalDataPurged` em `tests/scheduled.test.ts`.

## Task 4: Páginas, administração e menu

**Files:** `src/app/(private)/os/page.tsx`, `.../os/novo/page.tsx`, `.../os/[id]/page.tsx`, `src/components/work-orders/*.tsx`, `src/app/(private)/admin/usuarios` (checkbox "Pode abrir OS" para ADMIN), `src/components/navigation.tsx` (item "OS" para quem pode abrir ou é técnico da MANUTENCAO e para ADMIN), `src/app/(private)/layout.tsx` (bloquear `/os` para quem não pode ver).

- Lista: OS por status e técnico, com posição de prioridade para o técnico; paginação.
- Novo: produto, cliente, defeito, técnico responsável (select de técnicos ativos da MANUTENCAO), pedido (1 arquivo). Envio multipart para `/api/os`.
- Detalhe: dados, anexo, linha do tempo de eventos, ações por etapa (avaliar, iniciar manutenção, visita, concluir), reordenação de prioridade só para o responsável, reatribuição para ADMIN e quem abriu. Ações por Server Action.
- Administração: marcar/desmarcar `podeAbrirOS` por pessoa (só ADMIN).
- PT-BR, mobile-first, alvos de 48 px, sem fonte externa.
- Testes puros: função que ordena prioridade e a que monta a lista de ações por etapa (`tests/work-orders-ui.test.ts`).

## Task 5: e2e, documentação e validação

- `tests/e2e/os-manutencao.spec.ts`: Paulo (com marcação) abre OS com PDF gerado no teste e atribui a técnico da MANUTENCAO; o técnico avalia, reordena, conclui; funcionário sem marcação e gestor não veem `/os`; equipe MANUTENCAO habilitada só no teste (como em `tests/e2e/veiculo-chamado.spec.ts`, via `ENABLED_TEAMS_OVERRIDE`).
- `AGENTS.md`: setor Manutenção e OS (cliente externo, `podeAbrirOS`, retenção de 60 dias), exceção `POST /api/os`, e nota de que OS não tem pagamento nem compra.
- Validação final: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`.
