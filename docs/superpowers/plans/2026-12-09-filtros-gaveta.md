# Filtros em gaveta com aplicação automática — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Execução combinada com o dono: o Codex escreve o código via Orca, o Claude só revisa, **uma tarefa por vez com OK do dono**.

**Goal:** Trocar os painéis de filtros sempre abertos da fila (`/chamados`) e da gestão (seis páginas) por um botão "Filtros" que abre uma gaveta, com aplicação automática ao escolher (sem botão "Filtrar"/"Aplicar").

**Architecture:** Componentes cliente compartilhados em `src/components/filters/` (gaveta com `<dialog>` nativo, formulário que aplica por `router.replace` dentro de `startTransition`, etiquetas de filtros ativos) mais uma função pura em `src/lib/filter-query.ts` que monta a query. A URL continua a fonte da verdade; páginas servidor, consultas, permissões, CSV/PDF e paginação não mudam.

**Tech Stack:** Next.js 16 App Router (React 19, Server Components + componentes cliente), TypeScript strict, `node:test` (`npm test`), Playwright + axe (`npm run test:e2e`), `lucide-react`, CSS em `src/app/redesign.css`.

**Spec:** `docs/superpowers/specs/2026-12-09-filtros-gaveta-design.md` (commit 714a5b4). Ler também `AGENTS.md` (esta versão do Next tem mudanças incompatíveis: consultar `node_modules/next/dist/docs/` antes de usar `useRouter`, `usePathname`, `useSearchParams` ou `router.replace`).

## Global Constraints

- PT-BR; funcionário/TI mobile-first; sem fontes externas; textos ≥ 12 px; alvos de toque ≥ 48 px; contraste AA (axe wcag2a, wcag2aa, wcag21aa) com a gaveta aberta e fechada.
- Cores só pelos tokens já definidos em `src/app/redesign.css`; CSS novo só em seção nova desse arquivo ("Filtros em gaveta"); `globals.css` só recebe remoções de regras provadamente sem uso (e `globals.css` falha `prettier --check` desde antes: não reformatar).
- Parâmetros de URL **inalterados**: fila `filtro`, `q`, `companyId`, `unitId`, `categoryId`, `departmentId`, `impact`, `complexity`, `teamId` (só ADMIN), `pagina`; gestão `company`, `unit`, `periodo`, `inicio`, `fim`, `team`, `department`, `technician`, `category`, `complexity`, `status`, `carteira`.
- Nenhuma mudança de regra de filtro, consulta SQL/Prisma, permissão, escopo por organização/equipe, CSV ou PDF; `resetInvalidFilters` e `InvalidFilterNotice` continuam como rede de segurança. Funcionário não ganha filtros.
- A gaveta **não** fecha a cada escolha; **uma** navegação por vez (a mais recente vence); busca com espera de **500 ms** após a última tecla (Enter aplica na hora); mudar filtro volta à página 1 (`pagina` removido); período "Personalizado" só aplica com `inicio` e `fim` preenchidos e `inicio <= fim`.
- O botão do rodapé "Mostrar N chamados" **só fecha** a gaveta (não aplica nada). Sem JavaScript: botão "Aplicar" visível apenas em `<noscript>`.
- Testes só em bancos descartáveis `central_test_*` (`npm test`, `npm run test:e2e`; o e2e usa o **último** `npm run build`, rodar o build antes). Sem migrations. Sem push/merge/PR. Sem segredos.
- Um commit por tarefa, mensagem indicada; commits do Claude/subagentes terminam com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

Entradas/condições que o spec implica e que mais provavelmente quebram, mais provável primeiro; cada uma tem seu teste na tarefa dona:
1. **Duas mudanças seguidas e rápidas** (ex.: Período e Setor em sequência): a segunda navegação substitui a primeira e a URL final contém as duas escolhas; nenhum filtro se perde. → Task 2 (fila) e Task 3 (gestão).
2. **Período personalizado incompleto ou invertido** (só uma data, ou `inicio > fim`): não navega, mostra mensagem inline; uma URL antiga inválida continua indo para `?aviso=filtro-invalido`. → Task 1 (unitário) e Task 3 (e2e).
3. **Estar na página 2 e mudar um filtro**: volta à página 1 (sem página vazia). → Task 1 (unitário) e Task 2 (e2e).
4. **Atualização ao vivo (`LiveUpdates`/`router.refresh`) com a gaveta aberta ou texto digitado na busca**: a gaveta não fecha e o texto não se perde. → Task 2 (e2e: aguardar um refresh/forçar `router.refresh`).
5. **Botão voltar do navegador depois de aplicar**: os campos e as etiquetas refletem a URL anterior (campos não controlados não se atualizam sozinhos). → Task 2 (e2e com `page.goBack()`).

## File Structure

- Create `src/lib/filter-query.ts` — funções puras `buildFilterQuery`, `countActiveFilters`, `isValidDateRange` (sem imports de React/Next).
- Create `tests/filter-query.test.ts` — testes unitários.
- Create `src/components/filters/auto-apply-form.tsx` (cliente) — formulário GET que aplica por `router.replace`.
- Create `src/components/filters/filter-drawer.tsx` (cliente) — botão "Filtros (n)" + `<dialog>` com cabeçalho, corpo (children) e rodapé.
- Create `src/components/filters/active-filter-chips.tsx` — lista de etiquetas removíveis (apresentacional).
- Modify `src/app/redesign.css` — seção "Filtros em gaveta".
- Modify `src/app/(private)/chamados/page.tsx` — barra + gaveta na fila (Task 2).
- Modify `src/components/management/filters.tsx` (+ as páginas `gestor/*` só se a assinatura precisar mudar) — Task 3.
- Modify `tests/e2e/workflow.spec.ts` (linhas ~195, ~401, ~450) e criar `tests/e2e/filtros.spec.ts` — e2e novos.
- Modify `README.md` — frase curta em "Uso e permissões" (Task 3).

---

### Task 1: Função pura de query dos filtros

**Modelo sugerido (implementador):** Codex padrão; revisão Sonnet 5.5, esforço médio.

**Files:**
- Create: `src/lib/filter-query.ts`, `tests/filter-query.test.ts`

**Interfaces:**
- Produces:
  - `buildFilterQuery(entries: Iterable<[string, string]>, options?: { drop?: string[] }): string` — junta as entradas em `URLSearchParams`, **omite valores vazios** (após `trim`), omite as chaves em `drop` (padrão `['pagina']`), mantém todas as outras, ordena as chaves alfabeticamente e devolve a string sem `?`. Chaves repetidas: vale a última.
  - `countActiveFilters(values: Record<string, string | undefined>, ignore: string[]): number` — conta chaves com valor não vazio fora de `ignore`.
  - `isValidDateRange(from: string, to: string): boolean` — `true` só se ambos casam `^\d{4}-\d{2}-\d{2}$`, são datas reais e `from <= to`.

- [ ] **Step 1: Escrever `tests/filter-query.test.ts` (falha primeiro)** com casos: vazios omitidos (`''` e `'  '`); `pagina` descartada por padrão; `drop` customizado; `filtro`/`carteira`/`q` mantidos; ordem alfabética estável; chave repetida vale a última; entrada sem filtros → `''`; `Filial→Unidade`: entradas `[['companyId','c1'],['unitId','']]` → `companyId=c1`; `countActiveFilters({companyId:'c1',q:'x',unitId:''}, ['q'])` → `1`; `isValidDateRange` com `('2026-12-01','2026-12-09')` true, igual true, invertida false, vazia false, `'2026-02-30'` false, formato `01/12/2026` false.
- [ ] **Step 2: Rodar** `npm test tests/filter-query.test.ts` → falha por módulo ausente.
- [ ] **Step 3: Implementar** o módulo (puro, sem dependências).
- [ ] **Step 4: Rodar** o teste (passa) e depois `npm run lint`, `npm run typecheck`, `npx prettier --check` nos dois arquivos.
- [ ] **Step 5: Commit** `feat(ui): função de query dos filtros`.

---

### Task 2: Componentes da gaveta e filtros da fila

**Modelo sugerido:** Codex alto; revisão Sonnet 5.5 alto (UI + foco/acessibilidade; sem permissão nova).

**Files:**
- Create: `src/components/filters/auto-apply-form.tsx`, `src/components/filters/filter-drawer.tsx`, `src/components/filters/active-filter-chips.tsx`, `tests/e2e/filtros.spec.ts`
- Modify: `src/app/(private)/chamados/page.tsx`, `src/app/redesign.css`, `tests/e2e/workflow.spec.ts` (~195 e qualquer outro teste que use "Mais filtros", "Filtrar fila" ou "Limpar filtros" da fila), `src/app/globals.css` (somente remover regras de `.queue-more-filters`/`.queue-filters` que ficarem sem uso, provando com grep; `.management-filters` fica para a Task 3)

**Interfaces:**
- Consumes: `buildFilterQuery`, `countActiveFilters` (Task 1); `queryString`, `param` de `src/lib/period.ts`; `LocationFilter`.
- Produces (cliente):
  - `AutoApplyForm({ path: string; debounceMs?: number /* 500 */; validate?: (data: FormData) => string | null; children: ReactNode; className?: string })` — `<form method="get" action={path}>`; ouve `change` (selects, datas) e `input` do campo de busca (`type="search"`, com espera); ao disparar, monta a query com `buildFilterQuery(new FormData(form))`, e só navega (`router.replace(`${path}${query ? `?${query}` : ''}`, { scroll: false })` em `startTransition`) se a query mudou em relação à URL atual; se `validate` devolve mensagem, não navega e mostra a mensagem num `role="alert"` do formulário; Enter no campo de busca aplica na hora; expõe estado pendente (`aria-busy` no formulário e um atributo/classe que o CSS usa para esmaecer a lista — o mecanismo é escolha do implementador, sem estado global frágil); contém `<noscript><button className="button secondary">Aplicar</button></noscript>`; **sincroniza os campos com a URL quando ela muda por outro meio** (voltar/avançar, etiqueta, "Limpar") sem apagar o que a pessoa está digitando durante uma aplicação própria.
  - `FilterDrawer({ activeCount: number; resultCount: number; resultLabel: { one: string; many: string }; clearHref: string; footerNote?: ReactNode; children: ReactNode })` — botão `type="button"` "Filtros" com selo da contagem (texto visível `Filtros (n)` quando n>0, `aria-expanded`, `aria-haspopup="dialog"`); `<dialog>` aberto com `showModal()` (Esc, foco preso, clique no fundo fecha, foco volta ao botão, rolagem do fundo travada, `aria-labelledby` no título "Filtros"); cabeçalho com título e botão fechar (`aria-label="Fechar filtros"`); corpo com `children`; rodapé fixo: link "Limpar filtros" (`clearHref`), `footerNote`, botão `type="button"` "Mostrar N chamados"/"Mostrar 1 chamado" que só fecha; região `aria-live="polite"` anunciando a contagem. O estado aberto sobrevive a `router.refresh()` e a re-renders do servidor (não depende de `key` que mude).
  - `ActiveFilterChips({ chips: { id: string; label: string; href: string }[] })` — `<ul aria-label="Filtros ativos">` de links `Categoria: Rede ✕` com nome acessível "Remover filtro Categoria: Rede", alvo ≥ 48 px; vazio → `null`.
- Layout: PC (≥ 700 px) gaveta lateral direita ~400 px, altura total; celular (< 700 px) folha de baixo até ~85vh com rolagem interna, `padding-bottom: env(safe-area-inset-bottom)`; respeita `prefers-reduced-motion`.

- [ ] **Step 1: Escrever `tests/e2e/filtros.spec.ts` (fixtures próprias, empresa com CNPJ único, usuários e chamados de categorias/impactos distintos, padrão de `redesign.spec.ts`)** cobrindo, como técnico e ADMIN, em 1440 px e 390 px: botão "Filtros" abre a gaveta com `role=dialog`; escolher Categoria muda a URL **sem clicar em botão**, a lista atualiza, a gaveta continua aberta, aparece a etiqueta; remover a etiqueta pela própria etiqueta; busca com 500 ms (digitar e esperar a URL; Enter aplica antes); **Review Focus 1** (dois `selectOption` seguidos: URL final tem os dois); **Review Focus 3** (fixtures com mais de uma página: ir à `pagina=2`, mudar filtro → sem `pagina`); **Review Focus 4** (com a gaveta aberta e texto digitado, forçar um refresh ao vivo e checar que continua aberta e o texto fica); **Review Focus 5** (aplicar, `page.goBack()`, campos/etiquetas/botão voltam ao estado anterior); Esc fecha e devolve o foco ao botão; "Limpar filtros" zera; ADMIN vê o campo Equipe e TI não; a 390 px a gaveta cabe no viewport, sem overflow horizontal, rodapé visível; axe com a gaveta fechada e aberta; funcionário não vê "Filtros"; sem aplicar ao fechar nada além do já aplicado.
- [ ] **Step 2: Rodar** `npm run build` e `npm run test:e2e -- tests/e2e/filtros.spec.ts` → falha pelo motivo certo (botão "Filtros" não existe).
- [ ] **Step 3: Implementar** os três componentes (estrutura acima) e a seção "Filtros em gaveta" em `redesign.css`.
- [ ] **Step 4: Trocar na fila** o `<form className="panel queue-filters">` e o `<details>` "Mais filtros": barra com `AutoApplyForm` contendo `<input type="hidden" name="filtro">`, a busca (mesmo `id="q"`, `name="q"`, rótulo "Buscar chamado", `maxLength={200}`) e o `FilterDrawer` com os mesmos campos na mesma ordem e com os mesmos ids/names/opções de hoje (Equipe só se `user.role === 'ADMIN'`; Filial/Unidade via `LocationFilter`; Categoria; Setor; Impacto; Complexidade); as 4 abas rápidas continuam links como hoje; abaixo, `ActiveFilterChips` com rótulos legíveis (Equipe, Filial, Unidade, Categoria, Setor, Impacto, Complexidade; valores `none` → "Sem categoria"/"Não classificada"/`labels.noCompany`) e `href` feito com `queryString(params, { chave: '', pagina: '' })`; `activeCount` via `countActiveFilters(fields, ['q'])`; `resultCount={total}`; `clearHref` preserva `filtro` e `q`? **Não**: "Limpar filtros" remove só os filtros da gaveta e mantém `filtro` e `q`. Nenhuma consulta nova; `resetInvalidFilters` intacto.
- [ ] **Step 5: Atualizar os e2e existentes** só onde a estrutura exige (`workflow.spec.ts:~195`: afirmar o botão "Filtros" no lugar de "Mais filtros"; qualquer outro que clique "Filtrar fila"): trocar para o novo fluxo sem enfraquecer asserções; listar cada edição e o motivo no relatório.
- [ ] **Step 6: Verificar:** `npm run lint`, `npm run typecheck`, `npm test` (esperado: 357+ da base + os da Task 1), `npm run build`, `npm run test:e2e` completo (todos verdes, zero skip), capturas 390/1440 da fila com gaveta fechada e aberta em `test-results/screenshots/filtros-fila-*.png` (não commitar), `npx prettier --check` nos arquivos alterados (exceto `globals.css`).
- [ ] **Step 7: Commit** `feat(ui): filtros da fila em gaveta com aplicação automática`.

---

### Task 3: Filtros da gestão em gaveta, documentação e capturas

**Modelo sugerido:** Codex alto; revisão Sonnet 5.5 alto (seis páginas e período personalizado; sem permissão nova).

**Files:**
- Modify: `src/components/management/filters.tsx` e, só se a assinatura exigir, as páginas `src/app/(private)/gestor/{page,chamados,equipe,filiais}/page.tsx`, `gestor/equipe/[id]/page.tsx`, `gestor/filiais/[id]/page.tsx`; `src/app/redesign.css`; `src/app/globals.css` (remover `.management-filters`/`.filter-actions`/`.queue-filters` sem uso, com grep); `tests/e2e/workflow.spec.ts` (~401 e ~450); `tests/e2e/filtros.spec.ts`; `README.md`

**Interfaces:**
- Consumes: `AutoApplyForm`, `FilterDrawer`, `ActiveFilterChips`, `buildFilterQuery`, `countActiveFilters`, `isValidDateRange`.
- Produces: `ManagementFilters` mantém as props atuais (`options`, `values`, `lockedTechnician?`, `lockedCompany?`) e ganha `path: string` **somente se** não houver outro modo seguro de saber a rota; ganha `showChips?: boolean` (padrão `true`; `/gestor` passa `false` porque já mostra o resumo "Filtros ativos", que os testes existentes verificam e continua intacto).

- [ ] **Step 1: Estender `tests/e2e/filtros.spec.ts` (falha primeiro)**: para um usuário GESTOR (e ADMIN) em `/gestor`: o painel de 9 campos não aparece; o botão "Filtros" abre a gaveta; escolher Setor/Técnico aplica sem botão; **Review Focus 1** (Período e Setor seguidos); **Review Focus 2** (Personalizado: nenhuma navegação ao escolher; com só `inicio` ou com `inicio > fim` não navega e mostra a mensagem; com datas válidas aplica; uma URL à mão com `inicio > fim` vai para `?aviso=filtro-invalido` como hoje); período padrão não conta no selo; técnico bloqueado (`lockedTechnician`) continua fixo e sem seletor; `lockedCompany` idem; os links de exportação "Exportar período CSV"/PDF levam os filtros aplicados; cada uma das seis páginas abre a gaveta; axe e `noOverflow` a 390 e 1440 px com a gaveta aberta; nota "Período para movimentos; backlog é a posição atual." visível dentro da gaveta.
- [ ] **Step 2: Rodar** (após `npm run build`) e ver falhar pelo motivo certo.
- [ ] **Step 3: Implementar** a troca em `ManagementFilters` reaproveitando os três componentes (campos, ids, names e rótulos iguais aos de hoje; `period`/`inicio`/`fim` com `validate` que usa `isValidDateRange`; `carteira` oculto preservado), etiquetas removíveis com rótulos legíveis a partir de `options` (Equipe, Setor, Técnico, Categoria, Complexidade, Status, Filial/Unidade, Período), e remover do CSS as regras que ficarem sem uso.
- [ ] **Step 4: Atualizar `workflow.spec.ts:~401` e `:~450`** (abrir a gaveta, escolher os campos, esperar a URL, sem clicar "Aplicar filtros") sem enfraquecer asserções; listar cada edição e o motivo.
- [ ] **Step 5: README**: uma frase em "Uso e permissões" explicando a gaveta de filtros e a aplicação automática (fila e gestão), em PT-BR, sem inventar comportamento.
- [ ] **Step 6: Verificar:** lint, typecheck, `npm test`, `npm run build`, `npm run test:e2e` completo (zero skip), capturas `filtros-gestao-*.png` 390/1440 (gaveta fechada/aberta, período personalizado), prettier nos alterados (exceto `globals.css`, `README.md` já falha na base: reportar sem reformatar).
- [ ] **Step 7: Commit** `feat(ui): filtros da gestão em gaveta com aplicação automática`.
