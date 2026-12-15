# Fotos em chamados e comentários — plano de implementação

> Spec: `docs/superpowers/specs/2026-12-15-fotos-chamados-design.md` (aprovada). Execução inline com Codex escrevendo cada task e Claude revisando.

**Goal:** técnicos e solicitantes anexam até 3 fotos a um comentário do chat (somem 30 dias após a resolução) e até 3 fotos à resolução (ficam guardadas).

**Architecture:** tabela `TicketPhoto` com bytes WebP no PostgreSQL (mesmo padrão de `StockPhoto`). Processamento com `processAuthorizationPhoto` de `src/lib/stock-photo.ts`. Serviço em `src/lib/ticket-photos.ts`. Envio e leitura por rotas de API (exceção às Server Actions, por causa do limite de 128 kb e do envio multipart; igual a `/api/estoque/uso-avulso`), com `verifyOrigin` no envio.

## Regras globais

- Limite de entrada 4 MB por foto (`MAX_PHOTO_BYTES`), saída WebP ≤ 400 KB (já feito por `processAuthorizationPhoto`).
- Máximo 3 fotos por envio, e no máximo 3 fotos de resolução por chamado.
- Tipos aceitos: JPEG, PNG, WebP (pelos bytes).
- Leitura: `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`.
- Visibilidade: `canSee(user, ticket)` de `src/lib/services.ts` (ADMIN; TI da equipe ou com apoio; solicitante). GESTOR e FUNCIONARIO de outro chamado recebem 404.
- Comentário com foto: quem pode comentar (`addComment`). Foto de resolução: só ADMIN ou o técnico responsável (`manages` em `services.ts`), e só com chamado RESOLVIDO.
- Organização sempre do ator; nunca do cliente.
- Erros sem stack trace; mensagens em PT-BR.

## Task 1: Modelo, migration e purga

**Files:** `prisma/schema.prisma`, `prisma/migrations/202612150001_ticket_photos/migration.sql`, `src/lib/ticket-photos.ts` (só a função de purga nesta task).

- Enum `TicketPhotoKind { CHAT RESOLUCAO }`.
- Model `TicketPhoto`: `id String @id @default(cuid())`, `organizationId`, `ticketId`, `commentId String?` (FK para `TicketComment`), `kind TicketPhotoKind`, `uploadedById String` (FK para `User`), `mime String`, `size Int`, `data Bytes`, `createdAt DateTime @default(now())`. Índices `@@index([ticketId, createdAt])` e `@@index([kind, createdAt])`. Relações nos modelos `Ticket`, `TicketComment`, `User`, `Organization`.
- Migration escrita à mão, no estilo das migrations existentes: CHECK `mime IN ('image/jpeg','image/png','image/webp')`, CHECK `size BETWEEN 1 AND 2097152`, CHECK `(kind='CHAT' AND "commentId" IS NOT NULL) OR (kind='RESOLUCAO' AND "commentId" IS NULL)`, FKs com `ON DELETE RESTRICT`. Trigger que impede `TicketPhoto.organizationId` diferente de `Ticket.organizationId` (seguir o padrão das migrations `202609190001_organization_locations` e `202611100001_teams`).
- `purgeChatPhotos(now = new Date(), limit = 200): Promise<number>`: apaga fotos `kind='CHAT'` cujo chamado está `RESOLVIDO` e com `resolvedAt <= now - 30 dias`. Ordem estável, limite máximo 2000.
- Teste: `tests/ticket-photos.test.ts` (novo) com casos de purga: 31 dias sai; 29 dias fica; foto de resolução nunca sai; chamado não resolvido não perde foto.
- Validar: `npm run db:generate`; `npm test -- tests/ticket-photos.test.ts`.

## Task 2: Serviço de fotos

**File:** `src/lib/ticket-photos.ts`.

- `addCommentWithPhotos(actorId: string, ticketId: string, text: string, photos: ProcessedPhoto[]): Promise<TicketComment>` — mesma validação de `addComment` (texto 1–3000 **ou** pelo menos 1 foto), cria comentário, fotos `CHAT` e o evento `COMENTARIO` na mesma transação; `visible` antes de gravar.
- `attachResolutionPhotos(actorId: string, ticketId: string, photos: ProcessedPhoto[]): Promise<number>` — exige `status = 'RESOLVIDO'`, `manages`, e no máximo 3 fotos de resolução no total; evento `COMENTARIO` com `metadata: { kind: 'RESOLUCAO', count }`.
- `readTicketPhoto(actorId: string, ticketId: string, photoId: string): Promise<{ data: Buffer; mime: string }>` — `canSee`; foto deve pertencer ao chamado e à organização do ator; senão 404.
- `ProcessedPhoto` = `{ data: Buffer; mime: 'image/webp'|'image/jpeg'|'image/png'; size: number }`, mesmo formato de `processAuthorizationPhoto`.
- Testes (DB, padrão de `tests/report-service.test.ts`): solicitante, técnico da equipe, técnico com apoio e ADMIN veem; outra equipe, outro solicitante e GESTOR recebem 404; 4ª foto recusada; foto de comentário de outro chamado não lê; comentário só com texto continua funcionando.

## Task 3: Rotas de API

**Files:** `src/app/api/chamados/[id]/fotos/route.ts` (POST), `src/app/api/chamados/[id]/fotos/[photoId]/route.ts` (GET).

- POST: `verifyOrigin`; `operationalSession()` (sem gestor); `multipart/form-data`; `Content-Length` obrigatório e ≤ 3 × 4 MB + 64 KB; campos `intent` (`comentario` | `resolucao`), `content` (texto opcional), `photo` (até 3 arquivos). Cada arquivo passa por `processAuthorizationPhoto`. Resposta `201` com `{ ok: true }`; erros por `apiError`.
- GET: `operationalSession()`; `readTicketPhoto`; cabeçalhos de `privateHeaders` de `src/lib/api-auth.ts`.
- Teste: `tests/ticket-photo-routes.test.ts`, com o stub de `next/headers` igual a `tests/report-route.test.ts`. Casos: sem sessão 401; origem diferente 403; GESTOR 403/404; solicitante lê a foto 200 com `image/webp`; outra equipe 404.

## Task 4: Rotina agendada

**Files:** `src/lib/scheduled-run.ts`.

- Chamar `purgeChatPhotos()` na rotina de `runScheduledMaintenance`, como `purgeExpiredPhotos`, com contador `chatPhotosPurged`, em bloco separado que não interrompe os demais passos.
- Teste: `tests/scheduled.test.ts` ganha caso de que a falha de purga não bloqueia o push.

## Task 5: Interface

**Files:** `src/components/ticket-detail/comments-panel.tsx`, nova `src/components/ticket-detail/photo-picker.tsx`, `src/components/ticket-detail/resolution-photos.tsx`, `src/lib/services.ts` (`getTicket`, só para incluir metadados de fotos: id, kind, mime, commentId, sem `data`).

- Formulário de comentário: input `file` (`accept="image/jpeg,image/png,image/webp"`, `multiple`, máximo 3), envio por `fetch` multipart para `/api/chamados/[id]/fotos` com `intent=comentario` e `credentials: 'same-origin'`; `router.refresh()` ao sucesso; mensagem de erro do servidor.
- Miniaturas no comentário: `<img src="/api/chamados/{id}/fotos/{photoId}" alt="Foto do chamado CS-0012" loading="lazy">` com link que abre a foto em tamanho grande.
- Seção de fotos da resolução, visível quando `RESOLVIDO`, com upload para quem pode (`intent=resolucao`).
- Mobile-first, alvos ≥ 48 px, textos em PT-BR, sem fonte externa.
- Teste: e2e novo em `tests/e2e/fotos-chamado.spec.ts` (contexto do `tests/e2e/abrir-chamado.spec.ts`): solicitante anexa foto a comentário; técnico vê a miniatura; GESTOR não vê.

## Task 6: Documentação

- `AGENTS.md`: acrescentar `POST /api/chamados/[id]/fotos` à lista de exceções às Server Actions, com Origin contra `APP_URL`; e a regra de foto de comentário (30 dias) e de resolução (guardada).
- `docs/organization-model.md` só se alguma regra de isolamento mudar (não muda).

## Verificação final

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`.
