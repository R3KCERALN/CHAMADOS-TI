# Histórico de chamados — design

Data: 2026-12-26. Branch de trabalho: `feat/historico-chamados`, a partir de `origin/main`. Aguarda aprovação do dono. Deve ser mergeado **antes** do PR das OS (`feat/os-manutencao`).

## Intenção e motivo

Hoje a lista de chamados mistura chamados resolvidos com os que ainda faltam. O dono quer separar: chamados em aberto de um lado e um **histórico** de chamados resolvidos do outro, com filtros de período e de técnico. O histórico de um técnico mostra o trabalho dele de verdade: o que resolveu e em que ajudou.

## Estado atual (levantado no código)

- `/chamados` (`src/app/(private)/chamados/page.tsx`) tem abas: Todos, Novos na fila, Meus atendimentos, Aguardando. "Todos" inclui resolvidos.
- `listTickets` (`src/lib/services.ts`) filtra por visibilidade do papel e por equipe; já existe o filtro `resolvidos-hoje`.
- Apoio é `TicketParticipant`. Ao remover o apoio, **a linha é apagada** e o acesso some na hora. A remoção fica só no histórico de eventos (`APOIO_REMOVIDO`); a adição fica em `APOIO_ADICIONADO`.
- `resolvePeriod` (`src/lib/period.ts`) já trata hoje, 7 e 30 dias, este mês, mês anterior e período personalizado, com limite de 5 anos.

## Decisões (aprovadas pelo dono)

1. Histórico individual do técnico = chamados que ele **resolveu** (é o responsável no momento da resolução) **e** chamados em que **ficou como apoio**.
2. Quem foi removido do apoio continua vendo o chamado no histórico, como linha com dados básicos, **sem acesso ao detalhe**.

## Decisões minhas (marcar se discordar)

3. **Apoio que foi removido antes da resolução também entra**, porque ele ajudou de fato. A regra é: teve `APOIO_ADICIONADO` para ele (com `targetUserId`) em algum momento.
4. **TI vê só o próprio histórico** (resolvidos por ele + apoios). A visão da equipe inteira continua na fila, como hoje.
5. **ADMIN vê o histórico de todos** e filtra por técnico.
6. **GESTOR não vê** o histórico de chamados (regra de detalhe operacional).
7. **Aba padrão "Em aberto"** = tudo que não está resolvido, com os filtros que já existem. "Todos" deixa de existir como padrão, mas o filtro continua disponível no ADMIN.
8. Histórico mostra os chamados resolvidos pela **data de resolução** (`resolvedAt`), com o período escolhido.

## Abordagem

- **A (escolhida): aba "Histórico" dentro de `/chamados`**, com consulta própria (`listTicketHistory`), filtros de período (presets de `resolvePeriod` e personalizado), técnico (só ADMIN) e a mesma paginação. Coluna indicando se o usuário foi **Responsável** ou **Apoio**.
- **B (descartada): página separada `/chamados/historico`.** Duplica navegação e não aparece junto das outras abas.
- **C (descartada): só filtro "resolvidos" na aba atual.** Não separa o que falta do que já foi feito.

## Regras de consulta

- Resolvido: `status = RESOLVIDO` e `resolvedAt` dentro do período (`[início, fim)` com `resolvePeriod`).
- TI: `assigneeId = eu` **OU** existe `TicketEvent` `APOIO_ADICIONADO` com `targetUserId = eu` **OU** `TicketParticipant` ativo para mim. Organização sempre do ator.
- ADMIN: todos os resolvidos da organização. Filtro de técnico casa com responsável **ou** apoio.
- Linha de chamado sem acesso atual (apoio removido, sem participação ativa): mostra número, descrição resumida, categoria, data de resolução e papel; não é link para detalhe. Chamado com acesso atual: link normal.
- Paginação de 20 por página, ordenação por data de resolução decrescente.
- Sem dado novo no banco: nenhuma migration nesta etapa.

## Não-objetivos

- Sem exportação nova (o CSV de gestão continua como está).
- Sem histórico para FUNCIONARIO nesta etapa (ele já tem "Meus chamados").
- Sem mudança na fila de "Em aberto" além da aba padrão.
- Sem histórico de OS aqui: as OS usarão o mesmo padrão depois, com `concludedAt`.

## Reutilização

Componentes de aba e de filtro de período ficam genéricos (`src/components/history/`), para o histórico das OS e de outros tipos usarem o mesmo padrão.

## Testes que devem existir

- TI vê resolvido por ele, apoio atual e apoio removido depois (pela linha de histórico, sem link); não vê resolvido de outro técnico sem participação.
- Apoio adicionado e removido antes da resolução entra no histórico.
- ADMIN filtra por técnico (responsável ou apoio).
- Período: hoje, 30 dias e personalizado usam `resolvedAt`; data inválida recusada.
- GESTOR e FUNCIONARIO recebem 404 na aba.
- Aba padrão exclui resolvidos; "Histórico" mostra só resolvidos.
