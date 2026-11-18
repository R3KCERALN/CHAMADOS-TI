# Equipes Frota e Obras + veículos — plano de implementação

> **Para agentes:** sub-skill obrigatória: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para implementar este plano tarefa por tarefa. Os passos usam caixas de seleção (`- [ ]`) para acompanhamento.

**Objetivo:**
- Ter quatro equipes fixas: TI, Elétrica, Frota e Obras.
- Ter um cadastro de veículos feito pelo ADMIN.
- Exigir um veículo em todo chamado da Frota, com correção registrada no histórico.
- Dar a ADMIN e GESTOR o histórico de chamados de cada veículo.

**Arquitetura:**
- Duas migrations SQL incrementais. A primeira cria as equipes novas e a segunda cria `Vehicle`, `Ticket.vehicleId`, o evento `VEICULO_ALTERADO` e a fronteira de organização.
- As regras ficam em `src/lib/vehicle-service.ts` e em `src/lib/services.ts`, este com as mudanças de abertura, correção, resolução e troca de equipe.
- As telas seguem os padrões de `/admin/filiais` e `/gestor/filiais`.

**Stack:** Next.js 16 (App Router, Server Actions), Prisma 7 com adapter-pg, PostgreSQL 17, zod, node:test via `npm test`.

**Especificação:** `docs/superpowers/specs/2026-11-18-equipes-frota-design.md`. Leia junto com este plano.

## Restrições globais

- **Projeto:** valem as regras de `AGENTS.md`, inclusive a nota "This is NOT the Next.js you know". Antes de mexer em rota ou Server Action, leia o guia correspondente em `node_modules/next/dist/docs/`.
- **Migrations:**
  - só SQL incremental;
  - nunca editar migrations já aplicadas;
  - preservar os CHECKs e triggers existentes;
  - ao recriar `enforce_organization_boundary`, copiar a versão atual inteira, que é a de `202611110001_stock`, e só acrescentar o que este plano pede.
- **Equipes:**
  - chaves e rótulos exatos: `TI` → "TI", `ELETRICA` → "Elétrica", `FROTA` → "Frota", `OBRAS` → "Obras", sempre nessa ordem;
  - id determinístico `'team_' || md5(<organizationId> || ':' || <key>)`.
- **Texto de ajuda na abertura:**
  - Frota: "Carro, moto, caminhão: revisão, pneu, freio, pane";
  - Obras: "Reforma, pintura, alvenaria, vazamento, telhado".
- **Código do veículo:**
  - normalizar removendo espaços, hífens e pontos e passando para maiúsculas;
  - depois de normalizado, precisa casar com `^[A-Z0-9]{2,10}$`;
  - único por organização;
  - imutável depois de criado.
- **Descrição do veículo:** de 2 a 40 caracteres, depois de `trim`.
- **Exibição do veículo:** sempre `"<CÓDIGO> · <descrição>"`.
- **Mensagens de erro, em PT-BR e exatas:**
  - "Selecione o veículo.";
  - "Veículo só se aplica à equipe Frota.";
  - "Selecione um veículo ativo.";
  - "Informe o veículo antes de resolver.";
  - "Chamado resolvido não pode mudar de veículo.";
  - "Já existe um veículo com este código.";
  - "Placa ou código não pode ser alterado.";
  - "Use de 2 a 10 letras ou números.";
  - "Veículo não encontrado.".
- **Escopo:** a organização vem sempre do ator. ID recebido do cliente é validado contra a organização do ator. GESTOR nunca recebe link nem dado do detalhe operacional do chamado.
- **Testes:**
  - só em banco `central_test_*` via `npm test`;
  - para um arquivo isolado: `node scripts/test-runner.mjs tests/<arquivo>.test.ts`, conferindo antes se o runner aceita esse argumento;
  - nunca rodar nada contra produção ou treino neste plano.
- **Ao final:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` e `npm run test:e2e` precisam terminar sem erro.
- **Commits:** mensagens em PT-BR no padrão `feat(frota): …`, terminando com a linha de coautoria que a sessão indicar. Sem push, merge ou PR.

## Focos da revisão

1. **Chamado que entra na Frota sem veículo.** É possível assumir e colocar em espera, mas resolver é recusado. Teste na Tarefa 4.
2. **Veículo desativado depois de ligado a um chamado aberto.** O chamado continua exibindo o veículo e pode ser resolvido. Os seletores, porém, não oferecem veículo inativo, e o servidor recusa escolhê-lo. Testes nas Tarefas 2 e 4.
3. **Código digitado com hífen ou minúsculas** ("abc-1d23") tem que colidir com "ABC1D23" já cadastrado. Teste na Tarefa 2.
4. **Formulário enviado com `vehicleId` de outra organização, ou para equipe que não é Frota,** é recusado pelo servidor, e o banco também recusa. Testes nas Tarefas 2 e 4.
5. **GESTOR em `/gestor/veiculos/[id]`** vê as linhas sem link para `/chamados/<id>`. TI e FUNCIONARIO recebem 404 nas duas rotas. Teste na Tarefa 6.

---

### Tarefa 1: equipes Frota e Obras

**Arquivos:**
- Criar: `prisma/migrations/202611180001_frota_obras_teams/migration.sql`
- Modificar: `src/lib/teams.ts`, `src/components/ticket-form.tsx` (`teamHelp`), `tests/fixtures.ts` (tipo de `teamId`), `tests/migration.test.ts`, `docs/organization-model.md` (trocar o texto das "duas equipes" pelas quatro), `README.md` (só se citar "TI e Elétrica" como lista fechada)

**Interfaces:**
- Produz: `TEAM_KEYS = ['TI', 'ELETRICA', 'FROTA', 'OBRAS'] as const`, `TeamKey`, `teamLabels` com os quatro rótulos e `teamId(organizationId, key: TeamKey)` nas fixtures.

- [ ] **Passo 1: estender o teste existente de migration.** Em `tests/migration.test.ts`, no bloco que hoje espera `teams.rowCount === 4` e `'2'` para `org-nova`, trocar as asserções:
  - `teams.rowCount` passa a ser `8`;
  - as chaves da primeira organização, em ordem alfabética, são `['ELETRICA','FROTA','OBRAS','TI']`, com nomes `['Elétrica','Frota','Obras','TI']`;
  - a contagem de `org-nova` passa a ser `'4'`;
  - um `INSERT` direto em `"Team"` com `key='OUTRA'` é rejeitado com uma mensagem que casa com `/check/i`.
- [ ] **Passo 2:** rodar o teste de migration e confirmar que FALHA (`rowCount` 4 em vez de 8).
- [ ] **Passo 3: escrever a migration.**
  - `ALTER TABLE "Team" DROP CONSTRAINT <nome atual do CHECK de key>`, consultando o nome em `pg_constraint`. Depois, `ADD CONSTRAINT "Team_key_check" CHECK ("key" IN ('TI','ELETRICA','FROTA','OBRAS'))`.
  - `CREATE OR REPLACE FUNCTION create_organization_teams()` com os quatro pares.
  - `INSERT … SELECT … FROM "Organization" CROSS JOIN (VALUES ('FROTA','Frota'),('OBRAS','Obras')) … ON CONFLICT ("organizationId","key") DO NOTHING`.
  - Tudo dentro de `BEGIN; … COMMIT;`, como nas migrations anteriores.
- [ ] **Passo 4:** atualizar `TEAM_KEYS`, `teamLabels` e `teamHelp` com os valores das Restrições globais. Ajustar o tipo em `tests/fixtures.ts`.
- [ ] **Passo 5:** rodar `npm test` e o typecheck. Tudo PASSA, inclusive os testes que já filtravam por equipe.
- [ ] **Passo 6: commit** `feat(frota): equipes Frota e Obras`.

### Tarefa 2: tabela de veículos e serviço de cadastro

**Arquivos:**
- Criar: `prisma/migrations/202611180002_vehicles/migration.sql`, `src/lib/vehicle-service.ts`, `tests/vehicles.test.ts`
- Modificar: `prisma/schema.prisma`

**Interfaces:**
- Consome: a chave `FROTA` da Tarefa 1.
- Produz:
  - o modelo Prisma `Vehicle { id, organizationId, code, description, companyId?, active, createdAt, tickets }`;
  - `Ticket.vehicleId String?` com a relação `vehicle`;
  - o valor `VEICULO_ALTERADO` no enum `EventType`;
  - `normalizeVehicleCode(raw: string): string`, que lança `AppError('Use de 2 a 10 letras ou números.')`;
  - `vehicleLabel(v: { code: string; description: string }): string`;
  - `saveVehicle(actorId: string, input: unknown): Promise<Vehicle>`, só para ADMIN, com input `{ id?, code?, description, companyId?: string | null, active?: boolean }`;
  - `vehicleOptions(actorId: string): Promise<{ id: string; code: string; description: string }[]>`, com os ativos da organização do ator ordenados por `code`, para FUNCIONARIO, TI e ADMIN;
  - `adminVehicles(actorId: string, input: SearchParams): Promise<{ rows; page; pages }>`, só para ADMIN, com busca `q` em código ou descrição, 50 por página e ordem por `code`.

- [ ] **Passo 1: escrever os testes que falham** em `tests/vehicles.test.ts`, usando as fixtures existentes:
  - `normalizeVehicleCode(' abc-1d.23 ') === 'ABC1D23'`;
  - `'emp-03'` vira `'EMP03'`;
  - `'A'`, `'ABCDEFGHIJK'` e `'ÇAB12'` lançam "Use de 2 a 10 letras ou números.";
  - ADMIN cria `{ code: 'abc-1234', description: 'Caminhão cara de sapo' }` e a leitura devolve `code === 'ABC1234'`;
  - criar `'ABC 1234'` na mesma organização rejeita com "Já existe um veículo com este código.";
  - o mesmo código em outra organização é aceito;
  - descrição com 1 caractere e com 41 caracteres é rejeitada, e com 40 é aceita;
  - atualizar com `code` diferente rejeita com "Placa ou código não pode ser alterado.";
  - um `UPDATE "Vehicle" SET code='XYZ99'` direto no banco também é rejeitado;
  - TI e FUNCIONARIO chamando `saveVehicle` são rejeitados;
  - `companyId` de outra organização é rejeitado pelo serviço, e também pelo banco num `INSERT` direto;
  - `vehicleOptions` não traz inativos nem veículos de outra organização;
  - `vehicleLabel({ code: 'ABC1D23', description: 'Strada branca' }) === 'ABC1D23 · Strada branca'`.
- [ ] **Passo 2:** rodar e confirmar que FALHA (módulo inexistente).
- [ ] **Passo 3: escrever a migration** `202611180002_vehicles`.
  - `CREATE TABLE "Vehicle"`:
    - id TEXT PK;
    - `"organizationId"` com FK RESTRICT;
    - `code` TEXT NOT NULL `CHECK (code ~ '^[A-Z0-9]{2,10}$')`;
    - `description` TEXT NOT NULL `CHECK (char_length(description) BETWEEN 2 AND 40)`;
    - `"companyId"` TEXT NULL, FK para `"Company"` RESTRICT;
    - `active` BOOLEAN DEFAULT true;
    - `"createdAt"`;
    - `UNIQUE ("organizationId", code)` e índice `("organizationId", active)`.
  - `ALTER TABLE "Ticket" ADD COLUMN "vehicleId" TEXT REFERENCES "Vehicle"(id) ON DELETE RESTRICT`, com índice `("vehicleId","createdAt")`.
  - `ALTER TYPE "EventType" ADD VALUE 'VEICULO_ALTERADO'`.
  - `CREATE OR REPLACE FUNCTION enforce_organization_boundary()`, copiada da versão atual com estes acréscimos:
    - `'Vehicle'` na lista de tabelas com `organizationId` imutável;
    - ramo `Vehicle`: `assert_org_reference(org,'Company',NEW."companyId")` e, em UPDATE, `NEW.code IS DISTINCT FROM OLD.code` → `RAISE 'Vehicle code is immutable'` com ERRCODE `23514`;
    - no ramo `Ticket`: `assert_org_reference(org,'Vehicle',NEW."vehicleId")` e, se `NEW."vehicleId" IS NOT NULL` e a chave da equipe de `NEW."teamId"` for diferente de `'FROTA'`, `RAISE 'Vehicle requires fleet team'` com ERRCODE `23514`.
  - `CREATE TRIGGER "Vehicle_organization_boundary" BEFORE INSERT OR UPDATE ON "Vehicle" …`.
  - Os grants para o papel da aplicação vêm de `ops/database.mjs grant`, que já concede todas as tabelas. Não colocar GRANT na migration.
- [ ] **Passo 4:** atualizar `schema.prisma` para casar exatamente com a migration e implementar `vehicle-service.ts`. O erro P2002 vira "Já existe um veículo com este código." com status 409, e veículo de outra organização vira "Veículo não encontrado." com status 404.
- [ ] **Passo 5:** rodar `npm test`. PASSA.
- [ ] **Passo 6: commit** `feat(frota): cadastro de veículos no banco e serviço`.

### Tarefa 3: tela `/admin/veiculos`

**Arquivos:**
- Criar: `src/app/(private)/admin/veiculos/page.tsx`
- Modificar: `src/app/actions.ts` (nova `vehicleAction(_: FormState, form: FormData): Promise<FormState>`, no padrão de `companyAction`), a navegação do admin em `src/app/(private)/admin/layout.tsx` (link "Veículos"), `tests/e2e/` (um cenário)

**Interfaces:**
- Consome: `saveVehicle`, `adminVehicles` e `vehicleLabel` da Tarefa 2.

- [ ] **Passo 1: escrever o cenário e2e que falha.**
  - ADMIN abre `/admin/veiculos`, cria "abc-1d23" com a descrição "Caminhão cara de sapo" e vê "ABC1D23 · Caminhão cara de sapo" na lista.
  - Edita a descrição e desativa o veículo.
  - O campo de código não aparece editável na edição.
  - TI acessando `/admin/veiculos` recebe 404.
- [ ] **Passo 2:** implementar a página no padrão de `admin/filiais/page.tsx`:
  - campos "Placa ou código" (só na criação, `maxLength` 12, porque hífens e espaços saem na normalização), "Descrição" (`maxLength` 40) e "Filial" (select opcional com as filiais ativas e "Sem filial");
  - caixa "Ativo";
  - busca `q` e paginação com o componente `Pagination`.
- [ ] **Passo 3:** rodar o e2e e o `npm test`. PASSA.
- [ ] **Passo 4: commit** `feat(frota): tela de cadastro de veículos`.

### Tarefa 4: regras do chamado com veículo

**Arquivos:**
- Modificar: `src/lib/validation.ts` (`ticketSchema.vehicleId: z.string().max(100).nullable().optional()`), `src/lib/services.ts` (`createTicket`, `changeStatus`, `moveTicketTeam`, `getTicket` incluindo `vehicle: { select: { id, code, description, active } }`, nova `setTicketVehicle`)
- Teste: `tests/vehicles.test.ts`

**Interfaces:**
- Consome: a Tarefa 2.
- Produz: `setTicketVehicle(actorId: string, ticketId: string, vehicleId: string): Promise<void>`.

- [ ] **Passo 1: escrever os testes que falham.**
  - **Abertura comum na Frota:**
    - FUNCIONARIO abre sem `vehicleId` e recebe "Selecione o veículo.";
    - com veículo inativo, recebe "Selecione um veículo ativo.";
    - com veículo de outra organização, recebe "Selecione um veículo ativo.";
    - com veículo válido, cria, e `ticket.vehicleId` fica gravado.
  - **Abertura em TI com `vehicleId`:** recebe "Veículo só se aplica à equipe Frota.".
  - **Atendimento rápido:** técnico da Frota sem veículo recebe "Selecione o veículo.", e com veículo cria.
  - **`setTicketVehicle`:**
    - técnico da Frota que vê o chamado troca o veículo;
    - gera um `TicketEvent` do tipo `VEICULO_ALTERADO` com `metadata.previousVehicleId` e `metadata.nextVehicleId`;
    - o mesmo id não gera evento;
    - FUNCIONARIO é rejeitado;
    - técnico de TI sem apoio no chamado recebe 404;
    - chamado RESOLVIDO recebe "Chamado resolvido não pode mudar de veículo.";
    - chamado de outra equipe recebe "Veículo só se aplica à equipe Frota.".
  - **Chamado que entra na Frota:** um chamado de TI movido para a Frota fica com `vehicleId` nulo e pode ser assumido e posto em AGUARDANDO. `changeStatus` para RESOLVIDO recebe "Informe o veículo antes de resolver." com status 409. Depois de `setTicketVehicle`, resolve.
  - **Chamado que sai da Frota:** fica com `vehicleId` nulo, e o evento `EQUIPE_ALTERADA` traz `metadata.previousVehicleId`.
  - **Veículo desativado com chamado aberto:** o chamado continua resolvível e `getTicket` ainda devolve o veículo.
- [ ] **Passo 2:** rodar e confirmar que FALHA.
- [ ] **Passo 3: implementar.**
  - **`createTicket`:** depois de resolver a equipe, se a chave for `FROTA`, exige um veículo ativo da organização; senão, recusa `vehicleId`. Grava `vehicleId` e põe `vehicleId` no metadata do `CRIADO`.
  - **`setTicketVehicle`:** usa a mesma verificação de ator e visibilidade de `classifyTicket` (`actor(tx, actorId, techRoles)`, `lockedTicket` e `visible`, sem `manages`) e registra o evento com `recordTicketEvent`.
  - **`changeStatus`:** antes de RESOLVIDO, se a equipe do chamado for `FROTA` e `vehicleId` estiver nulo, lança o erro.
  - **Outros caminhos de resolução:** procure com grep todo lugar que grava `status: 'RESOLVIDO'` e aplique a mesma guarda.
  - **`moveTicketTeam`:** acrescenta `vehicleId: null` ao update e `previousVehicleId: ticket.vehicleId` ao metadata.
- [ ] **Passo 4:** rodar `npm test`. PASSA, inclusive os testes antigos de abertura, rápido e troca de equipe.
- [ ] **Passo 5: commit** `feat(frota): chamado da Frota exige veículo`.

### Tarefa 5: veículo nas telas do chamado

**Arquivos:**
- Modificar: `src/components/ticket-form.tsx`, `src/app/(private)/chamados/novo/page.tsx`, `src/app/(private)/atendimento-rapido/page.tsx`, `src/app/(private)/chamados/[id]/page.tsx`, `src/app/actions.ts` (ler `vehicleId` nas actions de abertura e de atendimento rápido, e um novo intent `vehicle` na action do detalhe chamando `setTicketVehicle`), o texto do evento `VEICULO_ALTERADO` na linha do tempo (no mesmo lugar onde `CATEGORIA_ALTERADA` vira texto), `tests/e2e/`
- Teste: e2e

**Interfaces:**
- Consome: `vehicleOptions`, `vehicleLabel` e `setTicketVehicle`.

- [ ] **Passo 1: escrever o e2e que falha.**
  - FUNCIONARIO escolhe a equipe Frota. Aparece o campo "Veículo", obrigatório, com busca por código ou descrição. Ele escolhe "ABC1D23 · Caminhão cara de sapo", envia, e o detalhe mostra "Veículo: ABC1D23 · Caminhão cara de sapo".
  - Ao trocar para a equipe TI, o campo some e nenhum `vehicleId` é enviado.
  - Técnico da Frota corrige o veículo no detalhe, e a linha do tempo mostra "Veículo alterado de ABC1D23 para EMP03".
  - Chamado da Frota sem veículo mostra o aviso "Informe o veículo" para quem pode corrigir.
- [ ] **Passo 2: implementar.**
  - As opções vêm de `vehicleOptions` no servidor. Para algumas dezenas de veículos, basta um `<input list>` com `<datalist>` ou um select com filtro no cliente. A escolha fica com quem implementar, desde que mande o id.
  - O campo só é obrigatório e só é enviado quando a equipe selecionada é FROTA.
  - O formulário de abertura não ganha nenhum outro campo.
- [ ] **Passo 3:** rodar o e2e e o `npm test`. PASSA.
- [ ] **Passo 4: commit** `feat(frota): veículo na abertura e no detalhe do chamado`.

### Tarefa 6: histórico de veículos para ADMIN e GESTOR

**Arquivos:**
- Criar: `src/lib/vehicle-analytics.ts`, `src/app/(private)/gestor/veiculos/page.tsx`, `src/app/(private)/gestor/veiculos/[id]/page.tsx`
- Modificar: `src/app/(private)/gestor/page.tsx` (link "Veículos" junto ao de estoque), `docs/metrics.md` (nova seção "## Veículos")
- Teste: `tests/vehicle-analytics.test.ts`

**Interfaces:**
- Consome: `managementAccess` e `resolvePeriod` (`{ start, end }`).
- Produz:
  - `vehicleReport(actorId: string, input: SearchParams, now?: Date)`. Devolve `{ rows: { id, code, description, companyName: string | null, active, periodTickets: number, openTickets: number }[], page, pages }`. Filtros: `periodo`/`inicio`/`fim`, `company` (id ou `none` para "Sem filial", aplicado a `Vehicle.companyId`) e `situacao` (`ativos` como padrão, `inativos` ou `todos`). São 50 por página, com ordem `periodTickets DESC, code ASC`.
  - `vehicleHistory(actorId: string, vehicleId: string, input: SearchParams, now?: Date)`. Devolve `{ vehicle, rows: { ticketId, number, createdAt, categoryName: string | null, status, assigneeName: string | null, totalMinutes: number | null }[], page, pages }`. Filtra pelos chamados com `vehicleId` atual igual ao veículo e `createdAt` em `[start, end)`. A ordem é `createdAt DESC`. `totalMinutes` é `resolvedAt - createdAt`, ou null se não foi resolvido.

- [ ] **Passo 1: escrever os testes que falham.**
  - Dois veículos, A com 3 chamados no período e 1 fora dele, B sem chamados. O relatório devolve A com `periodTickets` 3 antes de B com 0.
  - `openTickets` conta só os chamados não resolvidos, sem depender do período.
  - `company=none` traz só os veículos sem filial.
  - `situacao=ativos` esconde os inativos.
  - Veículo e chamados de outra organização nunca aparecem.
  - Um chamado corrigido de A para B conta só para B.
  - O histórico traz `totalMinutes` correto para um resolvido e null para um aberto.
  - TI e FUNCIONARIO chamando as duas funções são rejeitados.
  - `vehicleId` de outra organização devolve "Veículo não encontrado." com status 404.
  - **Teste de página ou e2e:** como GESTOR, o HTML de `/gestor/veiculos/<id>` não contém `href="/chamados/`, e como ADMIN contém.
- [ ] **Passo 2:** rodar e confirmar que FALHA.
- [ ] **Passo 3: implementar** com SQL parametrizado (`$queryRaw` com template), no estilo de `analytics-query.ts`, sem concatenar entrada do cliente.
  - Nas páginas, `notFound()` para quem não é ADMIN nem GESTOR, e erros de filtro tratados com `resetInvalidFilters` como em `gestor/filiais/[id]`.
  - A coluna de tempo mostra "—" quando é null.
  - O link para o chamado aparece só para ADMIN.
- [ ] **Passo 4:** escrever a seção "## Veículos" em `docs/metrics.md`:
  - a contagem é pela data de abertura;
  - o chamado conta para o veículo que tem agora;
  - o filtro de filial usa a filial do veículo;
  - "abertos" é o estado atual.
- [ ] **Passo 5:** rodar `npm test`. PASSA.
- [ ] **Passo 6: commit** `feat(frota): histórico de veículos na gestão`.

### Tarefa 7: dados de treino e fechamento

**Arquivos:**
- Modificar: `prisma/seed-demo.ts` (3 veículos, `demo.frota` na equipe FROTA, `demo.obras` em OBRAS e 4 chamados da Frota, um deles resolvido)
- Criar: `prisma/demo-fleet.ts`, um script idempotente que cria os mesmos dados num banco demo já existente
- Modificar: `README.md`, na seção do seed de demonstração, com uma linha sobre `demo-fleet.ts`

**Interfaces:**
- Consome: tudo das tarefas anteriores.

- [ ] **Passo 1: escrever o teste que falha** em `tests/production.test.ts` ou no arquivo que já testa a recusa do seed.
  - `prisma/demo-fleet.ts` recusa rodar com uma mensagem clara quando o banco da `DATABASE_URL` não é `central_suporte_demo` ou quando `SEED_DEMO` não é `true`.
  - O teste só confere a recusa, sem conectar a um banco demo real.
- [ ] **Passo 2: implementar** `demo-fleet.ts`.
  - Mesmas guardas do `seed-demo.ts`.
  - Faz upsert dos veículos por `(organizationId, code)` e dos usuários por `username`, com a senha de `DEMO_PASSWORD` e `mustChangePassword: true`.
  - Só cria os chamados de exemplo se ainda não existir nenhum chamado da Frota.
  - Não apaga nada.
- [ ] **Passo 3: validação completa.** Rodar `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` e `npm run test:e2e`. Todos PASSAM.
- [ ] **Passo 4: commit** `feat(frota): dados de treino da frota`.
- [ ] **Passo 5: parar.** Aplicar a migration e o `demo-fleet.ts` no treino, e a migration em produção, é operação separada e só acontece com OK explícito do dono do pedido. Não executar neste plano.
