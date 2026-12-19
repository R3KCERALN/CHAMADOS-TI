# Pedidos de compra para técnicos — plano de implementação

> Spec: `docs/superpowers/specs/2026-12-18-pedidos-compra-design.md` (aprovada). Execução: Codex escreve cada task, Claude revisa e roda os testes com banco.

**Goal:** técnicos de qualquer equipe (e o ADMIN) registram um pedido de material (filial, local de uso, item, quantidade, motivo, chamado opcional e um orçamento opcional); o ADMIN aprova ou nega; o financeiro compra fora do sistema.

**Architecture:** tabelas `PurchaseRequest` e `PurchaseRequestAttachment` (bytes no PostgreSQL, como `TicketPhoto`). Serviço em `src/lib/purchase-requests.ts`. Criação com anexo por API multipart (atômica); leitura de anexo por API; decisão por Server Action. Páginas `/pedidos`, `/pedidos/novo`, `/pedidos/[id]`.

## Regras globais

- Criar: papel TI (qualquer equipe) ou ADMIN. FUNCIONARIO e GESTOR: 404.
- Ver lista e detalhe: o criador, ou ADMIN. Outros: 404.
- Decidir: só ADMIN, e só em pedido `SOLICITADO`.
- Filial (`Company`) ativa e da organização do ator; unidade (`Unit`) opcional, ativa e da filial escolhida.
- Local de uso: texto obrigatório, 3 a 120 caracteres.
- Item: 2 a 120 caracteres. Quantidade: Decimal > 0 com 3 casas. Medida: texto até 20 caracteres.
- Motivo: 10 a 500 caracteres.
- Chamado relacionado: opcional; precisa ser visível para quem cria (`canSee`).
- Orçamento: 0 ou 1 arquivo. PDF até 5 MB (guardado como enviado, tipo pelos bytes `%PDF-`). Imagem até 4 MB na entrada, convertida por `processAuthorizationPhoto` (WebP ≤ 1600 px).
- Negar exige observação de 3 a 500 caracteres. Aprovar aceita observação opcional de até 500.
- Organização sempre do ator. Erros sem stack trace; PT-BR.
- Não há preço, fornecedor, status de compra nem notificação.

## Task 1: Modelo, migration e triggers

**Files:** `prisma/schema.prisma`, `prisma/migrations/202612180001_purchase_requests/migration.sql`, `src/lib/purchase-requests.ts` (só constantes/tipos nesta task), `tests/purchase-requests-schema.test.ts`.

- Enums: `PurchaseRequestStatus { SOLICITADO APROVADO NEGADO }`, `PurchaseAttachmentKind { PDF IMAGEM }`.
- `PurchaseRequest`: `id`, `organizationId`, `requesterId`, `requesterTeamId?`, `companyId`, `unitId?`, `usageLocation`, `item`, `quantity Decimal(12,3)`, `measure?`, `reason`, `ticketId?`, `status` (default SOLICITADO), `decidedById?`, `decidedAt?`, `decisionNote?`, `createdAt`, `updatedAt`. Índices por `(organizationId, status, createdAt)` e `(requesterId, createdAt)`.
- `PurchaseRequestAttachment`: `id`, `organizationId`, `requestId` (unique: no máximo 1), `kind`, `mime`, `size Int`, `data Bytes`, `originalName?`, `createdAt`.
- Migration escrita à mão, no estilo de `202612150001_ticket_photos`: CHECKs (quantity > 0; status/decidedById/decidedAt coerentes; decisionNote obrigatória quando NEGADO; mime/size do anexo; `size BETWEEN 1 AND 5242880`), FKs `ON DELETE RESTRICT`, e trigger que impede Company, Unit, Ticket ou User de outra organização e unidade que não pertence à filial.
- Testes DB: CHECKs e trigger (organização, unidade de outra filial, nega sem observação, anexo duplicado).
- Validar: `npm run db:generate`; `npm test -- tests/purchase-requests-schema.test.ts`.

## Task 2: Serviço

**File:** `src/lib/purchase-requests.ts`.

- `createPurchaseRequest(actorId, input, attachment?: { kind, mime, data, size, originalName? } | null): Promise<PurchaseRequest>`. Valida permissões e campos (Zod + regras acima). Grava pedido e anexo na mesma transação. `requesterTeamId = user.teamId` (null para ADMIN).
- `listPurchaseRequests(actorId, { status?, companyId?, page }): Promise<{ items, total }>`. TI vê os seus; ADMIN vê todos; 20 por página.
- `getPurchaseRequest(actorId, id)`: criador ou ADMIN; senão 404. Inclui metadados do anexo, sem bytes.
- `decidePurchaseRequest(actorId, id, { decision: 'APROVADO' | 'NEGADO', note? })`: só ADMIN; só SOLICITADO; `UPDATE` condicional com row lock; grava `decidedById`, `decidedAt`.
- `readPurchaseAttachment(actorId, requestId): { data, mime, kind, originalName }`: mesma regra de leitura do pedido; 404 se não houver anexo.
- Testes DB (padrão de `tests/ticket-photo-service.test.ts`): permissões (criador, outro técnico, de outra equipe, GESTOR, FUNCIONARIO, ADMIN), validação (filial inativa, unidade de outra filial, chamado não visível, motivo curto, quantidade zero), decisão (só ADMIN, só SOLICITADO, negar sem nota), anexo (PDF e imagem aceitos; PDF com extensão falsa recusado; imagem convertida para WebP; 2º anexo recusado; acima do limite recusado), decisão concorrente.

## Task 3: Rotas de API

**Files:** `src/app/api/pedidos-compra/route.ts` (POST), `src/app/api/pedidos-compra/[id]/anexo/route.ts` (GET).

- POST: `verifyOrigin`; `operationalSession()`; multipart; `Content-Length` ≤ 5 MB + 64 KB; campos: `companyId`, `unitId?`, `usageLocation`, `item`, `quantity`, `measure?`, `reason`, `ticketId?`, `attachment?` (no máximo 1 arquivo). Resposta 201 com `{ id }`.
- GET anexo: `operationalSession()`; `readPurchaseAttachment`. PDF com `Content-Disposition: attachment; filename="orcamento.pdf"`; imagem com `inline`. Cabeçalhos `privateHeaders` e `nosniff`.
- Testes: `tests/purchase-request-routes.test.ts` com o stub de `next/headers` de `tests/report-route.test.ts`. Cobrir: sem sessão 401; origem errada 403; FUNCIONARIO e GESTOR recusados; técnico de equipe Elétrica cria com PDF e recebe 201; leitura do PDF pelo criador 200; outro técnico 404.

## Task 4: Páginas e menu

**Files:** `src/app/(private)/pedidos/page.tsx` (lista), `.../pedidos/novo/page.tsx` (formulário), `.../pedidos/[id]/page.tsx` (detalhe e decisão), `src/components/purchase/*.tsx`, `src/components/navigation.tsx` (item "Pedidos" para TI e ADMIN).

- Lista: cards/linhas com item, quantidade, filial, local, status e data; filtro por status; para ADMIN, filtro por filial e técnico. Paginação.
- Formulário: filial (select de filiais ativas), unidade (select só das unidades ativas da filial escolhida, ou "Não está na lista"), local de uso (texto obrigatório com exemplos), item, quantidade e medida, motivo, chamado relacionado (campo de número, opcional), orçamento (input file, 1 arquivo, PDF ou imagem). Envio por `fetch` multipart para `/api/pedidos-compra`, depois redireciona para o detalhe.
- Detalhe: todos os campos; anexo com link de leitura; para ADMIN em pedido SOLICITADO, formulário de decisão (aprovar com observação opcional; negar com observação obrigatória) via Server Action.
- PT-BR, mobile-first, alvos ≥ 48 px, sem fonte externa. Não mostrar texto de preço nem fornecedor (não existem nos campos).
- Teste: e2e em Task 5.

## Task 5: e2e, documentação e validação

- `tests/e2e/pedidos-compra.spec.ts`: técnico da Elétrica cria pedido com orçamento PDF gerado no teste; ADMIN vê na lista, aprova; técnico vê o status; GESTOR não acessa `/pedidos`.
- `AGENTS.md`: linha nova de pedidos de compra (registro, sem preço/fornecedor/compra), exceção `POST /api/pedidos-compra`, e nota de que a regra "sem compra" continua valendo para o estoque.
- Verificação final: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`.
