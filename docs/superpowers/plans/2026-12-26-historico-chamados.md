# Histórico de chamados — plano de implementação

> Spec: `docs/superpowers/specs/2026-12-26-historico-chamados-design.md` (aprovada). Execução: agente Codex no Orca escreve cada task; Claude revisa e roda os testes com banco.

**Goal:** `/chamados` ganha a aba "Histórico" (só resolvidos), com filtros de período e de técnico (ADMIN), e a aba padrão "Em aberto" (tudo que não está resolvido).

**Architecture:** consulta própria `listTicketHistory` em `src/lib/ticket-history.ts`; componentes genéricos de aba e de filtro de período em `src/components/history/`; nenhuma migration.

## Regras globais

- Resolvido: `status = RESOLVIDO`, período por `resolvedAt` (usar `resolvePeriod` de `src/lib/period.ts`, com o mesmo limite de 5 anos).
- TI: responsável no momento da resolução (`assigneeId`) OU `TicketParticipant` ativo OU `TicketEvent` `APOIO_ADICIONADO` com `targetUserId` = ele (apoio removido também conta).
- ADMIN: todos os resolvidos da organização; filtro de técnico casa com responsável ou apoio.
- GESTOR e FUNCIONARIO: 404 na aba.
- Linha sem acesso atual ao chamado: mostra número, descrição resumida, categoria, data de resolução e papel (Responsável ou Apoio); sem link para o detalhe.
- Paginação de 20, ordenação por `resolvedAt` decrescente.
- Organização sempre do ator; PT-BR; alvos de 48 px.

## Task 1: Serviço e testes

**Files:** `src/lib/ticket-history.ts`, `tests/ticket-history.test.ts`.

- `listTicketHistory(actorId, input)`: retorna `{ items, total, page }`. Cada item traz `role` (`RESPONSAVEL` ou `APOIO`), `canOpen` (boolean) e os campos básicos. Não traz dado de quem não pode ver o chamado.
- Testes DB (padrão de `tests/work-order-routes.test.ts` e `tests/work-orders-service.test.ts`): TI vê resolvido por ele, apoio atual e apoio removido depois (com `canOpen=false`); não vê resolvido de outro técnico sem participação; apoio adicionado e removido antes da resolução entra; ADMIN filtra por técnico (responsável ou apoio); período hoje, 30 dias e personalizado usam `resolvedAt`; data inválida recusada; GESTOR e FUNCIONARIO recebem 404.

## Task 2: Interface

**Files:** `src/app/(private)/chamados/page.tsx`, `src/components/history/*.tsx`, `src/lib/services.ts` (aba padrão exclui RESOLVIDO no `listTickets`, sem mudar os outros filtros).

- Abas: "Em aberto" (padrão) e "Histórico". Em "Em aberto" o filtro "Todos" não inclui resolvidos.
- Histórico: filtro de período (hoje, 7 dias, 30 dias, este mês, mês anterior, personalizado com datas), filtro de técnico só para ADMIN, tabela com número, descrição, categoria, técnico responsável, papel, data de resolução. Linha sem acesso mostra texto "Sem acesso ao detalhe" no lugar do link.
- Componentes genéricos em `src/components/history/` (aba e filtro de período), reutilizáveis pelas OS depois.
- PT-BR, mobile-first, alvos de 48 px, sem fonte externa.

## Task 3: e2e e validação

- `tests/e2e/historico-chamados.spec.ts`: TI resolve um chamado, outro técnico o encontra como apoio; ADMIN filtra por técnico; funcionário e gestor não veem a aba.
- Validação: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`.
