# Redesenho de UI/UX — desenho

Status: rascunho para aprovação. Data: 2026-12-07. Abordagem escolhida pelo dono do pedido: **B, em fases** (pele e reorganização da tela do chamado).

## Intenção

O dono do pedido acha o aplicativo pouco intuitivo: quase tudo é branco e verde, então é difícil entender por onde ir; os botões importantes são pequenos; na fila do técnico a urgência é só uma listra minúscula; e a navegação dentro do chamado é poluída.

O que o código mostra (`src/app/globals.css`, `src/components/tickets.tsx`, `src/app/(private)/chamados/[id]/page.tsx`):

- Letras muito pequenas: número e setor do chamado 9 px, linhas de apoio 10 px, título do chamado 13 px, selo de status 10 px, corpo 14 px.
- Verde é a única cor de ação. A urgência é uma barra de 3 × 37 px (`.impact-bar`): só BLOQUEADO é vermelho e PARCIAL amarelo.
- O detalhe do chamado no celular empilha cerca de 10 painéis do mesmo peso (o que resolver, próximo passo, comentários, histórico, contexto, localização, classificação, equipe, materiais). Os formulários de localização e classificação ficam sempre abertos, e o histórico longo vem antes das ações de apoio.

O objetivo é que o técnico bata o olho e saiba o que é urgente e para onde ir, e que o solicitante veja com clareza qual é o seu próximo passo. Nenhuma regra do sistema muda.

## Objetivos

- Cores com significado: urgência e status com cores próprias e diferentes entre si, verde reservado para marca e ação principal.
- Na fila, o card inteiro reflete a urgência, não só uma barra.
- Botões da ação principal grandes e inconfundíveis; o resto com hierarquia clara.
- Menu que separa "onde navegar" de "onde trabalhar".
- Tela do chamado organizada em abas, com a ação do momento em destaque.
- Texto legível: nada abaixo de 12 px nas telas tocadas; título do chamado e botões maiores.

## Fora do escopo

- Qualquer regra de negócio, permissão, consulta de dados, métrica ou migration.
- Ações novas na lista (por exemplo, assumir direto do card). O card continua sendo um link para o chamado.
- Ordem da fila e filtros.
- Modo escuro, fontes externas, biblioteca de componentes nova, troca de framework de estilo.
- Fase 3 (demais telas: administração, estoque, indicadores, formulários de abertura): ganham os novos tokens de cor e tamanho pelas classes compartilhadas, mas a revisão tela a tela tem spec e plano próprios, depois das fases 1 e 2.

## Anti-objetivos

- Informação só por cor. Toda urgência e todo status tem texto ou ícone junto.
- Perder informação ou ação que existe hoje (tudo continua alcançável, só reorganizado).
- Regredir acessibilidade: o axe (`wcag2a`, `wcag2aa`, `wcag21aa`) dos e2e continua verde, o que inclui contraste.
- Estourar a largura no celular: `noOverflow` continua verde em 390 px.
- Transformar a fila numa tela em que tudo grita: só urgência real ganha cor forte.

## Restrições do projeto

Valem as do `AGENTS.md`. As que este projeto toca:

- PT-BR; funcionário e técnico mobile-first; sem fontes externas; sem cache privado no service worker.
- Estilo no padrão atual: classes em `src/app/globals.css`, JSX nas telas, ícones `lucide-react`. Sem dependência nova.
- Contraste mínimo 4,5:1 para texto e 3:1 para bordas e ícones que carregam informação. Alvo de toque mínimo 44 px.
- A tela do chamado continua um Server Component com `LiveUpdates` (polling com `router.refresh()`), e os parâmetros de paginação existentes (`eventos`, `comentarios`) continuam funcionando.
- Permissões inalteradas: quem não vê um bloco hoje não passa a ver (por exemplo, GESTOR não tem detalhe operacional; FUNCIONARIO não vê classificação, localização, equipe nem materiais).

## Abordagens consideradas

- **A. Só a "pele":** cores, tamanhos e card da fila. Rápido e de baixo risco, mas a tela do chamado continua longa e poluída, que é uma das queixas.
- **B. Pele e reorganização da tela do chamado, em fases. Escolhida pelo dono do pedido.** Fase 1 aplica cores, tamanhos, menu e fila; fase 2 reorganiza o chamado em abas; fase 3 revisa as demais telas. Cada fase pode ser vista e aprovada antes da próxima.
- **C. Biblioteca de componentes pronta (por exemplo shadcn).** Descartada: dependências novas, reescrita grande e pouco ganho sobre o que o CSS atual já permite.

## Desenho

### Fase 1: cores, tamanhos, menu, fila e botões

**Cores (valores de partida; o construtor ajusta para cumprir o contraste).** Ficam como variáveis em `:root`.

- Marca e ação principal: verde atual (`--green` #176b57, `--green-dark` #124f42).
- Urgência (campo `impact`): BLOQUEADO vermelho (fundo #fdecea, borda #c0392b, texto #8a1f14); PARCIAL laranja (fundo #fff3e0, borda #e67e22, texto #8a4b00); BAIXO neutro (sem fundo colorido).
- Status, em cores diferentes das da urgência: Novo azul (#1d4ed8 sobre #e8f0fe); Em atendimento verde (#176b57 sobre #e3f4ec); Aguardando roxo (#6d28d9 sobre #f0eafe); Resolvido cinza (#4b5563 sobre #eef0f2); "Resolvido, aguardando confirmação" verde-água (#0f766e sobre #e0f5f3).
- Perigo (por exemplo "Continua com problema", ações destrutivas): vermelho, só em botões secundários de perigo.

**Fila (`TicketList`, usada em `/chamados` e na visão geral), para todos os papéis.**

```
┌▌🔴 BLOQUEADO ───────────────── ● Novo ┐  fundo vermelho claro,
│▌ CS-0042 · Financeiro · Equipe TI     │  borda esquerda de 8 px
│▌ Não consigo abrir o sistema…         │  título 16 px
│▌ Ana Financeiro · há 12 min        ›  │
└───────────────────────────────────────┘
```

- O card inteiro ganha o fundo e a borda esquerda grossa da urgência (BLOQUEADO e PARCIAL, 8 px), **só enquanto o chamado está aberto** (NOVO, EM_ATENDIMENTO, AGUARDANDO). Chamado RESOLVIDO (inclusive aguardando confirmação) fica neutro, para a fila não gritar por trabalho encerrado. BAIXO tem fundo neutro e borda fina.
- Selo de urgência com ícone e texto ("Bloqueado", "Parcial") nos dois níveis altos; para BAIXO, texto só para leitor de tela ("Urgência baixa").
- Selo de status colorido, com o rótulo atual (`resolvedLabel`).
- Tamanhos mínimos: eyebrow 12 px, linha de apoio 12–13 px, título 16 px, selo 12 px. O card continua um único link.
- A ordem da fila não muda.

**Botões.**

- `.button` base: altura mínima 48 px, fonte 15 px.
- Nova variante de ação principal (`button-large`): 52 px, largura total no celular. Aplicada a: Assumir chamado, Retomar atendimento, Resolver chamado (o resumo que abre o formulário e o envio), Resolveu (confirmação do solicitante), Enviar comentário e o envio de abertura de chamado.
- Hierarquia: primário verde sólido; secundário contorno; perigo contorno vermelho; sutil sem borda.

**Menu.**

- Barra lateral em verde escuro, texto claro, item ativo como pílula branca com ícone e texto em verde escuro. Ícones 20 px, texto 14 px.
- "Atendimento rápido" como botão de destaque (pílula branca com texto verde escuro) no desktop; no celular continua no item central, maior que os demais.
- Navegação inferior no celular: item ativo com cor e peso, ícone 22 px, alvos de 48 px.
- Contador de estoque (`nav-badge`) mantém contraste no fundo escuro.

**Visão geral.** Os cartões de números ganham a cor do status ou da urgência que contam (por exemplo "novos na fila" em azul), como acento no número e no ícone, sem pintar o cartão inteiro.

### Fase 2: tela do chamado

**Cabeçalho.** Número, selo de status, selo de urgência e a descrição como título. Abaixo, a **barra da ação do momento**, um único botão grande conforme o estado e o papel:

- técnico da equipe e chamado NOVO: Assumir chamado;
- responsável e AGUARDANDO: Retomar atendimento;
- responsável e EM_ATENDIMENTO: Resolver chamado;
- solicitante com confirmação pendente: a faixa atual, com Resolveu em destaque;
- sem ação: não aparece.

No celular a barra de ação fica fixa na parte de baixo da tela quando há ação, **empilhada logo acima da barra de abas** (que fica no rodapé), e o conteúdo ganha espaço extra embaixo para as duas; no desktop o botão fica inline, logo abaixo do cabeçalho, sem fixar. Assumir e Retomar são envios de um clique, direto na barra. **Resolver** não envia: o botão é um link para o formulário de resolução, que aparece **uma só vez**, aberto e em destaque dentro da aba Atendimento (complexidade, relatório e `FieldError`, como hoje). Os erros aparecem ali mesmo, depois de um envio que falhou.

**Abas** (`?aba=atendimento|historico|detalhes`, padrão `atendimento`, valor desconhecido cai no padrão; troca de aba é um link, sem JavaScript novo). Regra de divisão: **ações de fluxo ficam em Atendimento; formulários de dados ficam em Detalhes.**

| Bloco / formulário | Aba |
|---|---|
| Descrição, impacto, aviso de espera e de resolução | Atendimento |
| Ação do momento (Assumir, Retomar, Resolver), "Colocar em aguardando" | Atendimento |
| "Mais ações": transferir responsável, mover de equipe, adicionar e remover apoio | Atendimento (recolhido) |
| Comentários e envio de comentário (paginado por `comentarios`) | Atendimento |
| Linha do tempo (paginada por `eventos`) | Histórico |
| Contexto (filial, solicitante, equipe, setor), localização, classificação, veículo (Frota), materiais usados | Detalhes |
| Equipe de atendimento: responsável e apoio atuais, somente leitura | Detalhes (e no resumo do desktop) |

- Os formulários de localização e classificação ficam recolhidos por padrão na aba Detalhes, mostrando o valor atual.
- FUNCIONARIO vê só Atendimento e Histórico, e continua sem os blocos que hoje já não vê. Como hoje ele já vê o contexto do chamado e o responsável, esses dois aparecem para ele como um bloco somente leitura no fim de Atendimento (para não perder informação), e o cabeçalho mostra o responsável para todos.
- A faixa de confirmação do solicitante fica **acima das abas**, para todos, com Resolveu e "Continua com problema" na própria faixa. O solicitante não usa a barra de ação fixa.
- **Apresentação das abas (pedido do dono do pedido em 2026-12-08):** no **celular** (abaixo de 700 px) as abas viram uma **barra de botões fixa na parte de baixo da tela**, cada botão com ícone e nome (Atendimento, Histórico, Detalhes), altura de pelo menos 56 px, alvo de toque de 48 px, respeitando a área segura do iPhone (`env(safe-area-inset-bottom)`); no **desktop** ficam como abas comuns, abaixo do cabeçalho. Os mesmos links `?aba=`, sem JavaScript novo. A navegação principal do celular continua onde está, na faixa sob a barra do topo.
- Cada aba mostra a contagem quando faz sentido (comentários, eventos). Os links de paginação preservam `aba`.
- As ações de chamado não redirecionam (só "mover de equipe" sai da tela), então o endereço, e com ele a aba, permanece depois de uma ação. Nenhum campo novo nos formulários.
- No desktop, uma coluna estreita à direita mostra só o resumo somente leitura (responsável principal, apoio, filial, solicitante, equipe).

**Preservado como está:** regras do formulário de resolver (complexidade e relatório obrigatórios), faixa de confirmação do solicitante, mensagens de erro e `FieldError`, `LiveUpdates`.

### Verificação por fase

- Capturas de tela em 390 px e desktop de: fila, visão geral, chamado (cada aba e papel relevante). O dono do pedido vê as capturas antes de aprovar a fase.
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` e `npm run test:e2e` (build antes do e2e, porque ele sobe o último build).
- Os e2e existentes são atualizados só onde a estrutura muda (por exemplo, abrir a aba certa antes de procurar histórico ou classificação). Texto de rótulos e acessibilidade (nomes dos botões) se mantêm sempre que possível.
- e2e novos: aba padrão, aba inválida, preservação de `aba` na paginação, FUNCIONARIO sem aba Detalhes, barra da ação do momento por estado e papel.

### Operação

Sem migration, sem dados, sem variável nova. Deploy normal. O service worker não guarda páginas privadas, então não há cache a invalidar.

## Fica para quem constrói

- Valores finais das cores (cumprindo o contraste) e a escala de tamanhos como variáveis.
- Ícones de urgência e de status.
- Se `?aba` renderiza só a aba ativa ou todas escondidas (desde que as consultas continuem escopadas por permissão).
- Detalhes do "Mais ações" (um bloco recolhido ou um menu).
- Como a barra fixa do celular convive com o teclado e com a navegação inferior.
- Testes mínimos listados em "Verificação por fase".

## Decisões minhas, para o dono do pedido conferir

- Card tingido com borda forte, e não colorido sólido (legibilidade e cansaço visual).
- A urgência colore a fila para todos os papéis, inclusive o funcionário.
- BAIXO fica neutro: só urgência real chama atenção.
- Status e urgência com paletas diferentes.
- Nada de ação nova no card da fila (o esboço da proposta tinha um botão "Assumir" no card; ele fica de fora por ser comportamento novo).
- Três abas (Atendimento, Histórico, Detalhes), e FUNCIONARIO sem Detalhes.
- Aba escolhida pelo endereço (`?aba=`), sem JavaScript novo.
- Menu lateral escuro.
- Fase 3 com spec e plano próprios.
- Divisão das abas: ações de fluxo em Atendimento, formulários de dados em Detalhes (tabela acima).
- Resolver é um link para o formulário, que existe uma só vez na aba Atendimento.
- Faixa de confirmação acima das abas; solicitante sem barra fixa.
- Barra de ação fixa só no celular, acima da barra de abas do rodapé; no desktop o botão fica inline.
- Abas como barra de botões no rodapé do celular (pedido do dono do pedido, 2026-12-08) e abas comuns no desktop.
- Cor de urgência só em chamado aberto.
- Um só plano, com as fases 1 e 2 como grupos de tarefas; a execução para no fim da fase 1 para o dono do pedido ver as capturas antes da fase 2.
