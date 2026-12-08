# Redesenho de UI/UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar cores com significado, texto e botões maiores, menu mais claro, card de fila colorido pela urgência e uma tela de chamado em abas, sem mudar nenhuma regra do sistema.

**Architecture:** Fase 1 acrescenta uma folha de estilo (`src/app/redesign.css`, importada depois de `globals.css`) com tokens de cor e tamanho e sobrescreve as classes compartilhadas; duas funções puras (`src/lib/ticket-tone.ts`) decidem urgência e tom de status. Fase 2 quebra o Server Component `chamados/[id]/page.tsx` (741 linhas) em componentes em `src/components/ticket-detail/` e reorganiza em abas por `?aba=` (função pura `src/lib/ticket-tabs.ts`), sem JavaScript novo.

**Tech Stack:** Next.js 16 App Router (Server Components), CSS puro em classes, `lucide-react`, `node:test` via `npm test`, Playwright + axe via `npm run test:e2e`.

**Spec:** `docs/superpowers/specs/2026-12-07-redesign-ui-ux-design.md`. Leia também `AGENTS.md`.

## Global Constraints

- Nenhuma regra de negócio, permissão, consulta de dados, métrica ou migration muda. Quem não vê um bloco hoje não passa a ver (GESTOR sem detalhe operacional; FUNCIONARIO sem classificação, localização, equipe nem materiais).
- PT-BR; mobile-first; sem fontes externas; sem dependência nova; sem cache privado no service worker.
- Estilo no padrão atual: classes CSS, JSX nas telas, ícones `lucide-react`.
- Contraste mínimo 4,5:1 para texto e 3:1 para bordas e ícones que carregam informação. Alvo de toque mínimo 44 px. Nada abaixo de 12 px nas telas tocadas.
- Informação nunca só por cor: toda urgência e todo status tem texto ou ícone junto.
- O axe dos e2e (`wcag2a`, `wcag2aa`, `wcag21aa`) e `noOverflow` em 390 px continuam verdes.
- Cores de partida (o construtor ajusta só para cumprir o contraste, registrando o valor final nos tokens): marca `--green` #176b57 e `--green-dark` #124f42; urgência BLOQUEADO fundo #fdecea, borda #c0392b, texto #8a1f14; PARCIAL fundo #fff3e0, borda #e67e22, texto #8a4b00; BAIXO neutro; status Novo #1d4ed8 sobre #e8f0fe, Em atendimento #176b57 sobre #e3f4ec, Aguardando #6d28d9 sobre #f0eafe, Resolvido #4b5563 sobre #eef0f2, aguardando confirmação #0f766e sobre #e0f5f3.
- Card da fila: cor de urgência só em chamado **aberto** (NOVO, EM_ATENDIMENTO, AGUARDANDO); borda esquerda de 8 px em BLOQUEADO e PARCIAL; título 16 px; eyebrow, apoio e selos de pelo menos 12 px; o card continua um único link; a ordem da fila não muda; nenhuma ação nova no card.
- Botões: `.button` com altura mínima 48 px e fonte 15 px; variante de ação principal `button-large` com 52 px e largura total no celular.
- Abas: no celular (abaixo de 700 px) são uma barra de botões FIXA no rodapé, com ícone e nome, altura >= 56 px, alvos de 48 px e `env(safe-area-inset-bottom)`; no desktop, abas comuns abaixo do cabeçalho. `?aba=atendimento|historico|detalhes`, padrão `atendimento`, valor desconhecido cai no padrão; FUNCIONARIO só tem Atendimento e Histórico; GESTOR continua redirecionado para `/gestor`; ações de fluxo em Atendimento, formulários de dados em Detalhes; faixa de confirmação do solicitante acima das abas; ações de chamado não redirecionam (só "mover de equipe"), então a aba permanece depois de uma ação.
- Nenhuma ação de servidor, campo de formulário ou texto de rótulo muda sem necessidade; os e2e só mudam onde a estrutura exige.
- Validação de cada tarefa: `npm run lint`, `npm run typecheck` e os testes focados; tarefas de tela também rodam `npm run build` seguido de `npm run test:e2e` (o e2e sobe o último build). Testes só em `central_test_*` via `npm test`. Nada de push, merge, PR nem aplicar nada no treino ou na produção.

## Review Focus

Falhas que a spec implica e nenhuma tarefa de tela testaria sozinha, mais prováveis primeiro:

1. Chamado BLOQUEADO já resolvido (ou aguardando confirmação) não pode ficar vermelho: Task 1 (`urgencyOf`) e Task 2 (e2e de fila).
2. Urgência e status só por cor: BLOQUEADO e PARCIAL têm texto visível, BAIXO tem texto para leitor de tela: Task 2.
3. `?aba=` repetido (`aba=a&aba=b` chega como lista), vazio ou com maiúsculas cai no padrão: Task 6.
4. FUNCIONARIO que força `?aba=detalhes` recebe Atendimento e nenhum dado do Detalhes no HTML: Tasks 6 e 8.
5. Paginação de comentários na aba Atendimento e de eventos na aba Histórico preservam `aba` e o outro parâmetro: Task 8.
6. No celular, a barra de abas fixa no rodapé e a barra de ação fixa (empilhada acima dela) não cobrem o último conteúdo nem os campos focados com o teclado aberto, e o formulário de resolução existe uma só vez na página: Tasks 8 e 9.

## Estrutura de arquivos

- Criar `src/app/redesign.css`; importar em `src/app/layout.tsx` logo depois de `./globals.css`. Uma folha só, com seções comentadas por tarefa; remove-se apagando o arquivo e o import.
- Criar `src/lib/ticket-tone.ts` e `tests/ticket-tone.test.ts` (Task 1).
- Modificar `src/components/tickets.tsx` (Tasks 1 e 2), `src/components/navigation.tsx` e `src/components/shell.tsx` (Task 3), `src/app/(private)/page.tsx` (Task 3).
- Criar `src/lib/ticket-tabs.ts` e `tests/ticket-tabs.test.ts` (Task 6).
- Criar `src/components/ticket-detail/` (Tasks 7 a 9) e reduzir `src/app/(private)/chamados/[id]/page.tsx` a carregar dados e compor.
- Criar `tests/e2e/redesign.spec.ts` (Tasks 2 e 5) e `tests/e2e/chamado-abas.spec.ts` (Tasks 8 a 10).

## Fase 1: cores, tamanhos, menu, fila e botões

### Task 1: Tokens, escala de tamanhos e tons de urgência e status

**Modelo sugerido:** Sonnet 5.5, esforço médio.

**Files:**
- Create: `src/app/redesign.css`, `src/lib/ticket-tone.ts`, `tests/ticket-tone.test.ts`
- Modify: `src/app/layout.tsx` (import), `src/components/tickets.tsx` (`Status`)

**Interfaces:**
- Produces: em `src/lib/ticket-tone.ts`:
  - `urgencyOf(impact: Impact, status: TicketStatus): { level: Impact; tinted: boolean; label: string | null; srLabel: string }`. `tinted` é true só para BLOQUEADO ou PARCIAL com status diferente de RESOLVIDO. `label` é "Bloqueado" ou "Parcial" nesses dois níveis e `null` em BAIXO. `srLabel` é "Urgência bloqueada", "Urgência parcial" ou "Urgência baixa".
  - `statusTone(status: TicketStatus, confirmation?: TicketConfirmation | null): 'NOVO' | 'EM_ATENDIMENTO' | 'AGUARDANDO' | 'RESOLVIDO' | 'CONFIRMACAO'`. `CONFIRMACAO` só para RESOLVIDO com `confirmation === 'PENDENTE'`.
- Produces: variáveis CSS em `:root` de `redesign.css` (`--urgent-*`, `--status-*`, `--text-xs: 12px`, `--text-sm: 14px`, `--text-md: 16px`) e classes `.status-tone-<TONE>` já estilizadas.

- [ ] **Step 1: Escrever o teste que falha** em `tests/ticket-tone.test.ts`: BLOQUEADO e PARCIAL abertos são `tinted`; os mesmos com status RESOLVIDO não são; BAIXO nunca; `label` e `srLabel` conforme acima; `statusTone('RESOLVIDO','PENDENTE') === 'CONFIRMACAO'`, `statusTone('RESOLVIDO','CONFIRMADA') === 'RESOLVIDO'`, `statusTone('NOVO','PENDENTE') === 'NOVO'`.
- [ ] **Step 2: Rodar e ver falhar:** `npm test tests/ticket-tone.test.ts` (módulo inexistente).
- [ ] **Step 3: Implementar** `src/lib/ticket-tone.ts` com as duas funções puras.
- [ ] **Step 4: Criar `redesign.css`** com a seção "Tokens": cores da spec como variáveis, escala de tamanho, `.button` (48 px, 15 px), `.button-large` (52 px; largura total abaixo de 700 px), perigo (`.button.danger`, contorno vermelho), pisos de fonte de 12 px para `.ticket-eyebrow`, `.status`, `.timeline p`, `.event-detail` e demais classes compartilhadas hoje com 9–11 px, e as cores `.status-NOVO`, `.status-EM_ATENDIMENTO`, `.status-AGUARDANDO`, `.status-RESOLVIDO` e `.status-tone-CONFIRMACAO`. Importar em `layout.tsx` depois de `globals.css`.
- [ ] **Step 5: `Status`** passa a acrescentar a classe `status-tone-<tom>` calculada por `statusTone`; o texto continua `resolvedLabel(...)`; markup e acessibilidade não mudam.
- [ ] **Step 6: Verificar:** `npm test tests/ticket-tone.test.ts`, `npm run lint`, `npm run typecheck`, `npm run build`.
- [ ] **Step 7: Commit:** `feat(ui): tokens de cor e tamanho, tons de urgência e status`.

### Task 2: Card da fila com a urgência

**Modelo sugerido:** Sonnet 5.5, esforço médio.

**Files:**
- Modify: `src/components/tickets.tsx` (`TicketList`), `src/app/redesign.css`
- Create: `tests/e2e/redesign.spec.ts`

**Interfaces:**
- Consumes: `urgencyOf`, `statusTone` (Task 1).
- Produces: cada `.ticket-row` leva `data-urgency="<BLOQUEADO|PARCIAL|BAIXO>"` e, só quando `tinted`, a classe `ticket-row-urgent` e `data-tinted="true"`.

- [ ] **Step 1: Escrever o e2e que falha** (`redesign.spec.ts`, mesmo padrão de fixtures de `tests/e2e/confirmacao.spec.ts`: `stockFixture`, `createTicket`, `claimTicket`, `changeStatus`): três chamados da mesma equipe, um BLOQUEADO aberto, um PARCIAL aberto, um BLOQUEADO já resolvido. Logado como técnico em `/chamados`, afirmar: a linha do BLOQUEADO aberto tem `data-tinted="true"` e mostra o texto "Bloqueado"; a do PARCIAL mostra "Parcial"; a do resolvido **não** tem `data-tinted` e não mostra "Bloqueado"; um chamado BAIXO tem o texto "Urgência baixa" (visível só para leitor de tela, mas presente no DOM). Axe nessa página.
- [ ] **Step 2: Rodar e ver falhar** (`npm run build` e depois `npm run test:e2e -- tests/e2e/redesign.spec.ts` se o runner aceitar; senão rodar o conjunto).
- [ ] **Step 3: Implementar** o novo markup: remover `.impact-bar`; selo de urgência com ícone (`lucide-react`) e `label` quando houver, texto `srLabel` com classe de leitor de tela; `Status` à direita; título 16 px. O card continua um `<Link>` único.
- [ ] **Step 4: CSS** em `redesign.css`, seção "Fila": fundo e borda esquerda de 8 px por urgência só em `.ticket-row-urgent`; BAIXO e resolvido neutros com borda fina; `min-height` confortável; foco visível; hover sem perder contraste. Ajustar as regras de `@media (max-width: 700px)` que referenciam `.ticket-row > .impact-bar`.
- [ ] **Step 5: Verificar:** lint, typecheck, `npm test` (a suíte inteira, porque `TicketList` é usada na visão geral), build, e2e completo.
- [ ] **Step 6: Commit:** `feat(ui): card da fila colorido pela urgência`.

### Task 3: Menu lateral, navegação inferior e visão geral

**Modelo sugerido:** Sonnet 5.5, esforço médio.

**Files:**
- Modify: `src/components/navigation.tsx`, `src/components/shell.tsx`, `src/app/(private)/page.tsx`, `src/app/redesign.css`

- [ ] **Step 1: Menu lateral** em verde escuro (`--green-dark`) com texto claro; item ativo como pílula branca com ícone e texto em verde escuro (mantém `aria-current="page"`); ícones 20 px, texto 14 px; marca e contador de estoque (`nav-badge`) com contraste no fundo escuro. "Atendimento rápido" como pílula branca com texto verde escuro.
- [ ] **Step 2: Navegação inferior no celular** (`MobileNavigation`): item ativo com cor e peso, ícone 22 px, alvos de pelo menos 48 px; "+ Rápido" maior que os demais, sem trocar de posição.
- [ ] **Step 3: Visão geral:** os `stat-card` ganham como acento (ícone e número, sem pintar o cartão) a cor do status ou da urgência que contam; texto de apoio de pelo menos 12 px. Mapear cada cartão a um tom em um objeto no `page.tsx`; nenhum dado novo.
- [ ] **Step 4: Verificar:** lint, typecheck, build, e2e completo (axe de visão geral e de administração, `noOverflow` no celular).
- [ ] **Step 5: Commit:** `feat(ui): menu lateral escuro, navegação inferior e visão geral`.

### Task 4: Botões de ação principal grandes

**Modelo sugerido:** Haiku 4.5, esforço baixo (troca de classe, sem lógica).

**Files:**
- Modify: `src/app/(private)/chamados/[id]/page.tsx`, `src/components/ticket-form.tsx`, `src/app/redesign.css`

- [ ] **Step 1:** aplicar `button-large` a: Assumir chamado, Retomar atendimento, o resumo "Resolver chamado" e o botão "Confirmar resolução", "Resolveu", "Enviar comentário" e o envio do formulário de abertura. Aplicar o estilo de perigo a "Continua com problema" (resumo) sem mudar o texto.
- [ ] **Step 2:** conferir que o componente `Submit` aceita a classe extra sem perder o estado de envio; ajustar só o CSS se preciso.
- [ ] **Step 3: Verificar:** lint, typecheck, build, e2e completo (os nomes acessíveis dos botões não mudam).
- [ ] **Step 4: Commit:** `feat(ui): botões de ação principal maiores`.

### Task 5: Fechamento da fase 1 (capturas e parada)

**Modelo sugerido:** Sonnet 5.5, esforço médio.

**Files:**
- Modify: `tests/e2e/redesign.spec.ts`

- [ ] **Step 1:** estender o e2e para gerar capturas em `test-results/screenshots/` com nomes `fase1-<tela>-<mobile|desktop>.png` (390 px e 1440 px) de: fila do técnico com os três chamados da Task 2, visão geral do técnico, visão geral do funcionário e detalhe de um chamado aberto. Em cada uma, axe e `noOverflow`.
- [ ] **Step 2: Validação completa:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`; tudo verde.
- [ ] **Step 3:** registrar no relatório os caminhos das capturas. **Parar aqui**: o dono do pedido vê as capturas e aprova a fase 1 antes de a fase 2 começar.
- [ ] **Step 4: Commit:** `test(ui): capturas e checagens da fase 1`.

## Fase 2: tela do chamado em abas

### Task 6: Modelo das abas

**Modelo sugerido:** Haiku 4.5, esforço baixo.

**Files:**
- Create: `src/lib/ticket-tabs.ts`, `tests/ticket-tabs.test.ts`

**Interfaces:**
- Produces: `type TicketTab = 'atendimento' | 'historico' | 'detalhes'`; `parseTicketTab(value: string | string[] | undefined, role: Role): TicketTab` (padrão `atendimento`; texto desconhecido, vazio, com maiúsculas, lista ou `detalhes` para FUNCIONARIO resolvem para `atendimento`); `ticketTabs(role: Role): TicketTab[]` (FUNCIONARIO sem `detalhes`); `tabHref(ticketId: string, tab: TicketTab): string` (`/chamados/<id>?aba=<tab>`, sem outros parâmetros); `ticketTabLabels: Record<TicketTab, string>` (`atendimento` → "Atendimento", `historico` → "Histórico", `detalhes` → "Detalhes").

- [ ] **Step 1: Escrever o teste que falha:** padrão; cada aba válida; `'Historico'`, `''`, `'xyz'`, `['historico','detalhes']` e `undefined` caem em `atendimento`; `detalhes` para FUNCIONARIO cai em `atendimento`; `ticketTabs('FUNCIONARIO')` não contém `detalhes`; `ticketTabs('TI')` contém as três; `tabHref('abc','historico') === '/chamados/abc?aba=historico'`; `ticketTabLabels` tem exatamente os três rótulos acima.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** as funções puras.
- [ ] **Step 4: Verificar:** `npm test tests/ticket-tabs.test.ts`, lint, typecheck.
- [ ] **Step 5: Commit:** `feat(ui): modelo das abas do chamado`.

### Task 7: Quebrar a tela do chamado em componentes (sem mudar o visual)

**Modelo sugerido:** Sonnet 5.5, esforço alto (refatoração de tela com permissões).

**Files:**
- Create: `src/components/ticket-detail/` com um componente por bloco: `confirmation-banner.tsx`, `description-panel.tsx`, `primary-actions.tsx`, `comments-panel.tsx`, `history-panel.tsx`, `context-panel.tsx`, `data-forms-panel.tsx` (localização, veículo, classificação), `team-panel.tsx` (responsável e apoio), e `hidden.tsx` (o `Hidden` hoje local da página)
- Modify: `src/app/(private)/chamados/[id]/page.tsx`

- [ ] **Step 1:** mover cada bloco do JSX atual para o componente correspondente, passando por props só os dados já carregados na página (nenhuma consulta nova, nenhuma permissão recalculada no componente; `tech`, `editable`, `manage`, `canClaim`, `willConfirm` etc. continuam calculados na página). Os componentes são Server Components, exceto os que já usam `ActionForm`/`Submit`.
- [ ] **Step 2:** a página fica só com carregamento de dados, cálculo de permissões e composição, na mesma ordem e com o mesmo markup (classes e `id`s idênticos).
- [ ] **Step 3: Verificar que nada mudou:** lint, typecheck, `npm test`, build, e2e completo, sem alterar nenhum teste.
- [ ] **Step 4: Commit:** `refactor(ui): quebra a tela do chamado em componentes`.

### Task 8: Abas, cabeçalho e conteúdo por aba

**Modelo sugerido:** Sonnet 5.5, esforço alto.

**Files:**
- Create: `src/components/ticket-detail/tabs-nav.tsx`, `src/components/ticket-detail/header.tsx`, `tests/e2e/chamado-abas.spec.ts`
- Modify: `src/app/(private)/chamados/[id]/page.tsx`, `src/app/redesign.css`, `tests/e2e/workflow.spec.ts`, `tests/e2e/live-push.spec.ts`, `tests/e2e/confirmacao.spec.ts`, `tests/e2e/veiculo-chamado.spec.ts`, `tests/e2e/stock.spec.ts`, `tests/e2e/vehicles.spec.ts`

**Interfaces:**
- Consumes: `parseTicketTab`, `ticketTabs`, `tabHref` (Task 6); componentes da Task 7; `urgencyOf`, `Status` (Task 1).
- Produces: `TabsNav({ ticketId, active, tabs, counts })` (links com `aria-current="page"` na ativa e a contagem de comentários e eventos); `TicketHeader(...)` com número, selos de status e urgência e a descrição como título.

- [ ] **Step 1: Escrever o e2e que falha** (`chamado-abas.spec.ts`): sem `aba`, o técnico vê Atendimento (descrição e comentários) e não vê o histórico; `?aba=historico` mostra `.timeline`; `?aba=xyz` e `?aba=historico&aba=detalhes` caem em Atendimento; técnico vê a aba Detalhes com localização, classificação e materiais; FUNCIONARIO dono do chamado não vê a aba Detalhes e, com `?aba=detalhes`, vê Atendimento e o HTML não contém "Classificação técnica"; paginação de comentários na aba Atendimento mantém `aba=atendimento`, a de eventos na aba Histórico mantém `aba=historico`; a faixa de confirmação do solicitante aparece acima das abas em qualquer aba; o FUNCIONARIO vê o responsável e a filial na aba Atendimento; axe e `noOverflow` em cada aba.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** o cabeçalho (substitui "Detalhes do atendimento" como `h1` pelo título com a descrição; mantém o link "Voltar aos chamados", o aviso `?criado=1` e o `LiveUpdates`), `TabsNav` e a composição por aba conforme a tabela da spec: Atendimento = descrição/impacto/avisos, ações de fluxo (ainda como estão), comentários; Histórico = linha do tempo; Detalhes = contexto, formulários de dados (recolhidos por padrão, mostrando o valor atual) e `TicketMaterials`. O painel de equipe de atendimento (com os formulários de apoio) e os formulários de transferir e de mudar de equipe ficam em Atendimento, como estão, até a Task 9. **FUNCIONARIO não tem Detalhes, mas hoje já vê o contexto e o responsável: para não perder informação, vê um bloco somente leitura com contexto e responsável no fim da aba Atendimento** (e o cabeçalho mostra "Com <responsável>" ou "Aguardando um técnico" para todos). A página só renderiza o conteúdo da aba ativa; o carregamento de categorias, veículos e candidatos a apoio só acontece quando a aba que os usa está ativa.
- [ ] **Step 4: CSS e ícones das abas:** no desktop, abas comuns (reaproveitar `.tabs`, alvo de 48 px, aba ativa com cor e peso). Abaixo de 700 px, `TabsNav` vira uma barra FIXA no rodapé (`position: fixed; bottom: 0`, largura total, fundo branco com borda superior, três botões iguais com ícone `lucide-react` de 22 px e nome de pelo menos 12 px, altura >= 56 px, alvo >= 48 px, aba ativa com cor e peso e `aria-current="page"`, `padding-bottom: env(safe-area-inset-bottom)`), dentro de `nav aria-label="Seções do chamado"`, e o conteúdo ganha `padding-bottom` para o último bloco não ficar coberto. Os rótulos vêm de `ticketTabLabels`. Cabeçalho no padrão da spec.
- [ ] **Step 5: Atualizar os e2e existentes** só onde a estrutura exige: navegar para `?aba=historico` antes de olhar `.timeline`, para `?aba=detalhes` antes de "Salvar classificação", "Salvar veículo", "Corrigir localização" e do bloco "Materiais usados". Não trocar nomes de botão nem asserções de texto.
- [ ] **Step 6: Verificar:** lint, typecheck, `npm test`, build, e2e completo.
- [ ] **Step 7: Commit:** `feat(ui): tela do chamado em abas`.

### Task 9: Barra da ação do momento e "Mais ações"

**Modelo sugerido:** Sonnet 5.5, esforço alto.

**Files:**
- Create: `src/components/ticket-detail/action-bar.tsx`, `src/components/ticket-detail/more-actions.tsx`
- Modify: `src/app/(private)/chamados/[id]/page.tsx`, `src/components/ticket-detail/primary-actions.tsx`, `src/app/redesign.css`, `tests/e2e/chamado-abas.spec.ts`, `tests/e2e/workflow.spec.ts`, `tests/e2e/live-push.spec.ts`, `tests/e2e/veiculo-chamado.spec.ts`

**Interfaces:**
- Produces: `ActionBar({ ... })` decide a ação do momento por estado e papel, com as mesmas condições de hoje: NOVO e `canClaim`: Assumir chamado (envio de um clique); `editable` e AGUARDANDO: Retomar atendimento (envio de um clique); `editable` e EM_ATENDIMENTO: link "Resolver chamado" para a âncora `#resolver`; caso contrário nada. `MoreActions({ ... })` agrupa, recolhido, transferir responsável, mudar de equipe e apoio (lista com "Remover" e "Adicionar apoio").

- [ ] **Step 1: Escrever os e2e que falham:** a barra mostra o botão certo por estado (NOVO, EM_ATENDIMENTO, AGUARDANDO) e para o papel (técnico da equipe, técnico de outra equipe sem a ação, ADMIN); sem ação não há barra; o formulário de resolução existe uma única vez (`#resolution` com contagem 1); clicar em "Resolver chamado" leva ao formulário; um envio de resolução sem relatório mostra o erro dentro do formulário, na mesma página e na mesma aba; "Transferir responsável", "Mudar de equipe" e o apoio só estão dentro de "Mais ações"; "Colocar em aguardando" continua visível como botão secundário.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** `ActionBar` no cabeçalho e o formulário de resolução como bloco aberto e em destaque na aba Atendimento (com `id="resolver"`), uma só vez; `MoreActions` com os formulários existentes; o painel de equipe passa a ser somente leitura (responsável e apoio atuais) em Detalhes, e os formulários de apoio, transferência e mudança de equipe vão para `MoreActions` em Atendimento.
- [ ] **Step 4: CSS:** barra de ação fixa só abaixo de 700 px, empilhada logo acima da barra de abas fixa do rodapé (Task 8), com `padding-bottom` extra no conteúdo para as duas não cobrirem o último bloco nem os campos focados, inline abaixo do cabeçalho no desktop; coluna estreita do desktop com o resumo (responsável, apoio, filial, solicitante, equipe).
- [ ] **Step 5: Atualizar os e2e existentes** que clicam em "Adicionar apoio", "Transferir responsável" e "Mudar de equipe" para abrir antes "Mais ações".
- [ ] **Step 6: Verificar:** lint, typecheck, `npm test`, build, e2e completo.
- [ ] **Step 7: Commit:** `feat(ui): barra da ação do momento e mais ações`.

### Task 10: Fechamento da fase 2

**Modelo sugerido:** Sonnet 5.5, esforço médio.

**Files:**
- Modify: `tests/e2e/chamado-abas.spec.ts`, `README.md`

- [ ] **Step 1:** capturas `fase2-<aba>-<papel>-<mobile|desktop>.png` (390 px e 1440 px) do chamado: técnico em cada aba, solicitante com confirmação pendente e chamado resolvido.
- [ ] **Step 2: README:** uma linha na seção do fluxo descrevendo as abas, a barra da ação do momento e o "Mais ações". Nada em `AGENTS.md`, que não descreve telas.
- [ ] **Step 3: Validação completa:** lint, typecheck, `npm test`, build, e2e; tudo verde.
- [ ] **Step 4:** registrar no relatório os caminhos das capturas e parar.
- [ ] **Step 5: Commit:** `docs(ui): abas do chamado e capturas da fase 2`.
