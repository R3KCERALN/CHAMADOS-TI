# Abrir chamado comum: Administrador e Gestor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Execução combinada com o dono: o Codex escreve o código via Orca, o Claude só revisa, **uma tarefa por vez com OK do dono**.

**Goal:** Administrador ganha o botão "Abrir chamado" (chamado comum) e Gestor passa a abrir chamado comum e a acompanhar **somente os próprios**; o Técnico não muda.

**Architecture:** Um ponto central `isRequesterRole(role)` (Funcionário ou Gestor) substitui, nos pontos de permissão, as comparações com `'FUNCIONARIO'` que significam "só vê/confirma o que é dele". Onde `FUNCIONARIO` significa outra coisa (estoque, vínculo de filial por contrato) nada muda. A interface do Gestor reaproveita a visão do funcionário; o Administrador só ganha os pontos de entrada.

**Tech Stack:** Next.js 16 App Router (Server Components + Server Actions), Prisma 7, `node:test` (`npm test`), Playwright + axe (`npm run test:e2e`).

**Spec:** `docs/superpowers/specs/2026-12-10-abrir-chamado-admin-gestor-design.md` (commit 453885f). Ler também `AGENTS.md` (permissões e isolamento; esta versão do Next tem mudanças incompatíveis: consultar `node_modules/next/dist/docs/` antes de usar uma API em dúvida) e `docs/organization-model.md`.

## Global Constraints

- O Técnico **não** ganha botão "Abrir chamado" (só "Atendimento rápido"); a rota `/chamados/novo` continua acessível a ele por URL, como hoje; não fechar nem abrir essa brecha.
- O Gestor **nunca** vê a fila, chamados de outros, nem ação de atendimento (assumir, resolver, apoio, transferir, mudar de equipe, classificar, localização, veículo, materiais); outro chamado = 404 em detalhe, comentário, `/notificacoes/[id]`, busca por número, push e atualização ao vivo.
- Organização sempre do ator; equipe (sem valor padrão), veículo (Frota) e local validados no servidor; o servidor nunca confia em role/solicitante vindo do cliente.
- Gestor: filiais/unidades = **todas as ativas da organização** (`locationOptions` só restringe `FUNCIONARIO`; manter assim). Chamado do Gestor: `origin = PORTAL`, `status = NOVO`, `requesterId = gestor`.
- Confirmação ("Resolveu / Continua com problema"): solicitante **Funcionário ou Gestor** é chamado a confirmar; solicitante TI/ADMIN **não** (regra atual preservada).
- PT-BR; mobile-first; alvos ≥ 48 px; textos ≥ 12 px; cores só dos tokens de `src/app/redesign.css`.
- Sem migrations. Testes só em bancos `central_test_*` (`npm test`; `npm run build` antes de `npm run test:e2e`, que usa o último build). Sem push/merge/PR sem OK. Sem segredos.
- Um commit por tarefa, mensagem indicada; commits do Claude/subagentes terminam com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Gestor lendo chamado de outra pessoa** por URL do detalhe, por `/notificacoes/[id]`, por comentário, por confirmar/rejeitar, por busca por número: sempre 404 (nunca 403 com informação, nunca dados). → Task 1 (serviço) e Task 2 (e2e).
2. **Gestor forçando `?aba=detalhes`** no próprio chamado: cai em Atendimento; sem link de Detalhes e sem dados de Detalhes no HTML. → Task 1 (`parseTicketTab`/`ticketTabs`) e Task 2 (e2e).
3. **Notificações e atualização ao vivo**: só o solicitante Gestor recebe push/revisão dos próprios chamados; outro Gestor ou Funcionário não; técnicos continuam como hoje. → Task 1 (destinatários e `canRead` do push; `operationalRevision`).
4. **Administrador solicitante do próprio chamado**: não é chamado a confirmar e resolve direto; Gestor solicitante é chamado a confirmar. → Task 1 (`needsRequesterConfirmation`).
5. **Barra do celular com no máximo 6 itens**: o item novo não pode empurrar "Indicadores"/"Admin" para fora (`mobileItems.slice(0, 6)` em `src/components/navigation.tsx`). → Task 2 (e2e conta e nomes dos itens por papel).
6. **Gestor tentando atendimento rápido** (`quick`, `requesterName`, `requesterId`) ou ações de técnico por chamada direta: recusado (403/404). → Task 1.

## File Structure

- Create `src/lib/requester.ts` — `isRequesterRole`.
- Modify `src/lib/services.ts` (`createTicket`, `canSee`, `listTickets`), `src/lib/confirmation.ts`, `src/lib/live-updates.ts`, `src/lib/ticket-events.ts`, `src/lib/push-worker.ts`, `src/lib/ticket-tabs.ts`, `src/lib/vehicle-service.ts`, `src/app/actions.ts` (`createTicketAction`), `src/app/notificacoes/[id]/page.tsx` se preciso (Task 1).
- Modify `src/app/(private)/page.tsx`, `src/app/(private)/chamados/page.tsx`, `src/app/(private)/chamados/novo/page.tsx`, `src/app/(private)/chamados/[id]/page.tsx`, `src/components/navigation.tsx`, `src/components/tickets.tsx` (rótulos/links), `src/app/redesign.css` só se um ajuste de espaçamento for inevitável (Task 2).
- Tests: `tests/requester.test.ts`, `tests/ticket-tabs.test.ts` (estender), `tests/confirmation.test.ts` ou o arquivo que já cobre `needsRequesterConfirmation` (estender), `tests/notifications.test.ts` (estender), um arquivo de serviço novo `tests/requester-access.test.ts`; `tests/e2e/abrir-chamado.spec.ts` (novo).

---

### Task 1: Núcleo de permissão do solicitante

**Modelo sugerido:** Codex alto para implementar; revisão **Opus 5.5, esforço alto** (permissões por papel).

**Files:** os de `src/lib/*`, `src/app/actions.ts` e `src/app/notificacoes/[id]/page.tsx` acima; testes unitários acima.

**Interfaces:**
- Produces: `isRequesterRole(role: Role): boolean` em `src/lib/requester.ts` — `true` para `'FUNCIONARIO'` e `'GESTOR'`, `false` para os demais. Todo ponto de permissão que significa "só o que é meu" usa essa função.

- [ ] **Step 1: Mapear os usos de `'FUNCIONARIO'`** (`rg -n "FUNCIONARIO" src | rg -v "src/generated"`) e classificar cada um no relatório como **troca** (significa "solicitante") ou **fica** (estoque, vínculo de filial por contrato `organization-service.ts` `restricted`/`resolveLocation`, cadastro de usuário, rótulos). Troca esperada: `services.ts` `createTicket` (papéis do chamado comum: `['FUNCIONARIO','TI','ADMIN']` ganha `'GESTOR'`; **o rápido continua só `techRoles`**), `canSee`, `listTickets` (papéis aceitos, `where = { requesterId }`, filtros de técnico e ordem `novos`), `confirmation.ts` `needsRequesterConfirmation`, `live-updates.ts` (papéis e ramo por usuário), `ticket-events.ts` (destinatários: o solicitante Gestor), `push-worker.ts` (`canRead` do chamado), `actions.ts` `createTicketAction`, `ticket-tabs.ts` (`parseTicketTab` e `ticketTabs`: Gestor solicitante tem só Atendimento e Histórico), `vehicle-service.ts` `vehicleOptions` (Gestor precisa dos veículos para abrir Frota), `/notificacoes/[id]`. Outros que o mapeamento achar e forem "solicitante" entram aqui; dúvida de permissão: parar e perguntar no relatório.
- [ ] **Step 2: Escrever os testes que falham** (`tests/requester.test.ts`, `tests/requester-access.test.ts` e extensões): `isRequesterRole` para os quatro papéis; `createTicket` comum como ADMIN (solicitante = o admin, `origin PORTAL`, `status NOVO`) e como GESTOR (solicitante = gestor, equipe escolhida, filial qualquer da organização, Frota exige veículo); `createTicket` rápido (`quick`/`requesterName`/`requesterId`) como GESTOR → recusado; `canSee`/`getTicket` do Gestor: o próprio sim, o de outra pessoa → `AppError` 404, de outra organização → 404; `listTickets` do Gestor devolve só `requesterId = ele`, também com filtro `novos`/`meus`; `addComment`, `confirmResolution`, `rejectResolution` do Gestor no próprio chamado funcionam e no alheio → 404; `needsRequesterConfirmation`: GESTOR `true`, FUNCIONARIO `true`, TI `false`, ADMIN `false`; `parseTicketTab('detalhes','GESTOR') === 'atendimento'` e `ticketTabs('GESTOR')` com 2 abas, Funcionário idem, TI/ADMIN 3; destinatários de push de um evento de chamado de Gestor = técnicos/ADMIN pelas regras de hoje **mais** o solicitante Gestor, **não** outro Gestor nem Funcionário; `operationalRevision` do Gestor usa a revisão do usuário (como o funcionário) e não a da organização; o `canRead` do `push-worker` aceita o solicitante Gestor e recusa outro Gestor.
- [ ] **Step 3: Rodar `npm test` e ver os novos falharem** pelo motivo certo (papel recusado / função ausente).
- [ ] **Step 4: Implementar** `isRequesterRole` e as trocas do Step 1, sem alterar nenhuma consulta além do escopo `requesterId` já usado para o funcionário e sem tocar no que "fica". Nenhuma regra nova de equipe/veículo/local: o Gestor passa pelos mesmos validadores do chamado comum.
- [ ] **Step 5: Verificar** `npx prettier --check` nos alterados (`--write` antes; `globals.css`/`README.md` já falham na base, não reformatar), `npm run lint`, `npm run typecheck`, `npm test` completo (413 + novos; flakes conhecidos: `tests/scheduled.test.ts:95` e timeout ocasional em `tests/management.test.ts`, reexecutar o arquivo isolado e relatar). Sem build/e2e nesta tarefa (as páginas do Gestor continuam redirecionando até a Task 2).
- [ ] **Step 6: Commit** `feat(permissoes): solicitante Gestor e núcleo isRequesterRole`.

---

### Task 2: Interface — Administrador abre chamado; Gestor abre e acompanha os próprios

**Modelo sugerido:** Codex alto para implementar; revisão Sonnet 5.5 esforço alto (UI; as permissões já passaram pela Opus na Task 1) — o revisor também confere por leitura que nenhuma página abre dado a mais para o Gestor.

**Files:** páginas, navegação e `tests/e2e/abrir-chamado.spec.ts` listados em "File Structure".

**Interfaces:**
- Consumes: `isRequesterRole` (Task 1).

- [ ] **Step 1: Escrever `tests/e2e/abrir-chamado.spec.ts`** (fixtures próprias: empresa com CNPJ único, equipes, usuários ADMIN, TI, GESTOR, FUNCIONARIO, um chamado de cada solicitante; sem acoplar a outras specs; padrão de `redesign.spec.ts`/`filtros.spec.ts`; axe wcag2a/aa/21aa e sem overflow horizontal a 390 e 1440 px): **ADMIN** vê "Abrir chamado" no início, no cabeçalho de `/chamados` e no menu lateral (1440), abre o formulário, escolhe equipe/impacto/descrição, cria e cai no chamado com o aviso de criado; continua com "Atendimento rápido"; **TI** continua só com "Atendimento rápido" (nenhum link "Abrir chamado" em início, fila, menu); **GESTOR** vê "Meus chamados" e "Abrir chamado" no menu (PC) e a barra do celular com "+ Abrir"; abre um chamado comum (equipe escolhida, filial qualquer); vê **só** o dele em "Meus chamados" (sem filtros de fila, sem abas de fila); abre o próprio detalhe com 2 abas (sem "Detalhes", e `?aba=detalhes` cai em Atendimento sem HTML de "Classificação técnica"), comenta, e depois que um técnico resolve o chamado vê a faixa e responde "Resolveu"; **Review Focus 1**: com o id de um chamado de outra pessoa, `/chamados/<id>`, `/notificacoes/<id>` e a busca por número devolvem "não encontrado" (sem dados); `/gestor` e a gestão seguem funcionando; **Review Focus 5**: ADMIN e GESTOR no celular têm no máximo 6 itens e todos os nomes esperados (ADMIN mantém "+ Rápido" e "Indicadores"; GESTOR mostra "Meus chamados", "+ Abrir", "Estoque", "Indicadores"); funcionário inalterado.
- [ ] **Step 2: Rodar** `npm run build` e `npm run test:e2e -- tests/e2e/abrir-chamado.spec.ts`: falha pelo motivo certo (botão/páginas ausentes).
- [ ] **Step 3: Implementar a interface.** (a) **Administrador**: "Abrir chamado" (`/chamados/novo`) ao lado do "Atendimento rápido" em `(private)/page.tsx` (bloco de ação), no cabeçalho de `chamados/page.tsx` (dois botões, o principal continua o atendimento rápido) e no menu lateral (`navigation.tsx`, abaixo do rápido); **no celular o limite de 6 itens é mantido**: o ADMIN não ganha item novo na barra (o "Abrir chamado" fica no início e na fila, ambos visíveis no celular) — registrar essa decisão no relatório. (b) **Gestor**: remover os redirecionamentos para `/gestor` em `chamados/page.tsx`, `chamados/novo/page.tsx` e `chamados/[id]/page.tsx`; nas páginas trocar `employee = role === 'FUNCIONARIO'` por `isRequesterRole(role)` onde significa "visão do solicitante"; menu lateral e celular do Gestor: "Meus chamados" (`/chamados`), "Abrir chamado"/"+ Abrir" (`/chamados/novo`), mais os itens atuais (Estoque, Indicadores); o início (`/`) do Gestor continua indo para `/gestor`; `/atendimento-rapido` continua só para TI/ADMIN. O detalhe do Gestor usa exatamente a visão do funcionário (2 abas, bloco somente leitura de contexto/equipe no fim de Atendimento, sem barra de ação, sem "Mais ações", sem resumo lateral). Nenhuma consulta nova nem dado a mais para o Gestor.
- [ ] **Step 4: Verificar:** `npx prettier --check` (alterados; não reformatar `globals.css`/`README.md`), `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e` completo (zero skip; `grep -rn "test.only(\|test.fixme(\|\.skip(" tests` vazio), capturas 390 e 1440 em `test-results/screenshots/abrir-chamado-*.png` (admin início/fila/menu, gestor menu/Meus chamados/formulário/detalhe) vistas e descritas no relatório.
- [ ] **Step 5: README**: uma frase curta em "Uso e permissões": Administrador e Gestor abrem chamado comum; o Gestor acompanha só os que abriu; o Técnico usa o atendimento rápido.
- [ ] **Step 6: Commit** `feat(ui): abrir chamado para Administrador e Gestor`.
