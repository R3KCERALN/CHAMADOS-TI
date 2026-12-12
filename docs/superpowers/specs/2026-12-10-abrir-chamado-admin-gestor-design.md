# Abrir chamado comum: Administrador e Gestor — design curto

Data: 2026-12-10. Branch de trabalho: a partir de `feat/equipes-frota` (PR #5 aberto, ainda não mergeado).

## Intenção e motivo
O dono (que usa o perfil Administrador) só consegue criar o "Atendimento rápido", como se estivesse se auto-atendendo. Ele quer que o **Administrador** e o **Gestor** possam abrir **chamado comum**, como um funcionário. O **Técnico continua só com o atendimento rápido**.

## Estado atual (levantado no código)
- Administrador e Técnico já podem abrir chamado comum **tecnicamente**: `createTicket` aceita `FUNCIONARIO`, `TI` e `ADMIN`, e `/chamados/novo` carrega para eles. O que falta é **o caminho**: em `(private)/page.tsx`, `(private)/chamados/page.tsx`, `components/navigation.tsx` (menu lateral e barra do celular) só existe o botão "Atendimento rápido" para quem não é funcionário.
- O **Gestor é bloqueado**: `/`, `/chamados`, `/chamados/novo` e `/chamados/[id]` redirecionam para `/gestor`; `createTicket` recusa o papel. Regra do projeto: o Gestor não acessa detalhe operacional de chamado.
- Hoje só um solicitante **Funcionário** é chamado a confirmar a resolução (`src/lib/confirmation.ts`) e só ele tem "Meus chamados" (`services.ts` `listTickets`/`canRead`).

## Escopo
1. **Administrador**: botão **"Abrir chamado"** ao lado do "Atendimento rápido" no início, na fila, no menu lateral e na barra do celular. Sem mudança de regra: o formulário comum já pede a equipe (sem valor padrão) e o veículo na Frota; o solicitante é o próprio administrador; chamado entra `NOVO` na fila da equipe escolhida; ele não passa por confirmação (só funcionário confirma hoje) — mantido.
2. **Gestor**: passa a **abrir chamado comum** e a **acompanhar só os que ele mesmo abriu**: "Abrir chamado" e "Meus chamados" no menu; `/chamados` vira "Meus chamados" para ele (mesma visão do funcionário), `/chamados/novo` e `/chamados/[id]` liberados **somente para chamados em que ele é o solicitante** (`requesterId`); comenta e **confirma** a resolução dos próprios chamados como qualquer solicitante; recebe notificação push e atualização ao vivo dos próprios chamados. Ele continua **sem** a fila, sem chamados de outros e sem o detalhe operacional deles (outro chamado = 404, como o funcionário).
3. **Técnico**: nenhuma mudança visível (botão continua só "Atendimento rápido").

## Não-objetivos / anti-objetivos
- Não dar ao Gestor leitura de chamados de terceiros, da fila, de comentários internos de outros, nem ação de atendimento (assumir, resolver, apoio, mudar de equipe).
- Não alterar métricas/CSV/PDF nem a regra "GESTOR não acessa detalhe operacional" além dos próprios chamados.
- Não mudar permissões do Técnico. Anti-objetivo: o Gestor ver, por qualquer rota (detalhe, comentário, notificação `/notificacoes/[id]`, busca por número, push), um chamado que não é dele.

## Abordagem (o dono aceitou a A; marcar se discordar)
- **A (escolhida): papel "solicitante".** Um ponto central, por exemplo `isRequesterRole(role)` em `src/lib/` (`FUNCIONARIO` ou `GESTOR`), substitui as comparações com `'FUNCIONARIO'` onde elas significam "só vê/confirma o que é dele": `services.ts` (`createTicket`, `canRead`, `listTickets`, filtros "novos"), `confirmation.ts`, `live-updates.ts`, `push-worker.ts`, `ticket-events.ts`, `actions.ts`, `ticket-tabs.ts`, páginas e navegação. Onde `FUNCIONARIO` significa outra coisa (estoque, vínculo de filial por contrato), **não** muda.
- B (descartada): tela separada só de leitura para o Gestor — duplica telas e ainda exige mexer no serviço.

## Decisões minhas (marcar se discordar)
1. O Gestor **confirma** ("Resolveu / Continua com problema") e **comenta** nos próprios chamados.
2. Chamado do Gestor vai para a **equipe que ele escolher**, sem equipe padrão.
3. Filiais/unidades do Gestor: **todas as ativas da organização** (como o Técnico/Administrador), sem vínculo por contrato.
4. Gestor recebe push e atualização ao vivo só dos próprios chamados (revisão transacional por solicitante, como o funcionário).
5. Administrador como solicitante **não** é chamado a confirmar (regra atual preservada).
6. Fica **como está**: o Técnico ainda consegue abrir chamado comum digitando `/chamados/novo` (não há botão). Fechar essa brecha seria outra decisão do dono.

## Restrições
- PT-BR; mobile-first; alvos ≥ 48 px; mesmos componentes e rótulos do funcionário.
- `docs/organization-model.md` e `AGENTS.md` regem isolamento e permissões; organização sempre do ator; validar equipe/veículo/local no servidor; servidor nunca confia em role/solicitante do cliente.
- Testes só em `central_test_*`. Sem migrations (nenhum dado novo é necessário). Sem push/merge sem OK.

## Testes que devem existir
- Unitário: `isRequesterRole`; `createTicket` por papel (ADMIN comum ok e solicitante = admin; GESTOR comum ok e solicitante = gestor; TI rápido ok; GESTOR rápido recusado); `canRead` (GESTOR só o próprio; outro = 404); `listTickets` do Gestor só com `requesterId = ele`; confirmação pede resposta do solicitante Gestor, não pede para Admin/TI.
- E2E: Administrador vê e usa "Abrir chamado" nas quatro entradas (celular e PC); Gestor abre chamado, o vê em "Meus chamados", não vê fila nem chamado de outro (404 em detalhe, notificação e busca por número), comenta, confirma "Resolveu"; Técnico continua só com o botão rápido; axe em 390 px e 1440 px; funcionário inalterado.
- Regressão: todo o conjunto atual segue verde.

## Tarefas previstas (Codex implementa, Claude revisa; revisão Opus pela permissão)
1. Núcleo de permissão: `isRequesterRole` + serviços/regras + testes unitários.
2. Interface: botões do Administrador e telas do Gestor (menu, `/chamados`, `/chamados/novo`, `/chamados/[id]`, início) + e2e + capturas.
