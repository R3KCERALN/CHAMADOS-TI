# Pedidos de compra para técnicos — design

Data: 2026-12-18. Branch de trabalho: `feat/pedidos-compra`, a partir de `origin/main`. Aguarda aprovação do dono.

## Intenção e motivo

O técnico precisa de material para resolver um chamado e hoje pede por conversa, sem registro. O dono quer uma área onde o técnico registra o pedido, o dono analisa, e depois repassa ao financeiro, que compra fora do sistema. O sistema só registra a solicitação e a decisão. Preço, fornecedor e a compra em si ficam fora.

## Estado atual (levantado no código)

- A regra "sem compra" do `AGENTS.md` e da spec de estoque (`2026-11-10-estoque-design.md`, linha 31) vale para o estoque. Esta funcionalidade é separada e só registra solicitação.
- Filial é `Company` (CNPJ, "Filial" na interface); local físico é `Unit`, opcional, dentro da Company (`docs/organization-model.md`).
- TI atende toda a organização; ADMIN é o dono.
- Chamados têm `companyId`/`unitId`, mas uma unidade física nem sempre existe para "caixa 1" ou "balcão de entregas".

## Escopo

1. **Pedido:** técnico cria um pedido com:
   - **Filial** (`Company`, obrigatória, ativa, dentro da organização).
   - **Unidade** (`Unit`, opcional, precisa pertencer à filial escolhida e estar ativa). Se a unidade não estiver na lista, o técnico não cadastra: escreve o local no campo de texto abaixo, como no atendimento rápido.
   - **Local de uso dentro da filial** (texto livre, obrigatório, 3 a 120 caracteres; ex.: "Caixa 1", "Balcão de entregas", "Ilha de celulares", "Hortifrut", "Padaria"). Sempre preenchido, mesmo quando há unidade cadastrada, para o ponto exato de uso.
   - **Item** (texto, 2 a 120 caracteres) e **quantidade** (número maior que zero) com **unidade de medida** em texto livre (ex.: un, cx, m).
   - **Motivo** (texto, 10 a 500 caracteres).
   - **Chamado relacionado** (opcional; precisa ser visível para quem cria).
   - **Orçamento** (opcional): 1 arquivo, PDF ou imagem (JPEG, PNG ou WebP). Feito antes, pelo técnico ou recebido do fornecedor.
2. **Análise:** ADMIN vê a fila, aprova ou nega. Negar exige observação. Aprovar pode ter observação opcional.
3. **Repasse ao financeiro:** fora do sistema. O ADMIN repassa manualmente. Não há status de compra nesta versão.
4. **Acompanhamento:** técnico vê os próprios pedidos e o status. ADMIN vê todos e filtra por status, filial e técnico.

## Orçamento anexado

- Anexos ficam no pedido, em tabela própria (`PurchaseRequestAttachment`: id, pedido, tipo `PDF` ou `IMAGEM`, nome original sanitizado, mime, tamanho, bytes, data de envio).
- Limites: 1 anexo por pedido; PDF até 5 MB; imagem até 4 MB na entrada.
- Tipo verificado pelos bytes (`%PDF-` ou assinatura de imagem), nunca pela extensão.
- Imagem passa pelo mesmo tratamento das fotos (WebP em até 1600 px). PDF é guardado como enviado, sem conversão.
- Leitura só para quem pode ver o pedido. PDF sai como download (`attachment`); imagem com `nosniff` e `private, no-store`.
- O sistema não lê o conteúdo: não extrai valor, fornecedor nem item. O preço, se houver, fica só no arquivo.
- Envio junto com a criação do pedido, em uma única requisição multipart (rota de API, como as fotos de chamado), para não criar pedido sem anexo quando o envio falha.

## Não-objetivos / anti-objetivos

- Sem preço, valor, fornecedor, cotação, aprovação em dois níveis ou integração com financeiro. Um orçamento anexado pode conter preço, mas o sistema não o interpreta.
- Sem leitura automática de orçamento (OCR, extração de valores).
- Sem status de compra, recebimento ou entrega.
- Sem edição nem cancelamento pelo técnico nesta versão. Se errar, pede ao ADMIN negar e registra outro.
- Sem notificação por push nesta versão.
- GESTOR não vê pedidos. FUNCIONARIO não cria pedidos.
- Anti-objetivo: técnico ver pedido de outro técnico, ou pedido de chamado que não pode ver.

## Abordagem

- **A (escolhida): área própria**, com tabela `PurchaseRequest` e páginas próprias (`/pedidos`, `/pedidos/novo`, `/pedidos/[id]`) e uma fila para o ADMIN. Não usa o estoque nem os chamados.
- **B (descartada): usar o estoque.** O estoque controla o que já existe, e o pedido é de item novo ou em falta.
- **C (descartada): usar chamados como pedidos.** Poluiria a fila e os indicadores de chamados.

## Permissões

- Criar: qualquer técnico (papel TI, de qualquer equipe: TI, Elétrica, Frota, Obras e as que vierem depois) e ADMIN. FUNCIONARIO e GESTOR recebem 404.
- Ver: quem criou o pedido, e ADMIN. Outros técnicos e GESTOR recebem 404.
- Decidir (aprovar/negar): só ADMIN.
- Validação no servidor: filial e unidade pertencem à organização do ator e estão ativas; chamado relacionado é visível para quem cria; decisão só em pedido `SOLICITADO`.
- Ações pela Server Action, com Origin contra `APP_URL` (padrão do projeto).

## Dados

- `PurchaseRequest`: `id`, `organizationId`, `requesterId`, `requesterTeamId` (equipe de quem pediu, guardada na criação), `companyId`, `unitId?`, `usageLocation`, `item`, `quantity` (Decimal), `measure`, `reason`, `ticketId?`, `status` (`SOLICITADO`, `APROVADO`, `NEGADO`), `decidedById?`, `decidedAt?`, `decisionNote?`, `createdAt`, `updatedAt`.
- Migration incremental, com CHECKs de status e de observação obrigatória em negação, e trigger que impede Company/Unit/Ticket de outra organização, no padrão das migrations existentes.

## Regras

- Pedido `SOLICITADO` pode virar `APROVADO` ou `NEGADO`. Decisão é final nesta versão.
- Negar exige `decisionNote` (3 a 500 caracteres).
- Unidade precisa pertencer à filial. Se a filial for inativa, o pedido não pode ser criado.
- Histórico é preservado: pedido não é apagado.

## Decisões minhas (marcar se discordar)

1. Técnicos são o papel TI, de qualquer equipe. Equipes novas entram sem mudança nesta regra. FUNCIONARIO não pede.
2. Só ADMIN decide. O dono pode aprovar pedido criado por ele mesmo.
3. Quantidade é Decimal (aceita fração), com unidade de medida em texto livre.
4. Sem exportação para o financeiro nesta versão. Se precisar, vira outra etapa.
5. Motivo obrigatório, para o dono entender o pedido sem perguntar ao técnico.
6. Orçamento é opcional, com 1 arquivo. Imagem de orçamento fica em 1600 px (decisão minha, para o tamanho do banco); se o texto ficar ilegível, o próximo passo é guardar a imagem original.
7. Técnico não cadastra unidade. Cadastros são só do ADMIN (`AGENTS.md`). Se a unidade faltar, o local vai como texto, e o ADMIN pode cadastrá-la depois.

## Testes que devem existir

- Permissão: técnico cria e vê o próprio; outro técnico, GESTOR e FUNCIONARIO recebem 404; só ADMIN decide.
- Anexos: PDF e imagem aceitos; arquivo com extensão falsa recusado; segundo anexo recusado; acima do limite recusado; leitura só para quem vê o pedido.
- Validação: filial inativa recusada; unidade de outra filial recusada; chamado não visível recusado; negar sem observação recusado.
- Banco: CHECKs e trigger de organização cruzada.
- Interface: campos e rótulos em PT-BR, alvos de 48 px, mobile-first.
