# Equipes Frota e Obras + cadastro de veículos — desenho

Status: rascunho para aprovação. Data: 2026-11-18.

## Intenção

A organização passa a ter mais duas equipes técnicas, além de TI e Elétrica: **Frota**, que faz a manutenção dos automóveis, e **Obras**. A Frota precisa saber de qual veículo é cada chamado, para que ADMIN e GESTOR consigam ver o histórico de cada placa, por exemplo "quantas vezes o carro ABC1D23 foi para a manutenção este ano".

Normalmente quem abre um chamado da Frota não é o motorista, e sim o responsável pelo local. No exemplo do dono do pedido, o motorista avisa o gerente do depósito, e é o gerente quem abre o chamado.

## Objetivos

- Quatro equipes fixas por organização: TI, Elétrica, Frota e Obras.
- Cadastro de veículos feito pelo ADMIN.
- Chamado da Frota sempre ligado a um veículo, com correção registrada no histórico do chamado.
- Histórico por veículo, visível só para ADMIN e GESTOR.

## Fora do escopo (projetos seguintes, nesta ordem)

1. Perfil **Gerente**, limitado a uma filial ou setor. A lista de métricas já foi aprovada e entra no próximo desenho.
2. Confirmação dupla de encerramento.
3. Fotos no chat (temporárias) e fotos da resolução (guardadas).

Também ficam fora deste projeto:

- Cadastro de equipes pela interface.
- Dados de manutenção do veículo (km, revisão, troca de óleo, custo, peças, fornecedor) e avisos de revisão ou de troca de óleo. O dono do pedido adiou de propósito: avisos por km dependem de registro diário da quilometragem, que só virá com um futuro controle de frota, em que o motorista registra o km ao pegar o carro. O cadastro de hoje não deve impedir essa evolução.
- CSV/PDF do histórico de veículo.
- Histórico do veículo para técnicos.

## Anti-objetivos

- Não criar tela de equipes nem equipes configuráveis.
- Não deixar o formulário de abertura mais longo para quem não escolheu Frota.
- Não deixar a correção de placa de um chamado reescrever o histórico sem registro.
- Não expor histórico de veículo a FUNCIONARIO ou TI.

## Restrições do projeto

Valem todas as do `AGENTS.md`. As que este projeto toca diretamente:

- **Migrations:** SQL incrementais, sem reescrever migrations aplicadas, preservando CHECKs e triggers.
- **Organização:** sempre vem do ator. Os triggers `enforce_organization_boundary` impedem relações entre organizações diferentes.
- **Desativação:** usuários, filiais e unidades só são desativados na interface, e veículos seguem a mesma regra.
- **Abertura comum:** só descrição e impacto. A placa da Frota é a única exceção, decidida pelo dono do pedido.
- **Eventos:** ticket, evento e outbox na mesma transação.
- **Banco:** as mudanças valem para produção (`postgres`/SP), para o treino (`central_suporte_demo`) e para os testes `central_test_*`.

## Abordagens consideradas

- **A. Quatro equipes fixas, criadas por migração. Escolhida pelo dono do pedido.** O CHECK de `Team.key` passa a aceitar `FROTA` e `OBRAS`. O trigger `create_organization_teams` passa a criar as quatro equipes, e a migration as insere nas organizações existentes. A regra da placa fica presa à chave `FROTA`. É a menor mudança e reaproveita tudo o que já funciona por equipe. Uma quinta equipe exigiria outra migração pequena.
- **B. Equipes cadastráveis pelo ADMIN.** Descartada. A Frota continuaria precisando de tratamento especial, o texto de ajuda passaria a vir de cadastro e desativar equipe com chamados e técnicos criaria muitos casos de borda.

## Desenho

### Equipes

- **Chaves e nomes:** as chaves passam a ser `TI`, `ELETRICA`, `FROTA` e `OBRAS`, exibidas como "TI", "Elétrica", "Frota" e "Obras", nesta ordem.
  - No código, a lista e os rótulos ficam em `src/lib/teams.ts` (`TEAM_KEYS` e `teamLabels`).
  - A migration atualiza o CHECK, a função `create_organization_teams` e insere as equipes que faltam. Usa o mesmo id determinístico (`'team_' || md5(org || ':' || key)`) e não reescreve nada existente.
- **Texto de ajuda na abertura** (`src/components/ticket-form.tsx`), uma proposta que o dono do pedido pode ajustar:
  - Frota: "Carro, moto, caminhão: revisão, pneu, freio, pane".
  - Obras: "Reforma, pintura, alvenaria, vazamento, telhado".
- **Já funcionam com as equipes novas, sem mudança de regra:**
  - técnico por equipe;
  - fila;
  - aviso só para a equipe do chamado;
  - apoio de outra equipe;
  - mudança de equipe;
  - filtro e CSV/PDF gerencial;
  - categorias por equipe, que começam vazias e são cadastradas pelo ADMIN;
  - equipe do item de estoque.
- **Documentação:** `docs/organization-model.md` deixa de dizer "duas equipes".

### Veículo (cadastro)

- **Tabela `Vehicle`:**
  - `id`;
  - `organizationId` (obrigatório);
  - `code`, exibido como "Placa ou código" (obrigatório, normalizado, único por organização), porque a Frota também cuida de máquinas sem placa, como empilhadeira, gerador e carreta;
  - `description` (obrigatória, de 2 a 40 caracteres, por exemplo "Caminhão cara de sapo" ou "Empilhadeira do depósito");
  - `companyId` (filial, opcional, da mesma organização);
  - `active`;
  - `createdAt`.
  - Os triggers de fronteira passam a cobrir `Vehicle`.
- **Placa ou código:** ao salvar, ficam só letras e números, em maiúsculas, de 2 a 10 caracteres. Assim "ABC-1D23" vira "ABC1D23" e "EMP-03" vira "EMP03", e ABC-1234 não duplica ABC1234. Não há validação de formato de placa, porque o campo também recebe códigos internos.
  - O código é **imutável** depois de criado, porque chamados antigos apontam para o veículo. Se foi digitado errado, desativa-se e cadastra-se outro.
  - Decisão minha: segue a mesma lógica da Company imutável na Unit, e os limites também são decisão minha.
- **Exibição:** em todo lugar o veículo aparece como "CÓDIGO · descrição", por exemplo "ABC1D23 · Caminhão cara de sapo".
- **Editáveis:** descrição, filial e ativo.
- **Tela:** `/admin/veiculos`, só ADMIN, no padrão de `/admin/filiais`. Lista paginada com busca por código ou descrição, botão para criar, editar e desativar. Não há exclusão.

### Chamado ↔ veículo

- **Coluna `Ticket.vehicleId`:** opcional no banco e com FK. O trigger de fronteira garante que o veículo seja da mesma organização do chamado.
- **Abertura comum e atendimento rápido com a equipe Frota:**
  - aparece um seletor de veículo, com busca por código ou descrição, só entre veículos **ativos** da organização, de qualquer filial, porque carro circula;
  - o seletor é **obrigatório** e o servidor valida;
  - com outras equipes, o seletor não aparece e o servidor rejeita `vehicleId`;
  - os locais do chamado (filial e unidade) continuam seguindo as regras atuais de quem abre.
- **Correção:** segue exatamente a permissão de alterar categoria, que hoje vale para TI e ADMIN que veem o chamado. Gera um evento novo, `VEICULO_ALTERADO`, que guarda os ids anterior e novo nos metadados, como a categoria. Não é permitida em chamado resolvido.
  - Quem abriu e errou a placa não corrige: avisa por comentário.
  - Decisão minha: mesma regra da categoria.
- **Resolver sem veículo:** um chamado da Frota sem veículo pode ser assumido e posto em espera, mas **não pode ser resolvido**. O servidor recusa com "Informe o veículo antes de resolver.". Assim o histórico por placa não fica com buracos.
  - Decisão minha.
- **Mudança de equipe (`moveTicketTeam`):**
  - **Ao sair da Frota:** `vehicleId` é limpo, e o `EQUIPE_ALTERADA` registra `previousVehicleId`.
  - **Ao entrar na Frota:** o chamado fica sem veículo, e o detalhe mostra o aviso "Informe o veículo" para quem pode corrigir.
  - Decisão minha: não obriga escolher a placa no mesmo passo da mudança, para não complicar essa ação.
- **Detalhe do chamado:** mostra "Veículo: CÓDIGO · descrição" para quem já vê o chamado. FUNCIONARIO vê o veículo do próprio chamado.

### Histórico do veículo (ADMIN e GESTOR)

- **Lista:** `/gestor/veiculos`.
  - Mostra veículos com placa ou código, descrição, filial, situação (ativo/inativo), chamados no período e chamados abertos agora.
  - Filtros: período, filial e ativo/inativo, sempre limitados à organização do ator.
    - "Chamados no período" conta pela **data de abertura** do chamado.
    - O filtro de filial usa a **filial do veículo**, com um grupo "Sem filial" para veículos sem filial.
    - Decisão minha.
  - Paginada, com agregação em SQL parametrizado, no padrão de `analytics-query.ts`.
- **Detalhe:** `/gestor/veiculos/[id]`, uma linha por chamado do veículo com:
  - número;
  - data de abertura;
  - categoria;
  - situação;
  - responsável final;
  - tempo total até resolução, com "—" quando ainda não resolvido.
  - ADMIN tem link para o chamado. O GESTOR não tem, porque continua sem detalhe operacional.
- **Contagem:** o chamado conta para o veículo que ele tem **agora**. Correções e mudanças de equipe aparecem no histórico do próprio chamado.
  - Decisão minha: é a mesma regra do filtro de equipe atual, de `docs/metrics.md`.
- `docs/metrics.md` ganha uma seção "Veículos" com essas definições.

### Treino e implantação

- A migration roda em produção, no treino e nos testes. A ordem é a de sempre: migration antes do app (`ops/database.mjs migrate`).
- `prisma/seed-demo.ts` ganha 3 veículos fictícios, 1 técnico de Frota e 1 de Obras, e alguns chamados da Frota. O seed só pode rodar em `central_suporte_demo`.
- Recriar o banco de treino apagaria os 34 usuários criados à mão. Por isso o treino recebe só a migration e um script pontual, idempotente e restrito a `central_suporte_demo`. O script cria os mesmos dados de exemplo do seed: 3 veículos, 1 técnico de Frota, 1 de Obras e alguns chamados da Frota. Decisão minha: o seed não é rodado de novo.
- O plano entrega código, migration e script. Aplicar no treino e na produção é um passo de operação separado, feito só com OK explícito do dono do pedido naquele momento.

## Fica para quem constrói

- Nomes de componentes e arquivos, e o layout exato das telas dentro dos padrões existentes.
- Como o seletor de veículo busca as opções, por exemplo lista com filtro no cliente ou endpoint de busca. A frota deve ter algumas dezenas de veículos.
- Índices: no mínimo `Ticket(vehicleId, createdAt)` e `Vehicle(organizationId, active)`.
- Testes de permissão (TI e FUNCIONARIO não acessam `/gestor/veiculos` nem `/admin/veiculos`), de fronteira de organização, de placa obrigatória e rejeitada, de correção com evento e de mudança de equipe.
