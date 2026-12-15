# Métricas gerenciais — definições da versão 1.1

Esta documentação é o contrato dos números da aplicação. Não há score, ranking, cronômetro individual ou estimativa automática de esforço. Todos os tempos são **corridos**, incluem noites/finais de semana e são agregados no PostgreSQL.

## Fontes e instante de consulta

`Ticket` contém o estado atual; `TicketEvent` fornece a sequência de transições, atribuições e apoios. A sequência monotônica do evento desempata horários iguais. Cada consulta recebe um único instante `agora`, usado para encerrar intervalos ainda abertos. O dashboard é uma única consulta SQL; a página da equipe também agrega de uma vez, sem uma consulta por técnico. O detalhe usa duas consultas agregadas, independentemente do tamanho do histórico.

Histórico inconsistente ou incompleto não vira zero: se faltar criação, atribuição inicial, continuidade dos estados ou evento final coerente com o estado atual, o tempo de espera e o ativo ficam indisponíveis (`—`, campo vazio no CSV). O dashboard sinaliza quantos chamados das coortes de abertura/resolução não têm essa evidência. Tempo até resolução pode continuar disponível pelos timestamps estruturados. Primeira resposta só existe se houver ASSUMIDO válido, não é inferida de comentários ou do campo `updatedAt`.

O estado RESOLVIDO não inicia um intervalo operacional. Em registros da V1, o evento de resolução podia ser persistido alguns milissegundos depois de `resolvedAt`; esse atraso de registro não torna o histórico inválido. O intervalo anterior encerra em `resolvedAt`, sem reescrever dados antigos. Novas criações, atribuições iniciais e mudanças de status usam o mesmo instante no estado e no evento.

## Fuso horário

O PostgreSQL mantém os timestamps em UTC. `APP_TIMEZONE` é a única configuração de fuso; o padrão é **America/Belem**. A V1 usava America/Sao_Paulo diretamente em dois pontos; esses usos foram centralizados. Nenhuma data armazenada foi reescrita. Para preservar a convenção anterior de exibição, configure `APP_TIMEZONE=America/Sao_Paulo`.

`Hoje` começa à meia-noite civil do fuso configurado e termina à meia-noite seguinte, exclusiva. Em Belém, 17/09/2026 corresponde a `[2026-09-17T03:00Z, 2026-09-18T03:00Z)`. Não se usa a data UTC como se fosse a data local. CSV indica explicitamente UTC em suas colunas de data.

- Últimos 7/30 dias: hoje e os 6/29 dias civis anteriores.
- Este mês: primeiro dia do mês local até hoje, inclusive.
- Mês anterior: mês civil anterior completo.
- Personalizado: datas inicial/final inclusivas na interface; convertido a intervalo UTC `[início, dia seguinte ao fim)`.
- Intervalos personalizados têm limite de cinco anos por consulta. Não há truncamento silencioso de datas.

## Período, filtros e coortes

Setor, categoria, complexidade, status e técnico podem ser combinados. Setor é o setor armazenado na abertura do chamado, mesmo que o usuário mude depois. Categoria/complexidade/status refletem a **classificação e estado atuais**, inclusive quando se consulta um período passado; não são uma reconstrução da classificação que vigorava na data selecionada. Nomes de categorias e pessoas são os nomes atuais dos cadastros preservados.

No panorama e CSV, técnico significa **responsável atual/final**. Chamados apenas apoiados não entram neste filtro. A página da equipe e o detalhe têm regras de participação explícitas abaixo.

| Indicador                                          | Conjunto usado                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Abertos no período                                 | `createdAt` dentro do intervalo                                                             |
| Resolvidos no período                              | `resolvedAt` dentro do intervalo, independentemente de quando abriu                         |
| Demanda por setor/categoria/complexidade           | Chamados abertos no período                                                                 |
| Tempo até primeira resposta                        | Abertos no período que possuem ASSUMIDO válido                                              |
| Tempo total até resolução / ativo de ciclo         | Resolvidos no período, com dados válidos para cada métrica                                  |
| Motivos de espera                                  | Intervalos AGUARDANDO que intersectam o período; duração recortada à interseção             |
| Backlog, novos, em atendimento, aguardando e idade | Estado atual de todos os pendentes, **sem corte de período**, respeitando os demais filtros |
| CSV                                                | União dos abertos OU resolvidos no período, uma linha por chamado                           |

Assim, um chamado de agosto resolvido em setembro aparece nas resoluções de setembro, mas não na demanda criada em setembro. Um chamado de agosto ainda aberto continua no backlog mesmo filtrando “Hoje”. O filtro de status é atual: selecionar RESOLVIDO zera o backlog por definição. A interface identifica estes recortes para evitar confusão.

O relatório modular (`/gestor/relatorios/pdf`) usa estas mesmas coortes: tempo para assumir pelos abertos no período; resolução pelos resolvidos no período; esperas recortadas ao período; pendências sem corte de período. Histórico insuficiente aparece como `—`, nunca como zero.

## Tempos

### Até primeira resposta

`primeiro evento ASSUMIDO.createdAt - Ticket.createdAt`, desde que não negativo. ASSUMIDO representa assumir da fila ou iniciar um atendimento rápido. Criar categoria, classificar, comentar ou transferir não redefinem a primeira resposta. No atendimento rápido, CRIADO e ASSUMIDO são gravados juntos; normalmente o resultado é zero ou próximo de zero.

### Total até resolução

`Ticket.resolvedAt - Ticket.createdAt`. Inclui espera inicial na fila, atendimento e todas as esperas. Só há valor para chamados resolvidos com timestamps válidos. **Não representa tempo gasto pelo TI.**

### Aguardando

Para cada transição para AGUARDANDO, o intervalo vai do horário do evento até a próxima transição de estado (retomada ou resolução). Se ainda aguardando, vai até `agora`. Somam-se todos os intervalos, incluindo retornos ao mesmo motivo. Motivo é o registrado no evento de entrada, não o motivo atual do chamado.

- CSV: espera acumulada do ciclo inteiro até resolução ou `agora`.
- Gráfico de motivos: cada intervalo é recortado ao período selecionado e a `agora`.
- Quantidade por motivo: chamados distintos com espera que intersecta o período, não número de eventos. Um mesmo chamado pode aparecer em mais de um motivo; os percentuais representam participações por motivo e não uma partição exclusiva do total de chamados.

### Tempo ativo de ciclo

Soma das durações dos intervalos em **EM_ATENDIMENTO**, entre a entrada nesse estado e a próxima transição. Exclui o estado NOVO e todos os intervalos AGUARDANDO. Intervalo ainda em atendimento termina em `agora`; a mediana principal do dashboard usa somente resolvidos, enquanto o CSV também mostra o acumulado de chamados abertos.

É tempo decorrido do fluxo. Pode incluir pausas não registradas, noites e atividades simultâneas. **Não é apontamento de horas, jornada, tempo de digitação, tempo individual ou esforço efetivo.** A soma de ciclos em categorias pode exceder as horas do calendário porque vários chamados ocorrem em paralelo.

### Estatísticas

Média aritmética e mediana usam os valores válidos da coorte, ignorando indisponíveis, com tamanho da amostra exibido. Zero é um valor válido; ausência de amostra aparece como `—`. Mediana usa `percentile_cont(0.5)` do PostgreSQL: com quantidade par, interpola os dois valores centrais. Não arredondamos antes da agregação; apenas a exibição converte segundos em minutos, horas ou dias.

A demanda por categoria mostra volume aberto no período e acumulado/mediana de ciclo ativo **dos chamados dessa coorte que já foram resolvidos**. Isso ajuda a localizar categorias com ciclos longos sem inventar horas de esforço.

## Transferências e equipe

A tabela é ordenada alfabeticamente. Técnicos TI ativos aparecem mesmo sem movimento. Técnicos desativados, antigos técnicos que mudaram de perfil e administradores que atuaram operacionalmente aparecem se houver participação no período ou carteira atual/resolução relevante. Não se apagam referências históricas.

- **Participou como principal no período:** chamado distinto cujo intervalo de responsabilidade intersectou o período. Começa em ASSUMIDO/RESPONSAVEL_ALTERADO para aquela pessoa; termina na próxima transferência, resolução ou `agora`. Atribuição instantânea dentro do período também conta.
- **Resolveu como responsável final:** resolução no período e `Ticket.assigneeId` igual à pessoa. Chamados resolvidos não podem ser transferidos na aplicação atual; portanto o campo preserva o responsável final. O ator do evento pode ser um ADMIN, mas o crédito da carteira continua no responsável final.
- **Backlog / em atendimento / aguardando:** estado atual e responsável atual. Apoio não aumenta a carteira principal.
- **Apoios no período:** chamado distinto com intervalo iniciado em APOIO_ADICIONADO e encerrado em APOIO_REMOVIDO, resolução ou `agora` que intersecte o período. Remover apoio ou promover apoio a principal não apaga a participação histórica. Repetidas entradas no mesmo chamado contam uma participação por pessoa/período.
- **Complexidade como principal:** classificação atual dos chamados em que teve participação principal no período.
- **Medianas individuais da carteira:** a primeira resposta usa abertos no período atualmente/finalmente atribuídos à pessoa; total e ativo usam resolvidos no período como responsável final. São durações **integrais do chamado**, incluindo etapas com outros técnicos. Não se apresentam como velocidade individual do técnico.
- **Detalhe do técnico:** distribuições e tabela usam a união de participações principais e apoios que intersectam o período. Uma linha por chamado, com os dois papéis se ambos ocorreram. Por isso o total de participações não precisa coincidir com o total das coortes das medianas.

Uma transferência permite duas participações principais no mesmo ciclo, mas apenas uma resolução final. Somar participações de toda a equipe não equivale a contar chamados únicos. Não atribuímos o tempo completo como horas trabalhadas por cada pessoa.

## Backlog e idade

Idade = `agora - createdAt`, em tempo corrido. Faixas usam dias completos: `<1`, `[1,4)`, `[4,8)`, `[8,16)` e `>=16` dias. A última aparece como “Mais de 15 dias”. Mostramos dez pendências mais antigas; a fila operacional continua paginada e filtrável. Não se calcula SLA ou atraso contratual.

## Exportação

Somente ADMIN/GESTOR. A autorização é validada no servidor. O CSV respeita os filtros do panorama, usa UTF-8 com BOM, separador `;`, aspas escapadas e proteção contra células interpretadas como fórmulas. Timestamps em UTC e durações em segundos; indisponíveis ficam vazias. Não há linhas duplicadas quando um chamado abriu e resolveu no mesmo período.

Leitura em lotes de 500, por número sequencial, dentro de uma transação repeatable-read para snapshot consistente. A conexão é liberada ao encerrar/cancelar; timeout de dois minutos, sem corte silencioso de registros. Se o intervalo for grande demais, a exportação é interrompida e deve ser refeita com período menor. Categorias inativas e “Sem categoria” permanecem visíveis.

## Indicadores deliberadamente ausentes

Não calculamos horas individuais trabalhadas, utilização percentual, custo, SLA, score de complexidade, eficiência pessoal, ranking nem “melhor/pior técnico”. Não há dados de jornada, dedicação exclusiva ou metas de capacidade que sustentem esses números. Sobrecarga é investigada pela combinação de backlog, espera, complexidade e contexto, sem rótulo automático.

Não reconstruímos a classificação antiga por período. A reabertura por recusa do solicitante é tratada em “Confirmação e reabertura”, abaixo.

## Organização, filial, unidade e solicitantes — V1.2

Todas as consultas e exportações são limitadas à organização do ator autenticado. Nenhum filtro recebido pode ampliar esse escopo. As definições de tempos, coortes, transferências e apoios anteriores permanecem iguais.

Os filtros **Filial (Company)** e **Unidade (Unit)** são combinados com os filtros existentes. Ao escolher Company, o seletor de Unit mostra somente suas unidades. Company sem Unit continua tendo volume, tempos, backlog, categorias e complexidades normalmente. Não exibimos o gráfico de unidades quando a organização não possui nenhuma Unit.

“Chamados por filial” e “Chamados por unidade” usam os **abertos no período**, com quantidade e percentual. Chamados históricos com Company nula entram em **Sem filial**; Unit nula entra em **Sem unidade**. Solicitantes informados manualmente não são excluídos: o JOIN de usuário solicitante e setor é opcional. Setor desconhecido aparece como **Sem setor**, nunca como TI por inferência.

A comparação de filiais mostra abertos no período, resolvidos no período, backlog atual, medianas total/ativa dos resolvidos e categoria mais frequente entre abertos. Empates de categoria são resolvidos por nome; não representam qualidade. As Companies são listadas por volume e nome, sem pontuação. A visão detalhada conserva os filtros ao navegar Company → Unit → categoria → chamados. A consulta paginada utiliza abertos OU resolvidos no período; o link de backlog consulta todos os pendentes atuais, identificado no título.

CSV conserva o recorte de abertos OU resolvidos no período, inclusive quando acessado da consulta de pendências (botão “Exportar período CSV”). Inclui filial, CNPJ normalizado, unidade, registrador, nome atual do solicitante cadastrado, nome manual quando aplicável e **Solicitante**, o snapshot amigável preservado na abertura. Campos sem informação ficam vazios; Company ausente é “Sem filial”. A proteção contra fórmulas abrange todas as colunas.

Nomes de Company/Unit vêm dos cadastros atuais; localização do Ticket pode ser corrigida por TI/ADMIN com evento. Não reconstruímos retroativamente a localização antes de cada correção. O snapshot do solicitante usa o nome na abertura (ou na migração para registros antigos). Dados sem conta têm o mesmo peso operacional dos demais chamados; não existe relatório individual de colaboradores sem acesso.

## Equipes — V1.3

O sistema tem quatro equipes técnicas (TI, Elétrica, Frota e Obras). Cada chamado pertence a uma equipe e o CSV traz a coluna **Equipe**, logo depois do número.

- **Filtro de equipe** (parâmetro `team`): usa a **equipe atual do chamado**, combinado com os demais filtros e sempre limitado à organização do ator. Vale para panorama, filiais, consulta de chamados, tela Equipe e CSV.
- **Mover de equipe** devolve o chamado a NOVO, sem responsável, e registra `EQUIPE_ALTERADA` com o status anterior e NOVO. O intervalo anterior à mudança continua no histórico do chamado, portanto tempos de espera e ativo permanecem disponíveis. Apoios são mantidos.
- **Primeira resposta** é o primeiro ASSUMIDO do chamado, seja qual for a equipe de quem assumiu; mover o chamado não a redefine.
- **Tela Equipe:** o filtro recorta os **chamados**, não as pessoas. Aparecem os técnicos ativos da equipe filtrada e quem tem participação (principal, apoio ou carteira) nos chamados filtrados, inclusive técnicos de outra equipe que apoiaram. Sem filtro, vale a regra anterior.
- **Histórico:** quem mudou de equipe segue a equipe de cada chamado; a atual do cadastro não reescreve chamados antigos. A participação principal da pessoa que tinha o chamado termina na mudança de equipe (evento `EQUIPE_ALTERADA`): o chamado volta sem responsável e não conta como responsabilidade dela nos períodos seguintes, mas o período da mudança continua contando.

## Estoque

O estoque é único por organização. As três coortes são independentes:

- **Consumo:** soma de usos em chamado e fora de chamado no período, excluindo movimentos com estorno (mesmo quando o estorno ocorre depois do período). Agrupa pela equipe do item registrada no movimento; o filtro de equipe de quem usou usa o snapshot `actorTeamId`. Entradas e ajustes de contagem não são consumo.
- **Usos fora de chamado:** movimentos no período, incluindo os estornados, pelo estado atual da conferência (última sequência); os totais por estado não dependem da paginação. O histórico permanece quando a foto expira.
- **Ferramentas fora do lugar:** ferramentas ativas atualmente com alguém, pela equipe atual do item, em ordem da retirada mais antiga. O tempo corrido usa um único instante de consulta. Período e equipe de quem usou não restringem esta coorte atual.

CSV exporta todos os movimentos do período e seus snapshots de equipe, em transação repeatable-read e páginas de 500, com proteção contra fórmulas. O PDF usa os mesmos filtros e consultas, com limite explícito de 2.000 linhas por tabela e indicação de usar o CSV quando houver corte.

## Veículos

Telas `/gestor/veiculos` (lista) e `/gestor/veiculos/[id]` (histórico), só para ADMIN e GESTOR e sempre limitadas à organização do ator. Implementação: `src/lib/vehicle-analytics.ts`, com uma única consulta agrupada no PostgreSQL (veículo com `LEFT JOIN` nos chamados), sem consulta por veículo.

- **Chamados no período:** contados pela **data de abertura** (`createdAt` em `[início, fim)`), não pela resolução.
- **Veículo atual:** o chamado conta para o veículo que ele tem **agora** (`Ticket.vehicleId`). Se a placa for corrigida de A para B, o chamado deixa A e passa a contar em B, em todos os períodos; a troca fica no histórico do próprio chamado.
- **Filtro de filial:** usa a filial **do veículo** (`Vehicle.companyId`), não a do chamado; `company=none` traz os veículos sem filial.
- **Situação:** `ativos` (padrão), `inativos` ou `todos`. Outro valor é filtro inválido.
- **Abertos agora:** chamados com status diferente de RESOLVIDO no momento da consulta, sem corte de período.
- **Tempo total:** `resolvedAt − createdAt` em minutos, só para resolvidos; chamado aberto aparece como "—", nunca zero.
- **Histórico:** número, abertura, categoria, situação, responsável final e tempo total, do mais recente ao mais antigo. Não traz descrição, solicitante, comentários nem fotos. Só o ADMIN tem link para o chamado; o GESTOR vê o número como texto, porque não acessa o detalhe operacional.
- Ordem da lista: chamados no período (maior primeiro), depois código. 50 linhas por página.

## Confirmação e reabertura

Resolver um chamado de solicitante FUNCIONARIO ativo o deixa `RESOLVIDO` com confirmação `PENDENTE`; o solicitante confirma ou recusa. A recusa registra um evento `REABERTO` (de RESOLVIDO para EM_ATENDIMENTO ou NOVO) e o chamado pode ser resolvido de novo, em ciclos múltiplos.

- **A resolução que conta é a última.** A recusa limpa `resolvedAt`; o chamado deixa de ser resolvido no período e a resolução só passa a existir quando for resolvido outra vez. A segunda resolução conta uma única vez, no período do segundo `resolvedAt`, creditada ao responsável final, e o tempo total até resolução usa esse segundo `resolvedAt`.
- **Backlog:** o chamado recusado volta ao backlog atual (EM_ATENDIMENTO se o responsável continua apto, NOVO sem responsável caso contrário). O responsável anterior de um chamado devolvido a NOVO não é principal atual e não tem carteira nele; a participação histórica no período continua contando.
- **Tempos continuam disponíveis.** `REABERTO` é uma transição de estado reconhecida no encadeamento do histórico (a lista de transições e os intervalos de responsabilidade), logo o chamado reaberto não vira “histórico insuficiente”.
- **O intervalo de espera pelo solicitante não é tempo do técnico.** O estado RESOLVIDO não inicia intervalo operacional: o tempo ativo é a soma dos trechos em atendimento antes da recusa e depois dela, sem o período entre a resolução e a recusa; esse período também não é espera (AGUARDANDO).
- **A participação principal termina na resolução.** O intervalo do responsável encerra no evento RESOLVIDO; a espera pelo solicitante não conta como participação, e uma recusa que mantém o responsável abre um novo intervalo a partir do evento REABERTO. Período inteiramente dentro dessa espera não conta o chamado como principal.
- **Chamado PENDENTE conta como resolvido:** está `RESOLVIDO`, entra nas resoluções do período e fora do backlog, sem esperar a confirmação.
- **Recusa que devolve NOVO limpa `startedAt`**, exigência do CHECK `assignment_matches_status` (o mesmo caso da mudança de equipe). A primeira resposta continua sendo o primeiro evento ASSUMIDO, portanto não é afetada.
- A contagem “aguardando confirmação” por filial fica para o perfil Gerente.
