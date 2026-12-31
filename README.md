# Central de Suporte

V1.3 funcional de uma central interna de atendimento das equipes TI, Elétrica, Frota e Obras, com operação, gestão e indicadores auditáveis. Monólito full-stack: Next.js 16.3.5, React 19.3, TypeScript strict, Tailwind CSS 4, PostgreSQL 17 e Prisma 7.10. Sem autenticação externa, serviços pagos ou APIs de IA.

## Requisitos

- Node.js **22.12+** (validado com Node.js 24) e npm.
- Docker com Docker Compose ativo.
- Porta **3000** livre para a aplicação e **54329** para o PostgreSQL. Os testes E2E usam 3100.
- Chrome local ou Chromium do Playwright para os testes de navegador.

## Iniciar do zero

No diretório do projeto:

```bash
npm ci
npm run setup:env
docker compose up -d --wait
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Abra **http://localhost:3000**. `dev` e `start` escutam só em 127.0.0.1; para expor na rede local (por exemplo, testar no celular), use `HOST=0.0.0.0 npm run dev`. O login em HTTP fora do localhost não funciona, pois `COOKIE_SECURE=false` só é aceito em localhost.

`setup:env` cria `.env` com senhas aleatórias para PostgreSQL e ADMIN, permissão de arquivo 0600 e não sobrescreve configuração existente. Para configuração manual, copie `.env.example` para `.env`, substitua os placeholders e mantenha POSTGRES_PASSWORD e DATABASE_URL consistentes. Caracteres especiais na senha dentro da URL precisam de URL encoding.

### Primeiro administrador

O username local gerado é `admin`. Consulte **INITIAL_ADMIN_PASSWORD no seu `.env`** para a senha temporária; ela não é incluída no repositório nem impressa pelo seed. INITIAL_ADMIN_NAME define o nome inicial. O seed não redefine nem promove usuários existentes e pode ser executado novamente sem alterar credenciais.

No primeiro login, crie uma senha pessoal de pelo menos 6 caracteres e entre novamente. Acesse **Usuários → Criar usuário** para cadastrar um funcionário e dois técnicos de TI. Compartilhe cada senha temporária diretamente com a pessoa. Todos devem trocar a senha no primeiro acesso. Não há contas públicas ou senhas de demonstração fixas.

O bootstrap cria o ADMIN, os setores TI, Financeiro, RH, Comercial, Administrativo e Gerência e dez categorias técnicas iniciais. Esses nomes não fazem parte das regras de permissão. Categorias são administradas em **Categorias** e nunca são exigidas do funcionário.

### Executar o build de produção local

```bash
npm run build
npm run start
```

Não execute `dev` e `start` ao mesmo tempo na mesma porta. Para mudar a porta, altere APP_URL no `.env` e use, por exemplo, `npm run dev -- --port 3001`. Reinicie o servidor após mudar variáveis.

`COOKIE_SECURE=false` é permitido somente em HTTP localhost/127.0.0.1. Acesso por outro hostname exige HTTPS e COOKIE_SECURE=true. APP_URL precisa ser a origem exata usada no navegador, pois é validada em todas as mutações.

### Banco

```bash
docker compose ps
docker compose logs db
docker compose stop
docker compose up -d --wait
```

Os dados persistem no volume `central-suporte_postgres_data`. O PostgreSQL só é exposto no loopback da máquina. **Não use `docker compose down -v`** para parar: essa opção apaga o volume. Modificar a senha no `.env` não altera uma senha já inicializada no volume; use uma mudança de senha no próprio PostgreSQL quando necessário.

Migrations são aplicadas com `npm run db:migrate`. Para evoluir o schema em desenvolvimento: edite `prisma/schema.prisma`, use `npx prisma migrate dev --name nome_da_mudanca` e regenere o cliente. Preserve as constraints SQL adicionais.

## Uso e permissões

Administrador e Gestor abrem chamado comum; o Gestor acompanha só os que abriu; o Técnico usa o atendimento rápido.

Os filtros da fila e das telas de gestão abrem na gaveta “Filtros” e são aplicados conforme você escolhe. O período “Personalizado” só é aplicado com as duas datas válidas, com a data inicial anterior ou igual à final.

| Perfil      | Acesso                                                                                                                                                                                                                                                                                                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FUNCIONARIO | Abre chamado com descrição/impacto, vê apenas os próprios, acompanha timeline e comenta.                                                                                                                                                                                                                                                                                          |
| TI          | Exibido como **Técnico** e vinculado a uma equipe (TI, Elétrica, Frota ou Obras). Vê a fila e os chamados da própria equipe, mais os de outra equipe em que foi incluído como apoio; assume novos, registra atendimento rápido, comenta. Responsável principal gerencia status, apoios, transferência e mudança de equipe. Apoios não recebem permissão de responsável principal. |
| ADMIN       | Administra pessoas, senhas e categorias; acesso operacional completo e indicadores gerenciais.                                                                                                                                                                                                                                                                                    |
| GESTOR      | Panorama gerencial, equipe, detalhes, CSV e PDF. Sem acesso à fila ou ao detalhe operacional de chamados.                                                                                                                                                                                                                                                                         |

**Equipes.** A organização tem quatro equipes técnicas, **TI**, **Elétrica**, **Frota** e **Obras**, criadas automaticamente pela migration/trigger. Na abertura comum, o funcionário escolhe "Para qual equipe é o chamado?" (obrigatório, sem opção pré-marcada); o resto do formulário não muda. No cadastro de usuário, o ADMIN escolhe a equipe do perfil Técnico (obrigatória; os demais perfis não têm equipe). O técnico não vê a fila nem abre o chamado de outra equipe, exceto enquanto estiver como apoio; ao remover o apoio, o acesso termina. O ADMIN atua em todas as equipes e filtra a fila por equipe. O responsável principal é sempre ADMIN ou técnico da equipe do chamado; técnicos de outra equipe entram como apoio ("Nome · Equipe"). Categorias técnicas pertencem a uma equipe (**Categorias** agrupa por equipe e pede a equipe ao criar).

**Veículos.** O ADMIN cadastra os veículos em `/admin/veiculos` (código “placa ou código” imutável, descrição até 40 caracteres, só desativação). Todo chamado da Frota exige um veículo, escolhido na abertura ou no atendimento rápido; mover um chamado para a Frota o deixa sem veículo (TI/ADMIN informam depois, com evento na linha do tempo) e sair da Frota limpa o veículo. Um chamado da Frota não é resolvido sem veículo, e sem veículos cadastrados a abertura para a Frota fica bloqueada até o ADMIN cadastrar um.

Chamado aberto na equipe errada: o principal ou o ADMIN escolhe a **Nova equipe** em **Mudar de equipe** e clica em **Mover chamado**. O chamado volta como NOVO, sem responsável, na fila da equipe escolhida, com a categoria limpa e os apoios mantidos; a timeline registra o evento e só a equipe de destino é avisada. O ADMIN não troca a equipe de um técnico que ainda é responsável principal de chamados não resolvidos: transfira-os antes. Atendimento rápido usa a equipe de quem registra; o ADMIN escolhe a equipe.

Fluxo: **NOVO → EM_ATENDIMENTO → AGUARDANDO → EM_ATENDIMENTO → RESOLVIDO**. Também é possível resolver diretamente de EM_ATENDIMENTO ou AGUARDANDO. Espera requer motivo; OUTRO exige detalhes. **Resolver exige a complexidade operacional e o relatório da resolução** (mínimo de 10 caracteres, até 1000): o formulário já traz a complexidade do chamado quando existe, e mudá-la ali registra o evento de classificação. A regra vale para técnico e ADMIN, inclusive no atendimento rápido, e é conferida no servidor.

**Confirmação do solicitante.** Ao resolver, o chamado fica “Resolvido, aguardando confirmação” por 3 dias. O solicitante, e só ele (os demais recebem 404), responde no detalhe: “Resolveu” confirma; “Continua com problema” exige um motivo de até 1000 caracteres e reabre o chamado (evento `REABERTO` com o motivo; volta a Em atendimento com o mesmo responsável, se ainda ativo e da equipe, ou a Novo). Um dia antes do prazo o solicitante recebe um aviso; vencido o prazo, a rotina agendada fecha o chamado como “Resolvido, fechado automaticamente”. Não passam pela confirmação os chamados anteriores à funcionalidade, os sem solicitante com conta (atendimento rápido só com nome) e os resolvidos pelo próprio solicitante. Listas e relatórios de gestão, CSV e PDF continuam mostrando “Resolvido”. Fora dessa confirmação, não há reabertura.

**Tela do chamado.** O chamado abre em três abas, escolhidas por `?aba=`: **Atendimento** (padrão: descrição, ação do momento, comentários), **Histórico** (linha do tempo) e **Detalhes**. No celular (abaixo de 700 px) as abas ficam fixas no rodapé, com a barra da ação do momento (assumir, resolver ou retomar) logo acima; no desktop são abas comuns e, em Atendimento, o técnico vê também um resumo lateral. As ações secundárias (transferir, mudar de equipe, apoios) ficam recolhidas em **Mais ações**. **Detalhes**, só para técnico e ADMIN, reúne o contexto do chamado, a equipe de atendimento, Localização, Veículo (só na Frota), Classificação técnica e Materiais. O solicitante vê apenas Atendimento e Histórico; no fim de Atendimento aparece um bloco somente de leitura com o contexto e a equipe/responsável.

Atendimento rápido: escolha uma pessoa cadastrada ou informe somente o nome de quem pediu. Selecione a filial; unidade é opcional e só aparece quando aplicável. Descreva e inicie. Pessoas cadastradas preenchem a localização principal automaticamente, com alteração permitida pelo TI. O modo textual não cria conta nem inventa setor. Impacto BAIXO vem selecionado e pode ser alterado.

Somente o ADMIN cria/edita usuários. A V1 utiliza exclusivamente desativação, mesmo para usuários sem histórico. Chamados antigos mantêm referências válidas. Alterações cadastrais encerram sessões existentes para aplicar permissões imediatamente. ADMIN não pode desativar ou rebaixar a própria conta. Outro ADMIN pode transferir atendimentos de técnicos desativados.

### Estoque

Estoque único de ferramentas e materiais de manutenção, organizado por equipe. FUNCIONARIO não acessa. Técnicos de qualquer equipe pegam/devolvem ferramentas e registram materiais no chamado de que participam (até 48 horas após a resolução) ou fora dele, com foto obrigatória da autorização. Uso acima do saldo não trava o trabalho: marca **Conferir saldo**. O autor pode estornar lançamentos por 24 horas.

ADMIN marca técnicos como **Responsável de estoque** (recomenda-se um por equipe). Eles e o ADMIN cadastram/editam/desativam itens, dão entrada, ajustam contagens com motivo, devolvem ferramentas de outros e estornam a qualquer momento. GESTOR/ADMIN conferem autorizações e acessam relatórios em tela, CSV e PDF. A foto só é visível para seu autor, GESTOR e ADMIN. JPEG/PNG/WebP até 4 MB são reduzidos no navegador e recomprimidos para WebP sem metadados no servidor (alvo de 400 KB, teto de 2 MiB). Fotos conferidas são removidas após um ano; questionadas só um ano após encerramento. Histórico permanece.

Ao chegar ao mínimo, abre um único alerta por queda, com contador **Acabando**; entrada acima do mínimo encerra-o. TI/GESTOR/ADMIN podem marcar **Pedido já feito ao financeiro**. O pedido continua fora do sistema. Sem preço, fornecedor, compras ou estoque por filial.

## Atualizar uma instalação existente

Preserve o `.env`, o volume e todas as migrations anteriores. Com a aplicação parada:

```bash
npm ci
docker compose up -d --wait
npm run db:generate
npm run db:migrate
npm run db:seed
npm run build
npm run start
```

A migration **202609180004_management** adicionou gestão. A nova migration incremental **202609190001_organization_locations** cria Organization, Company, Unit, permissões adicionais, identidade do solicitante e índices/constraints de isolamento. Não recria tabelas existentes nem remove dados. Todos os dados anteriores são associados à organização inicial. Nenhuma filial real é inventada: usuários e chamados antigos permanecem sem Company até configuração/correção explícita. Antes de novas aberturas, cadastre filiais reais e associe os funcionários. Os históricos continuam acessíveis. O seed é idempotente e não muda senhas existentes. **Nunca execute `prisma migrate reset` no banco de aplicação.**

## Gestão e operação na V1.2

- **Gestão — `/gestor`**: volumes de abertura/resolução, posição atual do backlog, média/mediana e amostra dos tempos, evolução, demanda por setor/categoria/complexidade, espera por motivo e dez pendências mais antigas.
- **Equipe de TI — `/gestor/equipe`**: lista alfabética paginada, responsabilidade principal, resolução final, apoio histórico, carteira atual, complexidade e tempos de ciclo. Clique no nome para as distribuições e chamados do técnico.
- **Filiais — `/admin/filiais`**: organização atual, CNPJ validado localmente, criação, edição e ativação/desativação.
- **Unidades — `/admin/unidades`**: subdivisões físicas opcionais, com filtro por filial.
- **Gestão de filiais — `/gestor/filiais`**: comparação por volume, resoluções, backlog, tempos e categoria frequente; detalhe com navegação por unidade/categoria até os chamados.
- **Veículos — `/gestor/veiculos`**: ADMIN e GESTOR veem chamados no período (pela data de abertura) e abertos agora por veículo, com filtro de filial do veículo e situação; o histórico de cada veículo lista os chamados, com link para o chamado só para ADMIN. Definições em `docs/metrics.md` § Veículos.
- **Veículos — `/admin/veiculos`**: só ADMIN; cadastrar, editar a descrição e ativar/desativar. O código não muda depois de criado.
- **Categorias — `/admin/categorias`**: criar, renomear, ativar e desativar. Categorias inativas permanecem em históricos e relatórios.
- **Chamado — `/chamados/[id]`**: TI/ADMIN classificam categoria e complexidade; cada alteração gera evento. Funcionários continuam abrindo apenas com descrição e impacto.
- **Fila — `/chamados`**: filtros todos/novos/meus/aguardando, categoria, setor, impacto e complexidade; busca por número, solicitante e descrição no servidor.
- **Início do TI**: novos na fila, meus em atendimento, meus aguardando, resolvidos hoje e apoios atuais. Atendimento rápido continua destacado no celular.

Filtros gerenciais combináveis: equipe (equipe atual do chamado), filial e unidade dependente, Hoje, Últimos 7 dias, Últimos 30 dias, Este mês, Mês anterior ou datas personalizadas, setor, técnico, categoria, complexidade e status. URLs conservam filtros e paginação. CSV em **Exportar CSV** usa os mesmos filtros, inclui a coluna Equipe, UTF-8/BOM, `;`, datas UTC e durações em segundos, com proteção contra fórmulas.

**Leia [docs/metrics.md](docs/metrics.md) para as definições exatas.** Aberturas usam `createdAt`; resoluções usam `resolvedAt`; backlog é sempre atual e não é limitado pelo período. A primeira resposta é o primeiro evento ASSUMIDO. Tempo ativo de ciclo soma intervalos EM_ATENDIMENTO, excluindo NOVO e AGUARDANDO; não é hora trabalhada. Apoios e participações principais são distintos; só o responsável final recebe uma resolução. Ciclos sem histórico suficiente não recebem tempos inventados.

**PDF.** Cada tela gerencial (Panorama, Filiais e detalhe, Equipe e detalhe do técnico, Chamados) tem **Baixar PDF**, em `GET /gestor/relatorio?tela=...`, somente leitura, para ADMIN e GESTOR, com os mesmos filtros da tela (inclusive equipe). O documento traz organização, título, período, filtros, data/hora de geração em `APP_TIMEZONE` e quem gerou; indicador indisponível aparece como "—". Os gráficos viram tabelas. O PDF de Chamados tem no máximo 2.000 linhas: acima disso o próprio PDF avisa o corte e indica o CSV. Decisão de dependência: [pdfkit](https://pdfkit.org) 0.20.2 (JavaScript puro, sem binário nativo nem navegador headless, compatível com o container somente leitura e sem root) gera o arquivo no servidor com a fonte Helvetica padrão do PDF, sem requisições externas e com acentuação em português; foi a única dependência de produção adicionada e é empacotada pelo webpack no build standalone.

`APP_TIMEZONE` centraliza exibição e períodos, padrão **America/Belem**. Configure outro fuso IANA no `.env` e reinicie o servidor, se necessário. O banco mantém UTC.

### Política de senha

Todos os caminhos (criação, redefinição, primeiro login e alteração voluntária) aceitam **6–128 caracteres**, inclusive `123456`, `456789`, `allan01` e `senha123`. Não há restrição a números nem exigência de composição. Argon2id, limitação de login, troca obrigatória e revogação de sessões permanecem ativos. Esses exemplos ilustram o formato; não são contas ou senhas cadastradas pelo projeto.

### Demonstração separada, opcional

Para visualizar os indicadores com 60 chamados fictícios em diferentes períodos, categorias, complexidades, esperas, apoios e quatro técnicos (um inativo):

```bash
npm run demo:setup
npm run build
npm run demo:start
```

Abra **http://localhost:3002**. O comando cria **somente `central_suporte_demo`**, separado do banco real, e `.env.demo` ignorado pelo Git. Pode coexistir com a aplicação na porta 3000. O setup atualiza a demonstração existente sem redefinir senhas: quatro filiais, duas sem unidades e duas com duas unidades cada; seis atendimentos rápidos adicionais incluem pessoas sem conta. CNPJs são sintéticos com verificadores válidos, sem consultas externas. Não use esse seed em produção. As proteções exigem banco com sufixo `_demo` e `SEED_DEMO=true`.

- ADMIN: `demo.admin`; senha inicial em `INITIAL_ADMIN_PASSWORD` de `.env.demo`.
- GESTOR: `demo.gestor`.
- TI: `demo.carlos`, `demo.luiza`, `demo.giovanni`; `demo.inativo` não pode entrar.
- Funcionários: `demo.ana`, `demo.pedro`, `demo.julia`.
- As contas não administrativas usam a senha aleatória `DEMO_PASSWORD` de `.env.demo`. Todos os usuários ativos precisam trocar a senha no primeiro login. O seed não redefine senhas ao ser executado novamente.
- Frota: o seed novo também cria 3 veículos fictícios (`ABC1D23`, `EMP03`, `CAM01`), os técnicos `demo.frota` (equipe Frota) e `demo.obras` (equipe Obras) e 4 chamados da Frota, um resolvido. Para um banco demo que já existe e tem usuários criados à mão, use `prisma/demo-fleet.ts` (`SEED_DEMO=true node --env-file=.env.demo --import tsx prisma/demo-fleet.ts`; o script só importa `dotenv/config`, que lê `.env`, então o `.env.demo` entra por `--env-file` e não sobrescreve variáveis já definidas): ele cria só esses dados, é idempotente (não repete veículos, usuários ou chamados, não altera nem apaga nada) e se recusa a rodar sem `SEED_DEMO=true` ou fora do banco exatamente `central_suporte_demo`. Nunca rode no banco de produção.

## Modelo de dados

Estoque: `StockItem` (saldo/posse atual), `StockMovement` (histórico imutável com snapshots de equipes e requestId), `StockPhoto` (binário no PostgreSQL), `StockReview` (conferências só de acréscimo), `StockAlert` (ciclo de mínimo/pedido) e `StockItemAudit` (auditoria do cadastro). `User.stockKeeper` marca responsáveis; `PushDelivery` referencia um evento de chamado ou um alerta de estoque, exclusivamente.

- **Organization**: grupo/cliente da instalação, estado e timestamps.
- **Company**: CNPJ/pessoa jurídica, chamada Filial, com nome de exibição, razão social opcional, estado e timestamps.
- **Unit**: subdivisão física opcional da Company, nome, código e estado.
- **UserCompanyAccess / UserUnitAccess**: permissões adicionais normalizadas.
- **User**: organização, Company principal, Unit opcional, nome, username único normalizado, hash de senha, setor, perfil, estado, troca obrigatória e timestamps.
- **Department**: cadastro próprio, nome único e estado; preparado para administração futura.
- **Session**: hash do token, usuário, criação e expiração absoluta de 8 horas.
- **LoginThrottle**: contador persistente por username; máximo de 10 tentativas por janela de 15 minutos. Entrar com sucesso limpa o contador.
- **Team**: equipe da organização (chave TI, ELETRICA, FROTA ou OBRAS, nome e estado), criada por trigger para cada Organization. `User.teamId` é obrigatório para o perfil TI (Técnico) e nulo nos demais; `Ticket.teamId` é obrigatório; `Category.teamId` define a equipe da categoria.
- **Category**: nome único por organização e equipe (também normalizado no banco), ativa/inativa e data de criação; referências históricas restritivas.
- **Ticket**: organização, Company, Unit opcional, registrador, solicitante User opcional e snapshot do nome; categoria e complexidade opcionais, número sequencial, descrição, impacto, solicitante, setor na abertura, responsável principal, status, origem, motivo/detalhe de espera, criação/início/resolução.
- **TicketParticipant**: relação normalizada de apoios, com unicidade por chamado/técnico.
- **TicketEvent**: ator, técnico de destino, tipo, status anterior/novo, categoria/complexidade anterior/nova, motivo, nota, metadata auxiliar, timestamp e sequência de ordenação.
- **TicketComment**: autor, conteúdo, chamado e horário.
- **UserAudit**: criação/alterações administrativas e mudanças de senha sem registrar senhas ou hashes nos metadados.

FKs restritivas protegem o histórico. Índices cobrem fila, solicitante, responsável, setor, eventos e sessões. CHECK constraints garantem coerência entre status, responsável, início, resolução e motivo de espera. A atribuição usa UPDATE condicional e as outras mudanças usam lock de linha; eventos e mudança de estado pertencem à mesma transação.

## Segurança

- Argon2id: 64 MiB, 3 iterações, paralelismo 1. Senhas entre 6 e 128 caracteres.
- Tokens de sessão aleatórios de 256 bits; somente SHA-256 persiste. Cookies HttpOnly/SameSite=Lax e Secure em HTTPS.
- Em HTTPS, o cookie de sessão usa `__Host-`; o primeiro deploy encerra as sessões existentes e exige novo login.
- Validação Zod e autorização no servidor por operação. Usuário/role da sessão são consultados no banco, nunca confiados ao formulário.
- Server Actions e endpoints de subscription push validam Origin contra APP_URL; ações também mantêm a proteção nativa do Next.js.
- Sem operações destrutivas via GET, sem signup, sem exclusão de histórico e sem stack traces nas mensagens ao usuário.
- Cabeçalhos contra iframe/sniffing; CSP por requisição com nonce e `strict-dynamic` via `src/proxy.ts`, sem `unsafe-inline` em scripts (estilos inline ainda permitidos) e `worker-src 'self'`.
  `/sw.js` recebe CSP mínima estática.
- Não registrar segredos nem cachear dados privados. Login: em produção, 10 tentativas/15 min por conta+IP, 50 tentativas/15 min por conta (todos os IPs) e 100 tentativas/15 min por IP recebido exclusivamente do Caddy (IPs corporativos compartilhados), com IPv6 agrupado por /64 nos limites por IP; fora de produção, 10 tentativas/15 min por conta. Troca de senha: 10 tentativas/15 min por usuário, zeradas ao concluir; a senha atual é conferida antes de calcular o hash da nova.
  Risco residual aceito: ~5 IPs ou IPv6 rotativo ainda podem bloquear temporariamente uma conta; força bruta distribuída limitada a 50 tentativas/15 min por conta. Monitorar 429 recorrentes e preferir senhas além de PINs numéricos para ADMIN. Proteção volumétrica depende da infraestrutura.

## API de leitura

Sistemas externos leem chamados, indicadores e equipes por `GET /api/v1/`. A API não altera nada. Desenho e campos: `docs/superpowers/specs/2026-12-31-api-leitura-design.md`.

Criar a chave: o ADMIN abre `/admin/chaves-api`, cria a chave para o sistema e a guarda em cofre. A chave é mostrada uma única vez, na criação. A Central guarda o hash e um prefixo de 11 caracteres; revogar a chave corta o acesso na hora. Depois de um restore de backup, crie as chaves de novo.

Exemplos (troque `$CENTRAL_URL` pela URL da Central e `$CENTRAL_API_KEY` pela chave do sistema):

```bash
# Lista de chamados (filtros opcionais: status, equipe, responsavel, filial, criado_de, criado_ate, alterado_desde, apos, limite)
curl -H "Authorization: Bearer $CENTRAL_API_KEY" "$CENTRAL_URL/api/v1/chamados?status=AGUARDANDO&limite=20"

# Detalhe de um chamado pelo número
curl -H "Authorization: Bearer $CENTRAL_API_KEY" "$CENTRAL_URL/api/v1/chamados/1234"

# Indicadores (periodo: hoje, 7dias, 30dias, mes, anterior, personalizado; equipe: chave da equipe)
curl -H "Authorization: Bearer $CENTRAL_API_KEY" "$CENTRAL_URL/api/v1/indicadores?periodo=7dias&equipe=TI"

# Equipes e técnicos
curl -H "Authorization: Bearer $CENTRAL_API_KEY" "$CENTRAL_URL/api/v1/equipes"
```

Parâmetro desconhecido, repetido ou vazio dá 400. Limite: 120 consultas por minuto por chave.

| Status | Quando                                                                      | Corpo                                              |
| ------ | --------------------------------------------------------------------------- | -------------------------------------------------- |
| 200    | Consulta válida                                                             | Dados em JSON                                      |
| 400    | Parâmetro inválido, desconhecido, repetido ou vazio                         | `{"erro":"Parâmetros inválidos."}`                 |
| 401    | Chave ausente, malformada, desconhecida ou revogada, ou organização inativa | `{"erro":"Não autorizado."}`                       |
| 404    | Chamado inexistente ou de outra organização                                 | `{"erro":"Chamado não encontrado."}`               |
| 429    | Mais de 120 consultas por minuto (com `Retry-After`)                        | `{"erro":"Limite de consultas excedido."}`         |
| 500    | Falha interna                                                               | `{"erro":"Não foi possível concluir a operação."}` |

## Testes e verificações

Com Docker/PostgreSQL ativo:

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
npm audit
```

Os testes criam um **banco temporário exclusivo** no mesmo PostgreSQL, aplicam todas as migrations e o removem ao terminar. Não alteram os dados reais. O usuário de conexão precisa de permissão CREATEDB; o usuário local do Compose possui essa permissão. Em caso de interrupção abrupta, pode sobrar um banco `central_test_*` para remoção manual após confirmar que nenhum teste o utiliza.

`npm test` aceita arquivos como argumento (`npm test -- tests/management.test.ts`), útil durante o desenvolvimento; sem argumento roda a suíte inteira. Cobre: autenticação, senha incorreta, usuário inativo, sessão expirada/revogada, troca obrigatória, IDOR, permissões administrativas, criação/normalização de usuários, claim concorrente, status, espera/retomada, apoio, transferência, comentário, atendimento rápido, preservação de histórico e limitação de login. A suíte gerencial cobre senhas/PINs, categorias, complexidade, permissões, transferências, apoios, esperas múltiplas, coortes, filtros, mediana, timezone, CSV e paginação.

`npm run test:e2e`: inicia build de produção na porta 3100, executa o cenário real pelo navegador (desktop e viewport mobile), valida área administrativa, GESTOR, timeline, manifest, ícones, cabeçalhos e rejeição de POST de outra origem. O cenário cobre as equipes: cadastro de técnico com equipe, abertura com escolha de equipe, fila isolada por equipe, apoio entre equipes e download do PDF gerencial. Também executa axe para regras WCAG A/AA nas telas de login, administração (inclusive o cadastro com equipe), funcionário (inclusive a abertura com escolha de equipe), detalhe resolvido e atendimento rápido, panorama, equipe e detalhes gerenciais. Valida classificação técnica, filtros e CSV no navegador. Usa Chrome local quando encontrado. Caso contrário, instale apenas o navegador de teste com `npx playwright install chromium`. Screenshots e traces de falhas ficam em `test-results/`.

O E2E executa o app na porta 3100 com `RELEASE_NOTES_DISABLED=true` (ignorado quando `APP_ENV=production`) e uma segunda instância na porta 3101 para `tests/e2e/novidades.spec.ts`. O projeto E2E `frota` usa a porta 3102 com `ENABLED_TEAMS_OVERRIDE=TI,ELETRICA,FROTA,OBRAS`, ignorado quando `APP_ENV=production`.

Validação da entrega: **129 testes de integração e 6 testes E2E**, lint sem avisos, TypeScript sem erros, build de produção aprovado e auditoria npm sem vulnerabilidades conhecidas. As verificações automáticas de acessibilidade não substituem uma avaliação manual completa com tecnologias assistivas.

`npm audit` verifica dependências. Overrides de deepmerge-ts 8.0.2 e mysql2 3.24.4 corrigem avisos transitivos do Prisma CLI, validados com generate/migrations/testes/build.

## PWA

Manifest em `/manifest.webmanifest`, ícones PNG 192/512 e maskable, display standalone, tema e background locais. O service worker prepara instalação, recebe Web Push e abre o chamado, sem interceptar/cachear páginas privadas. Web Push opcional via VAPID; sem operação offline. A opção de instalar depende do navegador, HTTPS (ou localhost) e critérios próprios da plataforma. No iOS, utilize “Adicionar à Tela de Início”.

## Estrutura

```text
src/app/                 Rotas, layouts, Server Actions, estilos e manifest
  (private)/             Início, chamados, atendimento rápido, admin e gestor
  login/                 Login fechado
  alterar-senha/         Troca obrigatória ou voluntária
src/lib/auth-service.ts  Hash, login, sessões, expiração e senha
src/lib/auth.ts          Proteção das páginas/actions
src/lib/services.ts      Regras, permissões, transações e auditoria
src/lib/validation.ts    Schemas de entrada
src/lib/access.ts        Ator autenticado e organização ativa
src/lib/organization-service.ts  Filiais, unidades e permissões de localização
src/lib/cnpj.ts          Normalização e validação local de CNPJ
src/lib/analytics-*.ts   Consultas parametrizadas e agregações PostgreSQL
src/lib/period.ts        Datas civis e filtros de período
src/lib/config.ts        Configuração central de timezone
src/lib/csv.ts           Serialização segura da exportação
docs/metrics.md          Contrato e limitações dos indicadores
docs/organization-model.md  Modelo organizacional, identidade e migração
src/components/         Formulários acessíveis e componentes visuais
prisma/                  Schema, migrations e bootstrap
scripts/                 Configuração segura e execução isolada de testes
tests/                   Integração real com PostgreSQL e E2E Playwright
public/                  Ícones e service worker sem cache privado
AGENTS.md                Regras para manutenção por futuros agentes
```

Decisões: componentes locais pequenos em vez de uma dependência completa de UI; fontes do sistema sem requests externos; datas UTC com exibição no APP_TIMEZONE; paginação de chamados, equipe e comentários em 20 e eventos em 30 registros. Gráficos SVG/CSS com tabela acessível, sem biblioteca adicional. Dev/build usam Webpack, opção estável do Next.js 16, porque o Turbopack não conseguiu abrir uma porta interna de processamento de CSS no ambiente restrito de desenvolvimento. A busca de pessoas acontece no servidor, limitada a 15 resultados por consulta e ao escopo da organização. Refine nome/setor para localizar uma pessoa. Telas operacionais verificam revisões a cada cinco segundos e atualizam componentes automaticamente; veja o contrato abaixo.

## Limitações deliberadas

Não há ranking, score, horas individuais, percentual de utilização, SLA, custo, jornada ou indicação automática de sobrecarga: faltam dados confiáveis para calculá-los. O backlog, as esperas e a complexidade dão contexto para análise humana. Classificações/status são os atuais, mesmo quando o período é passado; não há reconstrução histórica desses filtros. GESTOR consulta dados gerenciais e exporta, mas o detalhe operacional permanece reservado ao TI/ADMIN e ao solicitante autorizado.

Exportações usam snapshot consistente e lotes de 500, com timeout de dois minutos; intervalos grandes podem exigir uma seleção menor. A disponibilidade de métricas depende dos eventos preservados. O sistema continua sem e-mail/WhatsApp/SMS, reabertura (além da recusa na confirmação do solicitante) ou chat em tempo real.

## Organização e solicitantes

Veja [docs/organization-model.md](docs/organization-model.md) para o contrato completo. A estrutura é **Organization → Company → Unit opcional**. A instalação tem uma única organização, definida pelo servidor em `APP_ORGANIZATION_ID` (padrão `initial-organization`), sem escolha de tenant no login. O login agora contém somente o formulário central com usuário, senha e Entrar.

No cadastro de funcionário, informe a filial principal; setor permanece obrigatório e unidade é opcional. Companies adicionais e restrições de Units ficam em uma seção expansível. TI atende todas as filiais da organização. Com uma única Company autorizada, o funcionário não recebe seletor na abertura.

`openedByUserId` identifica quem registrou. `requesterId` mantém a relação opcional com o solicitante cadastrado, e `requesterName` preserva o nome no momento da abertura. Sem conta, basta informar um nome no Atendimento Rápido e escolher filial. Busca, histórico, métricas e CSV incluem esses chamados normalmente.

CSV inclui filial/CNPJ/unidade, registrador, solicitante cadastrado, nome manual e a identificação amigável preservada. Todos os filtros e consultas são limitados à organização autenticada, e o banco rejeita relacionamentos entre organizações. Os testes também aplicam a migration sobre registros no formato V1 para verificar preservação.

Decisões explícitas: usernames e números de chamados continuam globalmente únicos; `requesterId` mantém seu nome anterior e equivale a requesterUserId. A Company de uma Unit é imutável após sua criação para preservar a localização histórica. Campos Company e openedBy podem ser nulos em registros legados sem informação confiável; novas aberturas exigem ambos. Não foi implementado SaaS comercial nem troca de organização.

## Atualização automática e Web Push — V1.3

A atualização operacional usa **polling leve de revisão a cada 5 segundos em desenvolvimento e 30 segundos em produção**, sem WebSocket, SSE ou infraestrutura adicional. Triggers de `TicketEvent` incrementam revisões dentro da transação: organização para TI/ADMIN, próprios chamados para FUNCIONARIO. O endpoint autenticado `/api/operacao/revisao` devolve apenas a revisão autorizada, acrescida da data local para renovar contadores na virada do dia. Criação, atribuição/transferência, status, apoio, comentário e resolução atualizam fila, detalhe e contadores. Categoria/localização também invalidam a visão.

`router.refresh()` atualiza os componentes de servidor e preserva URL, filtros e estado React/posição quando possível. A consulta pausa em aba oculta; falhas têm espera progressiva até 120 s e retomada ao voltar à tela/conexão. Durante edição, exibe atualizações disponíveis e preserva o rascunho. Gestão não faz polling. É atualização quase em tempo real, com intervalo normal de cinco segundos em desenvolvimento e 30 segundos em produção; uma aba suspensa pelo sistema operacional retoma ao ficar visível. Os contadores de revisão evitam varrer históricos e respeitam a ordem de commits concorrentes.

### Configurar VAPID

```bash
npm run db:generate
npm run db:migrate
npm run push:keys -- .env mailto:ti@empresa.com
# Para a instalação demo, com chaves independentes:
npm run push:keys -- .env.demo mailto:ti@empresa.com
npm run build
npm run start
```

Use seu contato público real. O comando grava `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT` diretamente no arquivo ignorado pelo Git, com permissão 0600, e não imprime chaves. Não sobrescreve configuração existente. Preserve o par nas próximas execuções: trocar as chaves exige reativação nos dispositivos. Não use `NEXT_PUBLIC_*` para a chave privada. Sem as três variáveis, a operação funciona e a interface informa que notificações não estão configuradas. Configuração parcial/inválida impede inicialização do worker. `PUSH_WORKER_ENABLED=false` suspende o worker persistente fora da Vercel (os testes usam isso); padrão é ativo. Na Vercel, o despacho usa `after()` e a rota agendada.

Não há SaaS contratado ou SDK Firebase/Supabase. **Web Push padrão precisa da conexão aos servidores de entrega do navegador** (Google/FCM, Mozilla, Apple ou Microsoft); funcionar sem qualquer servidor externo é incompatível com Web Push. A aplicação envia diretamente a esses endpoints usando VAPID e criptografia padrão. A allowlist aceita somente HTTPS nos hosts nativos previstos em `src/lib/push-config.ts`, bloqueando URLs arbitrárias/SSRF. Um navegador com outro provedor precisa de validação e inclusão explícita.

### Dispositivos e privacidade

A ação **Ativar notificações** aparece nas telas autenticadas, inclusive para GESTOR; jamais pedimos permissão no carregamento. Permitido, negado, não solicitado, indisponível e não configurado têm estados próprios. O usuário pode desativar o dispositivo. Há até 20 subscriptions ativas por usuário; cada vínculo persiste User + Organization, sem aceitar esses IDs no corpo da requisição. `/api/push/subscriptions` exige sessão, valida Origin nas mutações, JSON estrito e tamanho limitado. Somente a chave VAPID pública é retornada ao navegador.

Ao voltar à mesma conta, um dispositivo já ativo é associado à sessão atual sem novo pedido de permissão; endpoints rotacionados/desativados exigem reativação. Logout remove os vínculos daquela sessão/dispositivo; mudança de senha ou cadastro desativa os vínculos do usuário. Sessão naturalmente expirada não cancela o opt-in push: receber avisos com o app fechado é intencional; abrir o chamado exige autenticação. Desativação de usuário/organização e permissões são verificadas novamente antes do envio. Troca de conta no mesmo navegador desfaz a subscription anterior. Endpoints e chaves de dispositivos são dados sensíveis e não entram em logs ou CSV.

Payload: número do chamado, tipo do evento e filial; sem descrição, comentário ou nome de pessoa. O clique passa por `/notificacoes/[id]`, conserva o destino durante login/troca obrigatória e aplica as permissões normais do chamado. Não aceita redirecionamento externo.

### Destinatários

| Evento                               | Destinatários                                                      |
| ------------------------------------ | ------------------------------------------------------------------ |
| Novo chamado normal                  | Técnicos ativos da equipe do chamado                               |
| Chamado movido de equipe             | Técnicos ativos da equipe de destino                               |
| Transferência                        | Novo responsável                                                   |
| Apoio adicionado                     | Técnico adicionado                                                 |
| Comentário do solicitante cadastrado | Responsável e apoios atuais                                        |
| Comentário de TI/ADMIN               | Solicitante cadastrado                                             |
| Resolução                            | Solicitante cadastrado                                             |
| Material chegou ao mínimo            | Técnicos de todas as equipes, gestores e ADMIN (uma vez por queda) |

Sempre excluímos o autor. Atendimento Rápido não dispara alerta coletivo; solicitante textual nunca recebe push. GESTOR não recebe links operacionais aos quais não tem acesso. Apoio removido, assumir e mudanças intermediárias de status atualizam telas, mas não geram push extra.

### Entrega, falhas e migração

A migration incremental `202609190002_realtime_push` adiciona revisões, `PushSubscription` e `PushDelivery`, com constraints e proteção organizacional. Nenhum evento histórico gera alerta retroativo. Não altera chamados, senhas ou indicadores existentes.

`recordTicketEvent` grava outbox e evento na mesma transação. Com `APP_HOSTING=vercel`, `after()` despacha após a mutação confirmada e `GET /api/operacao/agendada` (Bearer `CRON_SECRET`) retoma pendências e executa limpeza via Vercel Schedules a cada 15 min. Lease, retry e revalidação permanecem. Sem modo Vercel, `src/instrumentation.ts` inicia os workers no processo Node persistente; parar o servidor pausa o envio e pendências retomam no reinício.

Cada lote reserva até 20 entregas com `FOR UPDATE SKIP LOCKED`, lease de dois minutos e token de posse. Timeout de envio: 10 s; até cinco tentativas com espera exponencial/jitter, somente para rede/429/5xx. 404/410 desativam subscription; outras falhas permanentes encerram a entrega. Destinatários/permissions são conferidos antes de enviar. Entregas com mais de 24 h são canceladas; o serviço push recebe TTL de uma hora. Registros técnicos de entrega têm retenção de sete dias; timeline permanece preservada. IDs/status de falhas são registrados sem endpoints, conteúdo ou credenciais.

Unicidade evento/subscription, reserva concorrente, tópico/tag estável e recibos locais opacos no service worker reduzem duplicatas. Uma falha após o provedor aceitar e antes de gravar sucesso ainda pode gerar reenvio: não prometemos entrega exatamente uma vez. Sem IndexedDB, a deduplicação local depende do tag da notificação ainda visível. Recebimento pelo provedor não comprova leitura/exibição; não há recibos de leitura.

### Validação e HTTPS

Integração usa PostgreSQL real e transporte push controlado para testar destinatários, rollback, concorrência, retries e invalidação sem enviar tráfego externo. E2E cobre atualização entre sessões, contadores, mobile, rascunhos, permissão por clique, endpoints e retorno ao chamado após login, além dos fluxos anteriores. Testes geram chaves efêmeras e desabilitam o worker real.

A entrega real com aplicação fechada/tela bloqueada precisa de validação em dispositivos reais com HTTPS, `APP_URL` correto, `COOKIE_SECURE=true`, contato VAPID e saída de rede liberada. Localhost permite desenvolvimento, mas HTTP pelo IP da rede não é contexto seguro. No iPhone/iPad, use o app instalado na Tela de Início e ative por toque; confira a [documentação WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). A decisão de exibir e o prazo final pertencem ao navegador/sistema operacional; modos de economia, foco e permissões podem interferir. Não há garantia de aviso instantâneo.

## Produção Vercel + Supabase

Alvo atual do MVP: Vercel Hobby (`gru1`, Fluid compute) + Supabase Free (`sa-east-1`), sem copiar o banco local. Siga **[docs/production.md](docs/production.md)**: Production isolada de Preview, Data API desligada, app limitado pelo pooler de transação 6543, CA pública em `DATABASE_SSL_CA`, migrations pelo dono em 5432 e ordem backup → migrations → deploy manual. Projetos e deploy exigem a participação do dono (Tarefa 7); preparar o repositório não publica o app. Push, upload e isolamento REST precisam de prova no destino.

## Produção em VPS (alternativa)

Docker multi-stage/standalone, PostgreSQL privado e Caddy HTTPS em `compose.production.yaml`, separados do ambiente local e demo. Use `.env.production.example` e siga **[docs/production.md](docs/production.md)** para configuração, migrations, bootstrap, releases, healthcheck, backup/restore protegido e rollback da aplicação. O processo Next.js permanece ativo para o worker Web Push. Nenhum deploy externo é feito pelo projeto; não executar seed fictício em produção.
