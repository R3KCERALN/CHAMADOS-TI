# Relatórios modulares de chamados — design

Data: 2026-12-15. Branch de trabalho: a partir de `origin/main` (52511c0, inclui PR #5 e #6). Aprovado em 2026-12-15 e implementado (plano: `docs/superpowers/plans/2026-12-15-relatorios-modulares.md`).

## Intenção e motivo

Hoje o Gestor e o Administrador têm PDFs fixos por tela e um CSV de período. O dono quer **emitir um relatório sob medida**: marca, em caixas agrupadas por categoria, as informações que quer, escolhe o período (inclusive personalizado) e recebe um PDF com o **mesmo visual do modelo salvo** em `docs/modelos/relatorio-chamados/` (`exemplo.pdf`): resumo com indicadores, cartões por técnico, esperas, detalhe por área e técnico, cores por equipe e seções bem separadas. Tem que ser fácil de ler.

## Estado atual (levantado no código)

- `src/lib/management-pdf.ts` monta 7 PDFs por tela (`pdfScreens`); `src/lib/pdf-report.ts` os renderiza com pdfkit (tabelas simples, sem cartões nem barras).
- `src/app/gestor/relatorio/route.ts`: GET, ADMIN/GESTOR, `managementAccess`, filtros de `analyticsFilters`.
- `src/app/gestor/exportar/route.ts`: CSV em streaming, `RepeatableRead`.
- `src/lib/period.ts` (`resolvePeriod`): hoje, 7 e 30 dias, este mês, mês anterior e personalizado, com limite de 5 anos e fuso `APP_TIMEZONE`.
- `docs/modelos/relatorio-chamados/gerar-relatorio.ts` (worktree `wreckfish`, commit 44f9d20) tem o HTML do modelo e as consultas SQL de referência. Ele usa Chrome headless, que não roda no servidor; por isso o visual é refeito em pdfkit.
- Regra atual (`AGENTS.md`): GESTOR não acessa detalhe operacional; TI não acessa indicadores dos colegas; Gestão/CSV/PDF só ADMIN/GESTOR.

## Decisões do dono

1. **ADMIN e GESTOR veem descrição e nota de resolução** no relatório. Isso muda a regra "GESTOR não acessa detalhe operacional" (ver Permissões).
2. **Abordagem 2:** renderizador novo para relatórios modulares, separado dos PDFs atuais.

## Escopo

1. **Página `/gestor/relatorios`** (ADMIN/GESTOR), com formulário GET: período, equipe opcional e as caixas de blocos. Entrada no menu lateral e na barra do celular, para ADMIN e GESTOR.
2. **Rota `GET /gestor/relatorios/pdf`** que lê os parâmetros, valida e devolve o PDF. Só leitura.
3. **Serviço `src/lib/report-service.ts`**: consultas agregadas no PostgreSQL, parametrizadas e escopadas pela organização do ator.
4. **Renderizador `src/lib/report-pdf.ts`**: pdfkit, com blocos de cabeçalho, indicadores, cartões, barras, tabelas e grupos por equipe. Só Helvetica embutida, sem arquivos externos, texto passado por `pdfText`.
5. **Documentação**: atualizar a regra de Gestor em `AGENTS.md` (linhas de Segurança e de Equipes) e a seção de permissões de `docs/metrics.md`, se citar o PDF.

## Blocos (caixas marcáveis)

Cada categoria é um grupo de caixas. Ao marcar um bloco, o relatório ganha a seção correspondente.

**Resumo**

- Indicadores gerais: resolvidos (fila x atendimento rápido), tempo médio de resolução, chamados com espera.
- Complexidade (barra por nível).
- Cartões por técnico (resolvidos, fila x rápido, tempo médio, espera).

**Tempos**

- Tempo para assumir por técnico (média e mediana, com n).
- Tempo de resolução por técnico (fila, rápidos e todos).

**Esperas**

- Total por motivo (quantidade, vezes, tempo total, média, barra comparativa).
- Cada espera: chamado, técnico, motivo, data e duração. Subcaixa **Explicação registrada**.

**Chamados resolvidos** (por área e técnico)

- Subcaixas: **Descrição** (cortada em 220 caracteres), **Nota de resolução** (cortada em 220), complexidade, datas de abertura e resolução, tempo de resolução e espera.

**Pendências atuais**

- Pendentes por técnico (backlog, em atendimento, aguardando, idade). Sem corte de período.
- Subcaixa **Lista de pendentes** (número, equipe, técnico, status, idade; com **Descrição** se marcada).

**Filtros (não são blocos):** período (hoje, 7 dias, 30 dias, este mês, mês anterior, personalizado com datas inicial e final) e equipe (opcional, com todas as equipes ativas da organização).

## Regras de métricas (`docs/metrics.md`)

- **Resolvidos** no período: `resolvedAt` dentro do intervalo, independentemente da abertura.
- **Tempo para assumir**: chamados **abertos** no período que têm ASSUMIDO válido; creditado a quem assumiu primeiro; exclui atendimento rápido; `—` quando não há amostra. (O modelo usava todos os chamados; adotei a regra do `metrics.md`.)
- **Tempo de resolução**: abertura até resolução, tempo corrido, incluindo esperas. Só resolvidos do período.
- **Esperas**: intervalos AGUARDANDO que intersectam o período, recortados à interseção e a `agora`.
- **Pendências**: estado atual, sem corte de período, respeitando equipe.
- **Equipe**: filtro usa a equipe **atual** do chamado; "Área" no relatório é a equipe atual.
- Histórico insuficiente vira `—`, nunca zero. Fora de amostra, a média não aparece.

## Permissões

- Acesso: ADMIN e GESTOR (`managementAccess`). TI e FUNCIONARIO recebem 403/404 como hoje.
- **Nova exposição para GESTOR, só pelo relatório:** descrição, nota de resolução e explicação de espera de qualquer chamado da organização, em PDF somente leitura.
- **Não muda:** o GESTOR continua sem fila, detalhe de chamado (`/chamados/[id]`, 404), comentários, ações (assumir, resolver, apoio, equipe), notificações e busca por número. Não há link do relatório para o detalhe.
- Atualizar `AGENTS.md`: "GESTOR não acessa detalhe operacional" passa a dizer que ele vê descrição e nota **apenas no PDF de relatório modular**, e que o restante do detalhe continua vedado.
- Todos os parâmetros vêm da URL, mas escopo e autoria vêm do servidor: organização pelo ator, equipe validada contra a organização, bloco validado contra uma lista fixa.

## Abordagem (escolhida: 2)

- Serviço novo com consultas próprias, baseadas nas de `gerar-relatorio.ts`, mas parametrizadas, escopadas pela organização e com o recorte de período da seção Métricas.
- Renderizador novo com blocos independentes. Cada bloco é uma função que recebe os dados e devolve seções. Os PDFs atuais (`management-pdf.ts` e `pdf-report.ts`) não mudam.
- Limite de 2.000 linhas nas listas de chamados e pendentes; acima disso, aviso no PDF e indicação do CSV.

## Restrições

- PT-BR; mobile-first; alvos de toque ≥ 48 px; sem fonte externa; cache `private, no-store`.
- Helvetica embutida; texto passa por `pdfText` (WinAnsi); nenhum dado sai do servidor.
- Só leitura: nada grava, nenhuma migration (sem dado novo).
- `Content-Disposition` com nome fixo, sem dados do chamado.
- Erros sem stack trace. Filtros inválidos → 400 com mensagem genérica.
- Testes só em banco `central_test_*`. Nunca rodar contra produção.

## Testes que devem existir

- Serviço: escopo por organização (chamado de outra organização não aparece); equipe de outra organização é rejeitada; resolvido fora do período não entra; espera recortada ao período; chamado sem responsável aparece como "Sem responsável"; sem amostra mostra `—`.
- Validação: bloco desconhecido → 400; período personalizado inválido ou com mais de 5 anos → 400; nenhum bloco marcado → 400.
- Permissão: TI → 403; FUNCIONARIO → 403; sem sessão → 401; GESTOR e ADMIN → 200.
- Renderizador: PDF gerado começa com `%PDF`; caracteres fora de WinAnsi viram `?`; limite de 2.000 linhas gera aviso.
- Não-regressão: `/gestor/relatorio` e `/gestor/exportar` continuam iguais.

## Decisões minhas (marcar se discordar)

1. Descrições cortadas em 220 caracteres, como no modelo.
2. Período padrão: 30 dias, como em `resolvePeriod`.
3. Tempo para assumir pela coorte de abertura do período (regra de `metrics.md`), não de todos os chamados como no modelo.
4. Pendências: a lista de pendentes só entra se marcada; sem descrição por padrão.
5. Cores por equipe: TI azul, Elétrica laranja, Frota verde, Obras cinza; qualquer outra equipe, cinza neutro.
6. Layout em A4 paisagem, como o modelo.
7. Sem CSV novo: o CSV continua como está.
8. O formulário usa GET, sem estado no servidor: o link gerado pode ser reemitido.
9. Chamados de atendimento rápido seguem marcados com "Rápido", como no modelo.

## O que fica para depois

- Salvar combinações de blocos ("modelos de relatório").
- Relatório agendado ou enviado por e-mail.
- Exportar o modelo modular em CSV.
- Migrar os PDFs atuais para o novo renderizador.

## Fora deste escopo

- Mudar permissões de TI, FUNCIONARIO ou de qualquer outra tela de detalhe.
- Mudar a fórmula de métricas, o CSV ou a sessão.
- Deploy e push (somente com OK).
