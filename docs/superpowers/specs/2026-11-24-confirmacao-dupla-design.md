# Confirmação dupla de encerramento — desenho

Status: rascunho para aprovação. Data: 2026-11-24.

## Intenção

Hoje o técnico marca "Resolvido" e o chamado fecha, sem que quem o abriu confira o serviço. Os técnicos relatam o contrário do que deveria acontecer: o colaborador diz que "já foi feito", não verifica, e depois chama dizendo que o problema continua.

Passa a valer uma dupla verificação. O técnico resolve, e o **solicitante confirma** (ou diz que o problema continua). Sem resposta, o chamado fecha sozinho depois de 3 dias.

## Objetivos

- O solicitante com conta vê um chamado resolvido como "aguardando a sua confirmação" e responde "Resolveu" ou "Continua com problema".
- "Continua com problema" devolve o chamado ao mesmo técnico, com o motivo escrito e o histórico preservado.
- Sem resposta em 3 dias corridos, o chamado fecha sozinho, com aviso antes e registro de que foi automático.
- A fila, o backlog e as métricas atuais continuam valendo sem reescrita.

## Fora do escopo

- Perfil Gerente e suas métricas, incluindo "aguardando confirmação" por filial (projeto em pausa).
- Fotos no chat e na resolução (projeto seguinte).
- Indicador de recusas por técnico: seria ranking e cai no "sem ranking/score" de `AGENTS.md`.
- Reabrir um chamado depois de confirmado ou fechado automaticamente. Se o problema voltar, abre-se um chamado novo.
- Prazo configurável pela interface. O prazo é constante no código (3 dias).
- Confirmação em chamado sem solicitante com conta.

## Anti-objetivos

- Não mudar a máquina de status (`NOVO`, `EM_ATENDIMENTO`, `AGUARDANDO`, `RESOLVIDO`).
- Não deixar "Continua com problema" sem motivo, porque o técnico precisa saber o que não funcionou.
- Não transformar os chamados antigos em "pendentes de confirmação".
- Não deixar o solicitante confirmar ou recusar depois do prazo, nem duas vezes.

## Restrições do projeto

Valem as do `AGENTS.md`. As que este projeto toca:

- **Ticket + evento + outbox na mesma transação.** Mutações concorrentes usam row lock.
- **Migrations** SQL incrementais, sem reescrever as aplicadas, preservando CHECKs e triggers. Não preenche chamados antigos.
- **Push:** só por evento, sem descrição, comentário ou nome pessoal no payload. Destinatários revalidados no despacho.
- **Métricas:** `docs/metrics.md` é lido antes de mexer nas consultas. Histórico insuficiente é "indisponível", nunca zero.
- **Operação agendada:** a rotina `/api/operacao/agendada` roda a cada 15 minutos na Vercel (`vercel.json`). Fora da Vercel, o mesmo trabalho roda no worker persistente.
- **Organização:** sempre vem do ator.

## Abordagens consideradas

- **A. Novo status "Aguardando confirmação".** Descartada pelo dono do pedido. O estado final só viria depois da confirmação, mas dezenas de consultas testam `status <> 'RESOLVIDO'` para decidir o que está aberto (fila, backlog, métricas, CSV/PDF, veículos, push). Cada uma teria de ser revista.
- **B. Manter `RESOLVIDO` como o momento do técnico e acrescentar a confirmação ao lado. Escolhida pelo dono do pedido.** O chamado ganha campos de confirmação. "Aguardando confirmação" é um rótulo de tela para resolvido com confirmação pendente. A recusa reabre o chamado com o evento `REABERTO`, que já existe no banco e nunca foi usado.

## Desenho

### Dados (`Ticket`)

- `confirmationStatus`, enum novo `TicketConfirmation` com `PENDENTE`, `CONFIRMADA` e `AUTOMATICA`. **Nulo** significa "sem confirmação": chamados antigos, sem solicitante com conta, abertos e reabertos.
- `confirmationDueAt`, o prazo (`resolvedAt` + 3 dias), preenchido só enquanto `PENDENTE`.
- `confirmedAt`, o instante em que ficou `CONFIRMADA` ou `AUTOMATICA`.
- Um campo para marcar que o aviso antes do prazo já foi enviado, por exemplo `confirmationReminderAt`. Evita avisar duas vezes.
- Índice para a rotina buscar pendentes vencidos ou perto de vencer (`confirmationStatus`, `confirmationDueAt`).
- Um CHECK no banco que garante a coerência: `PENDENTE` exige `confirmationDueAt` e `status = RESOLVIDO`, e os outros valores não carregam prazo. Detalhe fino fica para quem constrói.
- Eventos novos em `EventType`: `CONFIRMADO` e `CONFIRMADO_AUTOMATICO`, mais o aviso (por exemplo `CONFIRMACAO_LEMBRETE`). `REABERTO` já existe e passa a ser usado.

### Quando o chamado fica pendente

- Em `changeStatus`, ao resolver:
  - se o chamado tem `requesterId`, o solicitante está ativo e **não é quem resolveu**, o chamado fica `PENDENTE`, com o prazo de 3 dias;
  - caso contrário, `confirmationStatus` fica nulo e o chamado fecha como hoje.
- O evento `RESOLVIDO` já avisa o solicitante com conta. Esse aviso passa a servir de pedido de confirmação (texto de push ajustado, sem dados pessoais).

### Responder à confirmação

Duas ações novas, só para o **solicitante** (`requesterId` do chamado), só com o chamado `PENDENTE` e dentro do prazo:

- **Resolveu:** `CONFIRMADA`, grava `confirmedAt`, evento `CONFIRMADO`. Sem push.
- **Continua com problema:** o motivo escrito é obrigatório.
  - O chamado volta para `EM_ATENDIMENTO`, com o mesmo responsável, `resolvedAt` nulo e a confirmação limpa.
  - Evento `REABERTO` (`fromStatus` `RESOLVIDO`, `toStatus` `EM_ATENDIMENTO`) com o motivo na nota.
  - Se o responsável estiver inativo, ou não for mais da equipe do chamado, o chamado volta como `NOVO`, sem responsável, e a equipe é avisada.
  - Avisa o responsável por push (ou os técnicos da equipe, se voltou como `NOVO`).
  - O prazo e o ciclo recomeçam na próxima resolução. Não há limite de recusas.
- Ninguém mais responde: nem ADMIN, nem outro funcionário. Quem é solicitante e também resolveu não passa por confirmação.

### Fechamento automático

- Um passo novo em `runScheduledMaintenance`, na mesma rotina de push e fotos, com transação por chamado e `UPDATE` condicional (`PENDENTE`, prazo vencido), para não disputar com o clique do solicitante.
- **Aviso:** 1 dia antes do prazo, um evento de lembrete avisa o solicitante por push, uma vez só.
- **Fechamento:** com o prazo vencido, `AUTOMATICA`, `confirmedAt` preenchido e evento `CONFIRMADO_AUTOMATICO`.
- Como eventos exigem um autor, o autor do evento automático é o responsável do chamado, com a marca "automático" nos metadados. Detalhe de implementação, decisão minha.

### Tela

- **Detalhe do chamado, para o solicitante pendente:** faixa no topo, "O técnico marcou como resolvido. Confira se está funcionando. Se não responder, fecha sozinho em N dias.", com dois botões, "Resolveu" e "Continua com problema". O segundo abre um campo de motivo obrigatório.
- **Detalhe do chamado, para técnico e ADMIN:** o selo "Resolvido, aguardando confirmação" ou "Resolvido, confirmado" ou "Resolvido, fechado automaticamente", e o prazo.
- **Listas e fila:** o mesmo selo curto no lugar de "Resolvido" quando pendente.
- **Linha do tempo:** os eventos novos aparecem com rótulo em português ("Confirmado pelo solicitante", "Solicitante informou que continua com problema", "Fechado automaticamente").
- **Filtros:** o filtro de status continua com os 4 status. Fica a critério de quem constrói acrescentar um filtro "aguardando confirmação" na fila, se for barato.

### Métricas

- **Resolvido continua sendo o clique do técnico.** O tempo até a resolução para em `resolvedAt`. O intervalo de espera pelo solicitante não vira tempo do técnico.
- **Recusa:** limpa `resolvedAt`. O chamado sai de "resolvidos" e volta ao backlog até a próxima resolução, que é a que conta. A primeira resolução continua visível no histórico de eventos.
- **O cálculo de intervalos** em `analytics-query.ts` só lê certos tipos de evento. `REABERTO` precisa entrar na lista, senão um chamado reaberto seria marcado como "indisponível". É o ponto mais delicado do projeto e precisa de teste.
- `docs/metrics.md` ganha a definição desses casos. A contagem "aguardando confirmação" por filial fica para o perfil Gerente.

### Chamados que não entram

- Anteriores à migration, e chamados sem solicitante com conta (atendimento rápido só com nome): ficam com a confirmação nula.
- Solicitante inativo no momento da resolução: nulo.
- Solicitante que se desativa com o chamado `PENDENTE`: continua `PENDENTE` e fecha sozinho no prazo.

### Operação

- A migration não preenche nada e é rápida, mas faz `ALTER TABLE "Ticket"` (trava de tabela por instantes). Rodar em horário calmo, como a das equipes. Antes do app, como sempre.
- O app novo conhece os valores novos de `EventType`, e o app antigo não. Mesmo caminho só para a frente das migrations anteriores.
- O treino (`central_suporte_demo`) recebe a migration, mas só com OK explícito do dono do pedido.

## Fica para quem constrói

- Nome exato dos campos, do enum e dos eventos, e o desenho do CHECK.
- Rótulos e textos de push e de tela, no padrão atual de `labels.ts` e `push-worker.ts`.
- Componentes e ações no padrão de `ticketAction` (Origin, validação de ID por recurso, erros sem stack).
- Se o seletor "aguardando confirmação" entra na fila.
- Testes mínimos:
  - permissão: só o solicitante responde; técnico, ADMIN e outro funcionário recebem erro;
  - recusa sem motivo é rejeitada;
  - recusa e confirmação depois do prazo ou repetidas são rejeitadas;
  - corrida entre o clique e a rotina automática: um só vence, sem evento duplicado;
  - chamado reaberto continua "confiável" nas métricas e volta ao backlog;
  - chamado sem solicitante, antigo ou do próprio resolvedor não fica pendente;
  - responsável inativo ou fora da equipe: volta `NOVO`;
  - Frota: chamado reaberto volta a aceitar correção de veículo;
  - aviso antes do prazo enviado uma vez;
  - e2e do fluxo completo, resolver, recusar, resolver de novo, confirmar.

## Decisões minhas, para o dono do pedido conferir

- Prazo de 3 dias corridos e aviso 1 dia antes.
- Motivo obrigatório na recusa.
- Sem limite de recusas.
- Sem reabertura depois da confirmação.
- Só o solicitante responde; ADMIN não confirma por ele.
- Solicitante que resolve o próprio chamado não passa por confirmação.
- Tempo até a resolução para no clique do técnico.
- Chamados antigos e sem solicitante com conta não ficam pendentes.
- O autor dos eventos automáticos é o responsável do chamado.
