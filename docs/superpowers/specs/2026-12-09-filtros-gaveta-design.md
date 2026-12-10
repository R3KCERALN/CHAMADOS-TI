# Filtros em gaveta com aplicação automática — design curto

Data: 2026-12-09. Branch de trabalho: `feat/equipes-frota` (continua o redesenho de UI/UX; fora das Fases 1–2).

## Intenção e motivo
O dono quer um botão **Filtros** que abre uma **gaveta**, em vez de painéis sempre abertos, porque são muitos campos, ocupam tela no PC e no celular e são pouco intuitivos. Pediu explicitamente: **aplicar ao escolher, sem botão "Filtrar"/"Aplicar"**, na **fila** e na **gestão**.

## Escopo
- **Fila** `/chamados` (técnico e ADMIN; o funcionário não tem filtros): hoje 4 abas (Todos, Novos na fila, Meus atendimentos, Aguardando), busca, "Mais filtros" (Equipe só ADMIN, Filial/Unidade, Categoria, Setor, Impacto, Complexidade) e botões "Limpar filtros"/"Filtrar fila".
- **Gestão**: `ManagementFilters` (`src/components/management/filters.tsx`), usado em `/gestor`, `/gestor/chamados`, `/gestor/equipe`, `/gestor/equipe/[id]`, `/gestor/filiais`, `/gestor/filiais/[id]`: Filial/Unidade, Período (+ datas se "Personalizado"), Equipe, Setor, Técnico (ou fixo), Categoria, Complexidade, Status, botão "Aplicar filtros".
- Fora do escopo: filtros pequenos de `/gestor/veiculos`, `/gestor/veiculos/[id]` e `/admin/unidades` (2–4 campos); qualquer mudança de regra de filtro, de consulta, de permissão ou de CSV/PDF.

## Não-objetivos / anti-objetivos
- Não mudar o que cada papel pode filtrar nem os parâmetros de URL (`filtro`, `q`, `companyId`, `unitId`, `categoryId`, `departmentId`, `impact`, `complexity`, `teamId`, `pagina`; na gestão `company`, `unit`, `periodo`, `inicio`, `fim`, `team`, `department`, `technician`, `category`, `complexity`, `status`, `carteira`). A URL continua a fonte da verdade: link compartilhável, botão voltar, exports CSV/PDF e paginação funcionam como hoje.
- Não criar API nova nem estado de filtro só no cliente.
- Anti-objetivo: a gaveta não pode fechar a cada escolha, nem disparar uma consulta por tecla, nem aplicar um período inválido (isso cairia em `resetInvalidFilters`).

## Abordagens consideradas (o dono escolheu a A)
- **A. Gaveta aberta que atualiza a lista por trás** (escolhida): componente cliente, `<dialog>` nativo, `router.replace` a cada mudança, gaveta permanece aberta.
- B. Envio automático com recarga de página: mais simples, mas a gaveta pisca a cada escolha, ruim no celular.
- C. Aplicar ao fechar a gaveta: mais leve para o banco, mas contraria o pedido de aplicar ao escolher.

## Desenho

### Barra e gaveta
```
Fila:    [ Buscar…                 ] [ Filtros (2) ]
         Todos · Novos · Meus · Aguardando
         Categoria: Rede ✕   Impacto: Bloqueado ✕
```
- Na fila, a **busca** e as **4 abas rápidas** continuam visíveis (as abas seguem links, como hoje). O resto vai para a gaveta. Na gestão, a barra tem só o botão **Filtros (n)** e as etiquetas dos filtros ativos (o painel de 9 campos some).
- O botão mostra a contagem de filtros ativos (sem contar `q`/`filtro`/`pagina`/`carteira`; na gestão, o período padrão não conta). Cada filtro ativo vira uma **etiqueta removível** (link ou botão, alvo ≥ 48 px, texto "Categoria: Rede", ação acessível "Remover filtro Categoria: Rede").
- **Gaveta**: PC (≥ 700 px) lateral direita ~400 px, altura total; celular (< 700 px) folha de baixo, até ~85% da altura, com rolagem interna e `padding-bottom: env(safe-area-inset-bottom)`. Cabeçalho "Filtros" + botão fechar; corpo com os campos (mesma ordem de hoje); rodapé fixo com "Limpar filtros" e um botão **"Mostrar N chamados"** que apenas **fecha** a gaveta (não aplica nada; é a saída óbvia no celular). Na gestão o rodapé mantém a nota "Período para movimentos; backlog é a posição atual."
- Usa `<dialog>` com `showModal()`: Esc fecha, foco preso, clique no fundo fecha, foco volta ao botão "Filtros", rolagem do fundo travada, `aria-labelledby`. Respeita `prefers-reduced-motion`. Cores só pelos tokens de `src/app/redesign.css`; textos ≥ 12 px; alvos ≥ 48 px.

### Aplicação automática
- Um único `<form method="get">` envolve a barra e a gaveta; um componente cliente (`AutoApplyForm` ou hook) escuta `change` dos selects/datas e `input` da busca.
- Função pura `buildFilterQuery(formData, current)` (com teste unitário): descarta valores vazios, descarta `pagina` (volta à página 1), mantém `filtro`/`carteira`, devolve a query ordenada; só navega se a query mudou.
- Navegação por `router.replace(`${path}?${query}`, { scroll: false })` dentro de `startTransition`; a lista mostra `aria-busy="true"` e leve esmaecimento enquanto carrega; uma navegação por vez (a mais recente vence).
- **Busca**: espera de 500 ms após a última tecla; Enter aplica na hora.
- **Selects**: aplicam na mudança. **Filial** reinicia a **Unidade** (comportamento atual do `LocationFilter`), numa única aplicação.
- **Período "Personalizado"** (gestão): ao escolher, mostra as datas e **não aplica**; aplica só quando `inicio` e `fim` estão preenchidos e `inicio ≤ fim`; enquanto inválido, mostra a mensagem inline (sem navegar).
- Contagem "N chamados"/etiquetas atualizam porque a página servidor re-renderiza; região `aria-live="polite"` anuncia "N chamados".
- **Sem JavaScript** (corrigido em 2026-12-09, Task 2): o formulário é `method="get"` válido e o botão "Aplicar" existe em `<noscript>`, mas o app inteiro não é utilizável sem JavaScript (o streaming do Next esconde o conteúdo até um script revelá-lo), então isso é melhor esforço e **não** é prometido nem provado no navegador; o teste cobre só o HTML do servidor e o GET direto.
- O polling do `LiveUpdates` (`router.refresh`) não pode fechar a gaveta nem apagar o que a pessoa está digitando (o estado dos campos vem da URL; a gaveta é estado do cliente que sobrevive ao refresh).

### Partes técnicas reaproveitadas
`LocationFilter` (`src/components/location-fields.tsx`), `queryString`/`param` (`src/lib/period.ts`), `resetInvalidFilters` e `InvalidFilterNotice` (continuam como rede de segurança), `PdfLink` e exports da gestão (inalterados).

## Tarefas previstas (um worker Codex por vez, revisão Claude)
1. **Núcleo**: `buildFilterQuery` (+ teste unitário), `FilterDrawer` (`<dialog>`), `AutoApplyForm`/hook, etiquetas de filtros ativos, CSS em `redesign.css` (seção nova). Teste e2e do componente numa tela (fila).
2. **Fila** `/chamados`: troca "Mais filtros"/botões pela barra+gaveta; atualizar `workflow.spec.ts:195` e outros testes que dependem de "Mais filtros"/"Filtrar fila".
3. **Gestão**: `ManagementFilters` na barra+gaveta (seis páginas), período personalizado, etiquetas; atualizar `workflow.spec.ts:401` e `:450` ("Aplicar filtros"); capturas e README.
(Tarefas 2 e 3 podem virar uma se o plano julgar pequeno.)

## Testes que devem existir
- Unitário: `buildFilterQuery` (vazios, `pagina` removida, `filtro`/`carteira` mantidos, sem mudança = null, Filial→Unidade).
- E2E (fila, técnico e ADMIN): abrir gaveta, escolher Categoria → URL muda sem botão, lista atualiza, gaveta continua aberta, etiqueta aparece; remover etiqueta; busca com espera; "Limpar filtros"; ADMIN vê Equipe, TI não; Esc e foco de volta; no celular 390 px a gaveta cabe na tela, sem overflow, sem esconder o rodapé; axe (wcag2a/aa/21aa) com a gaveta aberta e fechada; funcionário sem botão de filtros.
- E2E (gestão): período Personalizado só aplica com as duas datas válidas; `inicio > fim` não navega e mostra mensagem; técnico bloqueado continua fixo; exports CSV/PDF recebem os filtros ativos; cada uma das seis páginas abre a gaveta.
- Nenhum filtro novo; permissões idênticas (um teste prova que o TI não vê a opção Equipe e que parâmetros de outra equipe continuam sendo tratados como hoje pelo servidor).

## Decisões minhas (marcar se discordar)
- Manter as 4 abas rápidas e a busca visíveis na fila (são o uso mais frequente).
- Botão "Mostrar N chamados" apenas fecha a gaveta (necessário no celular).
- Espera de 500 ms na busca; período personalizado só aplica com as duas datas válidas.
- `<noscript>` com "Aplicar" no markup, sem promessa de uso sem JS (ver acima).
- Deixar os filtros pequenos de veículos e unidades como estão.
