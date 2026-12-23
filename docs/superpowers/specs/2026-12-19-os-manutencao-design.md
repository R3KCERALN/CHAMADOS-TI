# Ordens de serviço (OS) da Manutenção — design

Data: 2026-12-19. Branch de trabalho: `feat/os-manutencao`, a partir de `origin/main`. Aguarda aprovação do dono.

## Intenção e motivo

A loja faz manutenção, por fora da garantia do fabricante, em eletrônicos e eletrodomésticos **de clientes**. Hoje isso não tem registro próprio. Esta funcionalidade cria o setor **Manutenção** com a **OS** (ordem de serviço).

Fluxo que o sistema precisa refletir:

1. O cliente procura o Paulo Henrique Portela, que é o único que abre OS. O cliente paga fora do sistema.
2. O Paulo abre a OS com os dados do produto e do cliente, anexa o **pedido** (PDF) e atribui a um técnico da Manutenção.
3. O técnico faz a **avaliação**, organiza a **prioridade** das suas OS, executa a **manutenção** e, quando for preciso, faz **visita técnica**.
4. A OS é concluída.

O sistema não registra pagamento, valor nem forma de pagamento. O PDF do pedido já traz essas informações.

## Estado atual (levantado no código)

- Equipes fixas: `TEAM_KEYS` em `src/lib/teams.ts` (TI, ELETRICA, FROTA, OBRAS). Uma equipe nova exige mudança no código, como a Manutenção vai exigir. As equipes habilitadas ficam em `ENABLED_TEAM_KEYS`.
- Pedidos de compra já têm o padrão de anexo de 1 PDF ou imagem (`PurchaseRequestAttachment`), com os mesmos limites de tamanho e de tipo verificado pelos bytes.
- Chamados têm histórico em `TicketEvent`. OS terá histórico próprio, no mesmo estilo.
- Dados pessoais de cliente (nome e telefone) não existem hoje no sistema. Os dados de funcionários e solicitantes já existem e têm regra de acesso própria.

## Escopo

1. **Permissão de abrir OS:** uma marcação por pessoa, `podeAbrirOS`, feita pelo ADMIN na administração de usuários. Hoje só o Paulo Henrique Portela. A marcação não depende do papel (funcionário ou técnico).
2. **Abertura pelo Paulo:** o formulário tem:
   - **Produto:** tipo (texto), marca, modelo e número de série (opcional).
   - **Defeito relatado** (texto, 10 a 500 caracteres).
   - **Cliente:** nome (2 a 100 caracteres) e telefone (texto, 8 a 20 caracteres, só dígitos, espaços, parênteses, hífen e +).
   - **Pedido:** 1 arquivo, PDF (até 5 MB) ou imagem (até 4 MB), obrigatório.
   - **Técnico responsável:** um técnico ativo da Manutenção, obrigatório.
3. **Etapas:** `ABERTA` (criada, aguarda avaliação) → `EM_AVALIACAO` → `EM_MANUTENCAO` → `EM_VISITA_TECNICA` (quando houver visita, pode voltar a manutenção) → `CONCLUIDA`. Cada mudança grava evento e quem fez.
4. **Avaliação e conclusão:** o técnico registra a avaliação (texto obrigatório, 10 a 1000 caracteres) ao sair de `EM_AVALIACAO`. Concluir exige um relatório (10 a 1000 caracteres).
5. **Prioridade:** o técnico organiza a ordem das OS dele (posição 1, 2, 3…). A prioridade é a posição na lista do técnico, não um nível.
6. **Reatribuição:** só o ADMIN ou o Paulo troca o técnico responsável, com evento.

## Não-objetivos / anti-objetivos

- Sem pagamento, valor, forma de pagamento, nota fiscal, preço ou orçamento no sistema.
- Sem cadastro de cliente separado nesta versão. Nome e telefone ficam na OS.
- Sem agendamento de visita com data e hora nesta versão (a visita é uma etapa).
- Sem pedido de compra ligado à OS nesta versão.
- Sem notificação por push nesta versão.
- GESTOR não vê OS. FUNCIONARIO sem `podeAbrirOS` não vê OS.
- Anti-objetivo: cliente, telefone ou pedido de uma OS aparecer para quem não pode ver a OS.

## Abordagem

- **A (escolhida): módulo próprio**, com tabelas `WorkOrder`, `WorkOrderAttachment` e `WorkOrderEvent`, páginas `/os` e `/os/[id]`, e permissão `podeAbrirOS`. OS é serviço a cliente, com dados e fluxo diferentes de chamado. Misturar com chamado poluiria a fila e as métricas de chamados.
- **B (descartada): usar chamado com um tipo especial.** Colocaria dados de cliente na fila de chamados, exporta para CSV e relatórios de chamado, e obrigaria a fila a filtrar OS.
- **C (descartada): usar o papel de técnico da Manutenção como permissão de abertura.** Não serve, porque só o Paulo abre OS, e a regra é por pessoa.

## Permissões

- Abrir OS: quem tem `podeAbrirOS`. Ninguém mais.
- Ver OS: quem abriu, o técnico responsável, técnicos da equipe Manutenção, e ADMIN. Os outros recebem 404.
- Avaliar, mudar etapa, concluir: o técnico responsável e ADMIN.
- Organizar prioridade: o técnico responsável, só para as OS dele.
- Reatribuir: ADMIN e quem abriu.
- Ver pedido (PDF): mesma regra de ver OS.
- Validação no servidor: organização do ator; técnico responsável é da equipe Manutenção e está ativo; etapas só avançam na ordem; conclusão exige relatório.

## Dados

- `WorkOrder`: `id`, `organizationId`, `openedById`, `assigneeId`, `productType`, `productBrand`, `productModel`, `serialNumber?`, `reportedDefect`, `customerName?` (apagado na retenção), `customerPhone?` (apagado na retenção), `personalDataPurgedAt?`, `status` (`ABERTA`, `EM_AVALIACAO`, `EM_MANUTENCAO`, `EM_VISITA_TECNICA`, `CONCLUIDA`), `assessment?`, `conclusion?`, `priorityPosition` (inteiro, por técnico), `createdAt`, `updatedAt`, `concludedAt?`.
- `WorkOrderAttachment`: mesmos campos do anexo de pedido de compra (tipo, mime, tamanho, bytes, nome original).
- `WorkOrderEvent`: `id`, `workOrderId`, `actorId`, `type` (`CRIADA`, `ETAPA_ALTERADA`, `ATRIBUIDA`, `PRIORIDADE_ALTERADA`, `AVALIACAO_REGISTRADA`, `CONCLUIDA`), `fromStatus?`, `toStatus?`, `note?`, `createdAt`.
- Equipe Manutenção: nova chave `MANUTENCAO` em `TEAM_KEYS`, criada por trigger, como as outras equipes (migration). Só entra em uso quando você criar o setor.
- Migration incremental, com CHECKs de status, de etapa e de anexo, e triggers de organização cruzada, no padrão das migrations existentes.

## Regras

- Cliente e telefone são obrigatórios na abertura, mas podem ficar vazios depois da retenção. Não vão para logs, nem para eventos, nem para o push.
- Pedido em PDF ou imagem, 1 arquivo, obrigatório na abertura.
- Prioridade: as posições de um técnico são sempre 1..n, sem buracos.
- Histórico nunca é apagado. OS não é excluída.

## Decisões minhas (marcar se discordar)

1. Nome do setor no sistema: "Manutenção"; nome da entidade: "OS".
2. Visita técnica é uma etapa, sem data nem hora.
3. Concluir exige relatório, do mesmo jeito que a resolução de um chamado.
4. A prioridade é a ordem na lista do técnico, e não um nível (urgente, normal).
5. Sem push nesta versão, como nos pedidos de compra.

## Retenção de dados do cliente (decidido pelo dono)

- Nome, telefone e o pedido (PDF ou imagem) são apagados **no máximo 45 dias depois da conclusão** da OS.
- A limpeza roda na rotina agendada: zera `customerName` e `customerPhone`, apaga o anexo e grava `personalDataPurgedAt`.
- Também são apagados os textos livres, que podem conter dados do cliente: defeito relatado, avaliação e conclusão. Ficam o produto (tipo, marca, modelo, número de série), o status, as datas, a prioridade e os eventos.
- OS não concluída não é apagada.
- Eventos e logs nunca têm dado pessoal, então a limpeza não precisa tocá-los.

## Testes que devem existir

- Retenção: OS concluída há 46 dias tem nome, telefone e anexo apagados e `personalDataPurgedAt` gravado; há 44 dias fica; OS não concluída nunca é apagada; falha numa OS não impede as outras.

- Permissão: só `podeAbrirOS` abre; técnico de outra equipe, GESTOR e funcionário sem a marcação recebem 404.
- Etapas: avanço fora de ordem recusado; conclusão sem relatório recusada; visita técnica e volta à manutenção.
- Prioridade: posições sempre 1..n após reordenar; técnico não reordena OS de outro técnico.
- Anexo: PDF e imagem aceitos; extensão falsa recusada; segundo anexo recusado.
- Dados pessoais: cliente e telefone não aparecem nos eventos.
