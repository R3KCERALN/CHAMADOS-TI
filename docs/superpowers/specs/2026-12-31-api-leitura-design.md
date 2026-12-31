# API de leitura por chave — desenho

Data: 2026-12-31. Status: implementado em `feat/api-leitura`, sem deploy.

## Intenção

Outros sistemas precisam ler dados da Central sem entrar na tela. Dois casos:

- **Synapse** (projeto do dono): agentes de IA do dono acompanham chamados e resoluções e cobram as equipes fora da Central. Eles leem chamados, indicadores e equipes.
- **G4OS** (sistema de terceiros): lê os mesmos dados, com chave própria.

Como a leitura é só de dados, nenhum sistema externo altera chamado.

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
2. **Chaves cadastradas pelo ADMIN (escolhida).** Cada sistema tem a sua. Revogar corta o acesso na hora. Só o hash SHA-256 da chave fica guardado. Serve bem a um terceiro (G4OS), que não deve compartilhar segredo com o dono.

## Autenticação

- Header `Authorization: Bearer <chave>`. A chave tem o formato `cs_` seguido de 32 bytes aleatórios em base64url.
- O servidor guarda só o SHA-256 hex da chave. A comparação é feita em tempo constante.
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
- Nome de pessoa só aparece para usuários com papel TI ou ADMIN. Ator de outro papel sai como `null`.

Indicador indisponível sai como `null`, nunca `0` (regra de `docs/metrics.md`).

## Rotas

Todas são `GET`. Todas aceitam `HEAD`, que executa o `GET` e conta no limite. Parâmetro desconhecido, repetido ou vazio dá 400, para que um erro de digitação não amplie a resposta. Datas e instantes saem em ISO UTC.

### GET /api/v1/chamados

Parâmetros opcionais:

- `status`: `NOVO`, `EM_ATENDIMENTO`, `AGUARDANDO` ou `RESOLVIDO`.
- `equipe`: `TI`, `ELETRICA`, `FROTA`, `OBRAS` ou `MANUTENCAO`. Equipe oculta devolve lista vazia.
- `responsavel`: id de usuário.
- `filial`: id de filial (Company).
- `criado_de` e `criado_ate`: `AAAA-MM-DD`, em `APP_TIMEZONE`, inclusive, a partir de 1970.
- `alterado_desde`: ISO 8601 com segundos e fuso (`Z` ou `±HH:MM`). Na URL, o `+` vai como `%2B`.
- `apos`: inteiro maior ou igual a 0. Paginação: passe o `proximo` da resposta anterior.
- `limite`: de 1 a 100. Padrão 50.

Resposta:

```json
{ "dados": [Item], "proximo": 123 }
```

`proximo` é `null` na última página. Cada `Item` tem `numero`, `status`, `origem`, `impacto`, `motivoEspera`, `equipe` (`{chave, nome}`), `filial`, `unidade`, `setor`, `categoria`, `complexidade`, `responsavel` (`{id, nome}` ou `null`), `apoios` (`[{id, nome, equipe}]`), `criadoEm`, `iniciadoEm`, `resolvidoEm`, `atualizadoEm` e `confirmacao` (`{status, prazo, confirmadoEm}`).

### GET /api/v1/chamados/{numero}

Sem parâmetros. Devolve o objeto do chamado direto, sem `dados`. Traz todos os campos do `Item` mais:

- `descricao`.
- `relatorioResolucao`: texto ou `null`.
- `linhaDoTempo`: lista de `{tipo, em, ator, alvo, deStatus, paraStatus}`. Eventos `COMENTARIO` ficam fora.

Número de outra organização, inexistente ou inválido dá 404 com `Chamado não encontrado.`.

### GET /api/v1/indicadores

Parâmetros:

- `periodo`: `hoje`, `7dias`, `30dias` (padrão), `mes`, `anterior` ou `personalizado`.
- `inicio` e `fim`: `AAAA-MM-DD`. Só valem com `personalizado`, e são obrigatórios nele. Até cinco anos.
- `equipe`: chave da equipe.

A resposta traz `periodo`, `equipe`, `resumo`, `serie`, `porFilial`, `porUnidade`, `porSetor`, `porCategoria`, `porComplexidade`, `esperas`, `backlogPorIdade` e `maisAntigos`. Tempos saem em segundos. `pendentes`, `backlogPorIdade` e `maisAntigos` são o estado atual, sem corte de período (`docs/metrics.md`). `maisAntigos` tem até 10 itens.

Atenção: o formato de `maisAntigos` é diferente do `Item` de `/api/v1/chamados`. Cada item traz `numero`, `status`, `equipe` (nome, como texto), `filial` (nome ou `null`), `unidade` (nome ou `null`), `setor` (nome, ou "Sem setor" quando não há setor, no lugar de `null`), `categoria`, `complexidade`, `criadoEm` e `idadeSegundos`. Não traz `responsavel` nem `apoios`.

### GET /api/v1/equipes

Sem parâmetros. Devolve `{"dados": [{chave, nome, tecnicos: [{id, nome}]}]}`, com as equipes da organização e os técnicos ativos de cada uma.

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
- A Central não guarda telefone de técnico. Quem precisa de telefone precisa buscar em outro lugar.
- A linha do tempo pode trazer o tipo `VEICULO_ALTERADO`, sem nenhum dado do veículo.
- `HEAD` executa o `GET` e conta no limite.

## Para mais tarde

- Personalizar, antes de gerar a chave, o que cada chave lê. Por ora, as duas integrações recebem o mesmo conjunto de dados, e isso já funciona para as duas.
