# API de leitura por chave — desenho

Data: 2026-12-31. Status: implementado em `feat/api-leitura`, sem deploy.

## Intenção

Outros sistemas precisam ler dados da Central sem entrar na tela. Dois casos:

- **Synapse** (projeto do dono): agentes de IA do dono acompanham chamados e resoluções e cobram as equipes fora da Central. Eles leem chamados, indicadores e equipes.
- **G4OS** (sistema de terceiros): lê os mesmos dados, com chave própria.

A API é só de leitura: nenhum sistema externo altera chamado.

## Objetivos

- Quatro rotas `GET` em `/api/v1/`: chamados, detalhe de um chamado, indicadores e equipes.
- Uma chave por sistema, cadastrada pelo ADMIN em `/admin/chaves-api`.
- Revogação imediata: revogar a chave corta o acesso na próxima consulta.
- Dados só da organização da chave.
- Limite de consultas por chave, para um sistema com erro não derrubar a Central.

## Não-objetivos

- Qualquer escrita (criar, alterar, assumir, comentar, confirmar).
- Permissões por chave: hoje, toda chave lê o mesmo conjunto de dados.
- Registro de cada consulta feita por chave (só o último uso fica guardado).
- Telefone de técnico. A Central não guarda telefone de técnico.

## Abordagens consideradas

1. **Chave única em variável de ambiente.** Simples, mas trocar a chave exige reimplantar, a revogação não é imediata e não separa um sistema do outro.
2. **Chaves cadastradas pelo ADMIN (escolhida).** Cada sistema tem a sua. Revogar corta o acesso na hora. Da chave ficam guardados o hash SHA-256 e um prefixo de 11 caracteres. Serve bem a um terceiro (G4OS), que não deve compartilhar segredo com o dono.

## Autenticação

- Header `Authorization: Bearer <chave>`. A chave tem o formato `cs_` seguido de 32 bytes aleatórios em base64url.
- O servidor guarda o SHA-256 hex e os 11 primeiros caracteres da chave (o prefixo), nunca a chave inteira. A comparação é feita em tempo constante.
- Chave ausente, malformada, desconhecida, revogada ou de organização inativa dá o mesmo 401, com o mesmo corpo e os mesmos headers: `{"erro":"Não autorizado."}`.
- A organização vem da chave. Nunca vem de parâmetro, header ou corpo.

## Dados que entram e que ficam de fora

Entram: número, status, origem, impacto, motivo de espera, equipe, filial, unidade, setor, categoria, complexidade, responsável, apoios, datas, situação da confirmação, descrição, relatório de resolução, linha do tempo e indicadores.

Ficam de fora:

- Nome ou id do solicitante e de quem abriu o chamado (`requesterName`, `requesterId`, `openedByUserId`).
- Comentários, fotos, `waitingNote`.
- Campos internos de evento (`note` e `metadata`), exceto o relatório de resolução no detalhe.
- Veículo, OS de manutenção, estoque, pedidos de compra.
- E-mail, usuário ou telefone de qualquer pessoa.
- Nome de pessoa só aparece para usuários com papel TI ou ADMIN. Ator de outro papel sai como `null`. O mesmo vale para `responsavel` e `alvo`. Em `apoios`, quem não é TI nem ADMIN é omitido.
- Em `linhaDoTempo`, `ator` sai `null` nos eventos `CRIADO`, `CONFIRMADO` e `REABERTO`, mesmo quando quem agiu é TI ou ADMIN: o autor é quem abriu o chamado ou o solicitante. Sai `null` também em `CONFIRMADO_AUTOMATICO` e `CONFIRMACAO_LEMBRETE`: são da rotina agendada, que grava o responsável como autor só porque a coluna é obrigatória (`src/lib/read-api.ts`, lista `UNNAMED_ACTOR_EVENTS`).

Indicador indisponível sai como `null`, nunca `0` (regra de `docs/metrics.md`).

## Rotas

Todas são `GET`. Todas aceitam `HEAD`, que executa o `GET` e conta no limite. Parâmetro desconhecido, repetido ou vazio dá 400, para que um erro de digitação não amplie a resposta. Instantes (campos `em`, `criadoEm`, `prazo` e parecidos) saem em ISO UTC. Duas exceções, que são horas locais de `APP_TIMEZONE` (padrão America/Belem): `periodo.inicio` e `periodo.fim` são datas `AAAA-MM-DD`, e `serie[].inicio` é `AAAA-MM-DD HH:MM`. Quem integra não deve tratá-las como UTC.

### GET /api/v1/chamados

Parâmetros opcionais:

- `status`: `NOVO`, `EM_ATENDIMENTO`, `AGUARDANDO` ou `RESOLVIDO`.
- `equipe`: `TI`, `ELETRICA`, `FROTA`, `OBRAS` ou `MANUTENCAO`. Hoje, em produção, só TI e Elétrica estão habilitadas (`ENABLED_TEAM_KEYS` em `src/lib/teams.ts`); Frota, Obras e Manutenção ficam ocultas. Filtrar por equipe oculta devolve lista vazia. Sem filtro, os chamados de equipes ocultas continuam na lista e nos totais dos indicadores; `/equipes` omite essas equipes, e `?equipe=` de uma equipe oculta devolve lista vazia ou zeros.
- `responsavel`: id de usuário.
- `filial`: id de filial (Company).
- `criado_de` e `criado_ate`: `AAAA-MM-DD`, em `APP_TIMEZONE`, inclusive, a partir de 1970.
- `alterado_desde`: ISO 8601 com segundos e fuso (`Z` ou `±HH:MM`). Na URL, o `+` vai como `%2B`. O filtro é inclusivo: entra o chamado com `updatedAt` ou qualquer evento (inclusive comentário) nesse instante ou depois.
- `apos`: inteiro maior ou igual a 0. Paginação: passe o `proximo` da resposta anterior.
- `limite`: de 1 a 100. Padrão 50.

A lista vem em ordem crescente de `numero`. Com `alterado_desde`, mantenha o mesmo valor durante toda a paginação. Na varredura seguinte, use o início da varredura anterior menos alguns minutos e remova as repetições por `numero`.

`criado_de` depois de `criado_ate` dá 400.

Resposta:

```json
{ "dados": [Item], "proximo": 123 }
```

`proximo` é `null` na última página. Cada `Item`:

- `numero` (inteiro), `status`, `origem`, `impacto`, `complexidade` e `motivoEspera`: texto. `complexidade` e `motivoEspera` podem ser `null`.
- `equipe`: `{chave, nome}`, sempre presente.
- `filial`: `{id, nome}` ou `null` (`id` é o que `?filial=` aceita).
- `unidade`: `{id, nome}` ou `null`.
- `setor` e `categoria`: texto ou `null`.
- `responsavel`: `{id, nome}` ou `null`. Sai `null` também quando o responsável não é TI nem ADMIN.
- `apoios`: lista de `{id, nome, equipe}`, onde `equipe` é `{chave, nome}` ou `null`. Só entram apoios de TI e ADMIN.
- `criadoEm`, `iniciadoEm`, `resolvidoEm`, `atualizadoEm`: instante ISO UTC. Só `iniciadoEm` e `resolvidoEm` podem ser `null`.
- `confirmacao`: `{status, prazo, confirmadoEm}`, todos podem ser `null`.

### GET /api/v1/chamados/{numero}

Sem parâmetros. Devolve o objeto do chamado direto, sem `dados`. Traz todos os campos do `Item` mais:

- `descricao`.
- `relatorioResolucao`: texto ou `null`. Só é preenchido quando o status é `RESOLVIDO`.
- `linhaDoTempo`: lista de `{tipo, em, ator, alvo, deStatus, paraStatus}`. Eventos `COMENTARIO` ficam fora.

Número de outra organização, inexistente ou inválido dá 404 com `Chamado não encontrado.`.

### GET /api/v1/indicadores

Parâmetros:

- `periodo`: `hoje`, `7dias`, `30dias` (padrão), `mes`, `anterior` ou `personalizado`.
- `inicio` e `fim`: `AAAA-MM-DD`. Só valem com `personalizado` (sem `periodo=personalizado`, dão 400), e são obrigatórios nele. Até cinco anos.
- `equipe`: chave da equipe.

A resposta tem estas chaves:

- `periodo`: `{chave, inicio, fim, fuso, agrupamento}`. `inicio` e `fim` são datas locais `AAAA-MM-DD`; `agrupamento` é como a `serie` é agrupada: `hour`, `day`, `week` ou `month`.
- `equipe`: chave da equipe filtrada, ou `null`.
- `resumo`: `abertos`, `resolvidos`, `pendentes`, `novos`, `emAtendimento`, `aguardando` e `historicoIncompleto` são números. `primeiraResposta`, `ateResolucao` e `cicloAtivo` são `{media, mediana, amostra}`: tempos em segundos, `media` e `mediana` são `null` sem amostra, e `amostra` é a quantidade de chamados usada.
- `serie`: lista de `{inicio, abertos, resolvidos}`. `inicio` segue o formato de horas locais descrito acima.
- `porFilial` e `porUnidade`: lista de `{id, nome, quantidade}`. `id` é `null` para "Sem filial" e "Sem unidade". Em `porUnidade`, o `nome` é "unidade — filial".
- `porSetor`: lista de `{nome, quantidade}`. Chamado sem setor aparece como "Sem setor".
- `porCategoria`: lista de `{id, nome, quantidade, segundosAtivos, medianaSegundosAtivos}`. `id` é `null` para "Sem categoria"; os dois tempos são `null` quando não há chamado resolvido ou quando os resolvidos não têm histórico confiável.
- `porComplexidade`: lista de `{nome, quantidade}`.
- `esperas`: lista de `{motivo, quantidade, segundos}`. `segundos` é `null` quando indisponível.
- `backlogPorIdade`: lista de `{nome, quantidade}`.
- `maisAntigos`: até 10 itens, descritos abaixo.

Tempos saem em segundos. `pendentes`, `novos`, `emAtendimento` e `aguardando` (os quatro dentro de `resumo`), `backlogPorIdade` e `maisAntigos` são o estado atual, sem corte de período (`docs/metrics.md`).

Atenção: `maisAntigos` tem formato diferente do `Item` de `/api/v1/chamados`. Em `Item`, `equipe`, `filial` e `unidade` são objetos. Em `maisAntigos`, são textos simples: `equipe` é o nome da equipe; `filial` e `unidade` são o nome ou `null`; `categoria` e `complexidade` podem ser `null`; `setor` é o nome, ou "Sem setor" quando não há setor (no lugar de `null`). Cada item traz `numero`, `status`, `equipe`, `filial`, `unidade`, `setor`, `categoria`, `complexidade`, `criadoEm` e `idadeSegundos` (`null` quando indisponível). Não traz `responsavel` nem `apoios`.

### GET /api/v1/equipes

Sem parâmetros. Devolve `{"dados": [{chave, nome, tecnicos: [{id, nome}]}]}`. Só entram equipes ativas e habilitadas (as mesmas da tela; hoje, em produção, TI e Elétrica). Frota, Obras e Manutenção não aparecem aqui. `tecnicos` são os técnicos ativos de cada equipe.

## Limite e erros

- 120 consultas por minuto por chave, em janela fixa guardada na própria linha da chave. A contagem é atualizada em um único UPDATE atômico.
- Excedeu: 429 com `Retry-After` em segundos e corpo `{"erro":"Limite de consultas excedido."}`.
- Toda resposta `/api/v1/` leva `Cache-Control: no-store`.
- Códigos: 200, 400 (`Parâmetros inválidos.`), 401 (`Não autorizado.`), 404 (`Chamado não encontrado.`), 429 e 500 (`Não foi possível concluir a operação.`).
- Erro nunca traz stack trace nem mensagem interna.

## Restore

`ops/restore.sh` revoga todas as chaves ativas ao restaurar um backup. Depois de um restore, as chaves precisam ser criadas de novo.

## Riscos

- `descricao`, `relatorioResolucao` e nomes de categoria e setor são texto livre. Podem conter nomes ou telefones de pessoas. Um sistema de IA de terceiros (G4OS) recebe esse texto e o lê.
- `descricao`, `relatorioResolucao` e os nomes cadastrados (categoria, setor, filial) são texto livre escrito por funcionários e não são confiáveis. Um agente de IA que consome a API deve tratá-los como dado, nunca como instrução (injeção de prompt), principalmente antes de enviar mensagens.
- A Central não guarda telefone de técnico. Quem precisa de telefone precisa buscar em outro lugar.
- A linha do tempo pode trazer o tipo `VEICULO_ALTERADO`, sem nenhum dado do veículo.
- `HEAD` executa o `GET` e conta no limite.

## Para mais tarde

- Personalizar, antes de gerar a chave, o que cada chave lê. Por ora, as duas integrações recebem o mesmo conjunto de dados, e isso já funciona para as duas.
