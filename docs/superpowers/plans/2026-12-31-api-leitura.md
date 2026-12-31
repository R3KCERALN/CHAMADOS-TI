# API de leitura por chave (Synapse e G4OS) — plano de implementação

Spec: `docs/superpowers/specs/2026-12-31-api-leitura-design.md` (escrita na Task 4; até lá este plano é a autoridade).

## Objetivo

Permitir que sistemas externos (primeiro o Synapse, do dono; depois o G4OS, de terceiros) leiam chamados e indicadores da Central de Suporte por HTTP, só leitura, autenticados por chave cadastrada pelo ADMIN. Os agentes de IA do Synapse usam os dados para cobrar resoluções dos técnicos fora da Central.

## Global Constraints

- Só leitura: toda rota nova é `GET`. Nenhuma rota `/api/v1/` altera Ticket, evento, outbox ou revisão. A única escrita permitida é na própria linha `ApiKey` (último uso e janela de limite).
- Organização vem da chave, nunca de parâmetro, header ou corpo. Toda consulta filtra por `organizationId` da chave. Recurso de outra organização responde 404.
- Autenticação: header `Authorization: Bearer <chave>`. Formato da chave: `cs_` seguido de `randomBytes(32)` em base64url. Só o SHA-256 hex da chave é persistido. Comparação em tempo constante.
- 401 idêntico (mesmo corpo, mesmos headers) para chave ausente, malformada, desconhecida, revogada ou de organização inativa. Corpo: `{"erro":"Não autorizado."}`.
- Limite: 120 consultas por minuto por chave, janela fixa guardada na linha `ApiKey`, atualizada num único UPDATE atômico. Excedeu: 429 com `Retry-After` em segundos e corpo `{"erro":"Limite de consultas excedido."}`.
- Toda resposta `/api/v1/` leva `Cache-Control: no-store`. Erro nunca traz stack trace nem mensagem interna. Chaves de erro e de dados em português (`erro`, `dados`, `proximo`).
- Campos PROIBIDOS em qualquer resposta: `requesterName`, nome ou id do solicitante ou de quem abriu, comentários (`TicketComment`), fotos, `waitingNote`, `note`/`metadata` de evento (exceto o relatório de resolução no detalhe), veículo, OS de manutenção, estoque, pedidos de compra, e-mail/usuário/telefone de qualquer pessoa.
- Nome de pessoa só aparece para usuários com papel `TI` ou `ADMIN` (responsável, apoios, ator de evento, lista de técnicos). Ator de outro papel sai como `null`.
- Indicador indisponível é `null`, nunca `0` (regra de `docs/metrics.md`).
- Sem dependência nova. Sem DDL em SQL da aplicação. Migration SQL incremental nova; não editar migrations já aplicadas.
- Reusar padrões existentes: `src/lib/access.ts` para reler o ator, `AppError` de `src/lib/errors.ts`, padrão das telas de `/admin/veiculos`, padrão de testes em `tests/` com `tests/fixtures.ts`.
- Antes de escrever rota, página ou Server Action, ler o guia correspondente em `node_modules/next/dist/docs/` (esta versão do Next tem mudanças que quebram o que se sabe de versões anteriores).
- Interface e mensagens em PT-BR. Leia `AGENTS.md` na raiz antes de começar.
- Testes só em banco descartável `central_test_*`, via `npm test` (runner em `scripts/test-runner.mjs`). Nunca apontar para produção ou treino. Nada de deploy, push ou migração em ambiente externo.
- Trabalhar na branch `feat/api-leitura`. Commits pequenos, mensagem no estilo do repositório (`feat(api): ...`, `test(api): ...`), terminando com a linha `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

### Task 1: Tabela ApiKey e serviço de chaves

**Arquivos:** `prisma/schema.prisma`, `prisma/migrations/202612310001_api_keys/migration.sql`, `src/lib/api-key.ts` (novo), `tests/api-key.test.ts` (novo).

**Modelo `ApiKey`:**

- `id` cuid; `organizationId` (FK Organization, Restrict); `name` String; `keyHash` String `@unique`; `prefix` String (os 11 primeiros caracteres da chave, ex.: `cs_AbCdEfGh`, só para exibição); `createdByUserId` (FK User, Restrict); `createdAt` default now; `revokedAt` DateTime?; `revokedByUserId` String? (FK User, Restrict); `lastUsedAt` DateTime?; `windowStartedAt` DateTime?; `windowCount` Int default 0.
- Índice `[organizationId, createdAt]`.
- Migration SQL: CHECK de `name` entre 2 e 60 caracteres após trim; CHECK de `keyHash` com 64 caracteres hex; trigger impedindo que `createdByUserId` ou `revokedByUserId` sejam de outra organização, no mesmo padrão dos triggers de relação cruzada das migrations existentes.

**Funções exportadas em `src/lib/api-key.ts`:**

- `createApiKey(actorId: string, name: string): Promise<{ id: string; key: string }>` — só ADMIN ativo (reler ator via `access.ts`); valida nome (trim, 2 a 60); gera a chave; grava hash e prefixo; devolve a chave em claro uma única vez. Não-ADMIN: `AppError` 403.
- `listApiKeys(actorId: string)` — só ADMIN; devolve `id, name, prefix, createdAt, revokedAt, lastUsedAt` da organização do ator, mais recentes primeiro. Nunca devolve `keyHash`.
- `revokeApiKey(actorId: string, id: string): Promise<void>` — só ADMIN; chave de outra organização ou inexistente: `AppError` 404; já revogada: sem efeito (idempotente); grava `revokedAt` e `revokedByUserId`.
- `authenticateApiKey(authorization: string | null, now = new Date()): Promise<{ keyId: string; organizationId: string }>` — exige o prefixo `Bearer ` e chave começando por `cs_`; calcula o hash; busca por `keyHash`; recusa revogada ou organização inativa com `AppError('Não autorizado.', 401)` (mesma mensagem em todos os casos); aplica o limite de 120 por minuto num único `UPDATE ... RETURNING` (reinicia a janela quando `windowStartedAt` é nulo ou tem mais de 60 s; senão incrementa) que também grava `lastUsedAt`; acima do limite lança `ApiRateLimitError` (subclasse de `AppError`, status 429) com `retryAfterSeconds`.
- `API_RATE_LIMIT_PER_MINUTE = 120` exportado.

**Testes (PostgreSQL real, padrão de `tests/`):** cria e autentica; chave em claro nunca fica no banco (só hash); chave errada, malformada, sem `Bearer`, revogada e de organização inativa dão o mesmo 401; revogar é idempotente e não vale entre organizações (404); não-ADMIN (TI, GESTOR, FUNCIONARIO) recebe 403 em criar, listar e revogar; a 121ª consulta no mesmo minuto dá 429 com `retryAfterSeconds` entre 1 e 60 e a janela reabre após 60 s (usar o parâmetro `now`); `lastUsedAt` é gravado; CHECKs e trigger da migration recusam dados inválidos; chamadas simultâneas não ultrapassam o limite.

**Validação:** `npm run typecheck`, `npm run lint`, e os testes novos mais `tests/migration.test.ts`.

### Task 2: Tela de chaves do ADMIN

**Arquivos:** `src/app/(private)/admin/chaves-api/page.tsx` (novo) e os componentes/actions que o padrão de `/admin/veiculos` pedir; link no menu de Cadastros do ADMIN onde os demais cadastros são listados; teste novo.

- Rota `/admin/chaves-api`, só ADMIN, protegida do mesmo jeito que `/admin/veiculos`.
- Lista: nome, prefixo seguido de `…`, criada em, último uso (ou "Nunca usada"), situação ("Ativa" ou "Revogada em <data>"). Datas no fuso de `APP_TIMEZONE` como as demais telas.
- Criar: formulário com um campo "Nome do sistema" (2 a 60 caracteres). A Server Action chama `createApiKey` e devolve a chave pelo estado da action (`useActionState`), nunca por URL, cookie, log ou `searchParams`. A chave aparece uma única vez, num bloco com o texto: "Copie agora. Esta chave não será mostrada de novo." e um botão "Copiar".
- Revogar: botão "Revogar" em cada chave ativa, com confirmação na própria página (sem `window.confirm`), chamando `revokeApiKey`. Não existe editar nem reativar.
- Server Actions seguem a proteção das actions existentes (sessão, Origin contra `APP_URL`, erro genérico).
- Texto de apoio no topo: "Chaves de acesso para outros sistemas lerem dados de chamados. Cada sistema deve ter a sua. Revogar corta o acesso na hora."

**Testes:** teste de interface no padrão dos `*-ui.test.ts` existentes, quando aplicável, e um E2E em `tests/e2e/` cobrindo: ADMIN cria uma chave, vê o valor uma vez, recarrega e o valor sumiu; revoga e a situação muda; TI e GESTOR não acessam `/admin/chaves-api`.

**Validação:** `npm run typecheck`, `npm run lint`, testes novos, `npm run build` e o E2E novo.

### Task 3: Rotas de leitura `/api/v1/`

**Arquivos:** `src/lib/read-api.ts` (novo, consultas e montagem das respostas), `src/app/api/v1/chamados/route.ts`, `src/app/api/v1/chamados/[numero]/route.ts`, `src/app/api/v1/indicadores/route.ts`, `src/app/api/v1/equipes/route.ts`, `tests/read-api.test.ts` e `tests/read-api-routes.test.ts` (novos). Conferir `src/proxy.ts`: as rotas `/api/v1/` não podem ser barradas por falta de cookie de sessão.

Cada rota: chama `authenticateApiKey(request.headers.get('authorization'))`, usa só o `organizationId` devolvido, responde com `Cache-Control: no-store`, e converte `AppError` em JSON `{ "erro": <mensagem> }` com o status (429 leva `Retry-After`); qualquer outro erro vira 500 com `{"erro":"Não foi possível concluir a operação."}` e um `console.error('read_api_failed')` sem detalhes. Parâmetro inválido: 400 `{"erro":"Parâmetros inválidos."}`.

**`GET /api/v1/chamados`** — parâmetros opcionais: `status` (valor de `TicketStatus`), `equipe` (chave da equipe, `Team.key`), `responsavel` (id de usuário), `filial` (id de Company), `criado_de` e `criado_ate` (datas `AAAA-MM-DD`, interpretadas em `APP_TIMEZONE`), `alterado_desde` (data e hora ISO 8601 com fuso), `apos` (número do último chamado recebido), `limite` (1 a 100, padrão 50). Ordenação por número crescente. `alterado_desde` considera o chamado alterado quando `Ticket.updatedAt >= valor` OU existe `TicketEvent` do chamado com `createdAt >= valor`. Resposta `{ "dados": [...], "proximo": <número do último item ou null quando não há mais> }`. Cada item:

- `numero`, `status`, `origem`, `impacto`, `motivoEspera` (`waitingReason` ou null)
- `equipe` `{ chave, nome }`
- `filial` `{ id, nome }` ou null; `unidade` `{ id, nome }` ou null; `setor` (nome) ou null
- `categoria` (nome) ou null; `complexidade` ou null
- `responsavel` `{ id, nome }` ou null; `apoios` `[{ id, nome, equipe }]`
- `criadoEm`, `iniciadoEm`, `resolvidoEm`, `atualizadoEm` (ISO UTC ou null)
- `confirmacao` `{ status, prazo, confirmadoEm }` (campos null quando não se aplica)

**`GET /api/v1/chamados/[numero]`** — o item acima mais `descricao`, `relatorioResolucao` (a mesma nota de resolução que o PDF de `/gestor/relatorios` mostra, via a origem usada em `src/lib/report-service.ts`; null se não resolvido ou sem nota) e `linhaDoTempo`: lista em ordem de `sequence` com `{ tipo, em, ator, alvo, deStatus, paraStatus }`, onde `ator` e `alvo` são `{ id, nome }` só para usuários `TI`/`ADMIN` e null nos demais casos. Eventos de comentário, se existirem como tipo de evento, ficam fora. Nenhum `note` ou `metadata` de evento sai, exceto o relatório de resolução no campo próprio. Número inexistente, não numérico ou de outra organização: 404 `{"erro":"Chamado não encontrado."}`.

**`GET /api/v1/indicadores`** — os mesmos números da visão geral da Gestão (`overview` em `src/lib/analytics-service.ts`), com os mesmos filtros de período e equipe que a tela aceita. Reaproveitar as consultas de `src/lib/analytics-query.ts` e a agregação existente; não duplicar regra de métrica. Se as funções hoje exigem `actorId`, extrair uma variante por `organizationId` sem mudar o comportamento das telas (os testes de `tests/management.test.ts` precisam continuar passando sem alteração). Leia `docs/metrics.md` antes. Indisponível é `null`.

**`GET /api/v1/equipes`** — equipes ativas e habilitadas da organização (respeitar a regra de equipes ocultas coberta por `tests/enabled-teams.test.ts`) com `{ chave, nome, tecnicos: [{ id, nome }] }`, só usuários ativos de papel `TI`.

**Testes:** autenticação (sem chave, chave revogada → 401; limite → 429 com `Retry-After`); isolamento (chamado, equipe e técnico de outra organização nunca aparecem; detalhe de outra organização → 404); cada filtro da lista, paginação com `apos`/`proximo` e `limite` fora da faixa → 400; `alterado_desde` pega chamado cujo único movimento foi um evento; detalhe traz descrição, relatório e linha do tempo; **um teste que serializa cada resposta e afirma a ausência dos campos proibidos**, criando antes um chamado com solicitante, comentário, foto, `waitingNote` e nota de evento com textos-sentinela e verificando que nenhum sentinela aparece no JSON (exceto o do relatório de resolução no detalhe); ator `FUNCIONARIO` na linha do tempo sai null; indicador sem histórico sai null; respostas têm `Cache-Control: no-store`; `POST`/`PUT`/`DELETE` em qualquer rota `/api/v1/` não retornam 2xx; nenhuma consulta altera `Organization.ticketRevision` nem `Ticket.updatedAt`.

**Validação:** `npm run typecheck`, `npm run lint`, testes novos mais `tests/management.test.ts`, `tests/enabled-teams.test.ts`, e `npm run build`.

### Task 4: Documentação

**Arquivos:** `AGENTS.md`, `docs/superpowers/specs/2026-12-31-api-leitura-design.md` (novo), `README.md`.

- `AGENTS.md` § Escopo: na frase do "Sistema fechado", manter a lista e trocar `integrações` por `integrações de escrita`; acrescentar um item: "Integração só de leitura por chave: leia `docs/superpowers/specs/2026-12-31-api-leitura-design.md`. Rotas `GET /api/v1/*` autenticadas por `Authorization: Bearer` com chave cadastrada pelo ADMIN em `/admin/chaves-api`; organização vem da chave; sem nome de solicitante, comentários, fotos, OS, estoque, compras ou veículos; nome de pessoa só de TI/ADMIN."
- `AGENTS.md` § Segurança, no item de Mutações: acrescentar que `GET /api/v1/*` é leitura autenticada só por chave (sem sessão/Origin, `no-store`) e que a única escrita é o último uso e a janela de limite da própria chave.
- Spec nova, em PT-BR, curta: intenção e porquê (Synapse: agentes de IA do dono cobrando resoluções fora da Central; G4OS: terceiros, mesmos dados, chave própria); objetivos; não-objetivos (escrita, permissões por chave, registro de cada consulta, telefone de técnico); abordagens consideradas (chave única em variável de ambiente contra chaves cadastradas pelo ADMIN — escolhida a segunda por revogação imediata e por haver um terceiro); dados que entram e que ficam de fora; as quatro rotas com parâmetros e formato de resposta conforme implementado (ler `src/lib/read-api.ts` e as rotas para copiar os nomes reais); limite de 120/min; riscos (descrição em texto livre lida por IA de terceiros; Central não guarda telefone de técnico); para mais tarde (personalizar o que cada chave lê).
- `README.md`: seção curta "API de leitura" com como criar a chave, um exemplo de `curl` para cada rota usando `$CENTRAL_URL` e `$CENTRAL_API_KEY` (nunca uma chave real), e a tabela de status (200, 400, 401, 404, 429).
- Não alterar código. Se `tests/deploy-docs.test.ts` ou outro teste de documentação falhar por causa das mudanças, ajustar o documento, não o teste.

**Validação:** `npm run lint`, `npm run format:check` nos arquivos alterados e `tests/deploy-docs.test.ts`.
