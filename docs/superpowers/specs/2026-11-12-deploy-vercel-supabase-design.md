# Deploy na Vercel + Supabase (MVP) — desenho

## Intenção

Colocar a Central de Suporte no ar sem pagar servidor. O custo de uma VPS foi o motivo da troca. O alvo passa a ser a **Vercel grátis (Hobby)** para o app Next.js e o **Supabase grátis** para o PostgreSQL. O uso é pessoal, não comercial, por decisão do dono do projeto. O objetivo agora é um **MVP funcional**: o sistema inteiro, com as regras atuais, rodando na internet.

Sucesso significa:
- de 10 a 15 pessoas no pico conseguem usar o sistema o mês inteiro sem estourar os limites grátis;
- push e estoque funcionam;
- o banco não fica exposto pela API do Supabase.

## Metas

- O app roda na Vercel e o banco no Supabase. Os dois ficam em São Paulo: Vercel `gru1`, Supabase `sa-east-1`.
- Regras de negócio, permissões, histórico somente de acréscimo, estoque e isolamento por organização ficam **inalterados**.
- O consumo cabe no plano grátis com folga para 15 pessoas.
- O Supabase não é pausado por inatividade.

## Fora do MVP (fica para depois)

- Backup automático para uma nuvem gratuita. Até lá, o backup é manual (`supabase db dump`) antes de cada migration.
- A tela de espaço do banco para o ADMIN.
- Domínio próprio. Por enquanto vale o endereço `*.vercel.app`.
- Remover os arquivos da VPS (Docker, Caddy, scripts em `ops/`). Eles ficam no repositório, sem uso.

## O que não pode acontecer (anti-metas)

- Tabelas acessíveis pela API automática do Supabase (`anon`/`authenticated`).
- Um deploy de preview da Vercel apontando para o banco de produção.
- O app no ar com o banco ainda numa migration antiga.
- Estourar o limite mensal da Vercel. No Hobby isso bloqueia o recurso por 30 dias, ou seja, o sistema fica fora do ar.
- Trocar o outbox persistido de push por um envio direto sem registro, o que é proibido pelo AGENTS.md.

## Limites dos planos (conferidos em 2026-11-12)

| Serviço | Limite que importa |
|---|---|
| Vercel Hobby | ~1 milhão de invocações e ~4 h de CPU ativa por mês. O limite de 1 milhão vale com Fluid compute ligado; sem ele, vale o limite antigo de 100 mil. |
| Vercel Hobby | Corpo da requisição de no máximo **4,5 MB**, fixo. Função com duração máxima de 300 s. |
| Vercel Hobby | Agendamento: "Schedules" permite no máximo **1 a cada 15 min**. As Cron Jobs antigas, só 1 por dia. |
| Supabase Free | 500 MB de banco (média do mês). Disco fixo de 2 GB; com 95% ocupados o banco fica só leitura. |
| Supabase Free | Pausa após ~1 semana de pouca atividade. Sem backup automático. |

## Decisões (do dono do projeto)

- Usar os planos grátis das duas plataformas.
- Atualização automática das telas a cada **30 s em produção**, no lugar de 5 s.
- Backup fica para depois.
- O Supabase precisa de uma rotina contra a pausa. O espaço do banco precisa ser acompanhado; no MVP, sem tela.

## Decisões do desenho (não do dono do projeto)

- **Espaço:** a Vercel Hobby guarda logs por pouco tempo. Por isso a conferência mensal usa o **painel de uso do Supabase** (tamanho do banco e do disco). A linha de log da rotina é só um extra.
- **Push quando `after()` não termina** (timeout ou instância encerrada): o item continua no outbox e sai na rodada seguinte, com até 15 min de atraso. Isso é aceito porque o caso é raro.
- **Pool:** `max: 2` por instância. Quem implementar verifica que nenhum caminho faz uma consulta por `db` dentro de um `$transaction`, o que poderia travar o pool sob concorrência do Fluid compute.
- **Deploy de produção manual pela CLI**, para garantir a ordem backup → migration → app.

## Como fica

### 1. Tarefas periódicas viram um endpoint agendado

Hoje `src/instrumentation.ts` liga dois `setInterval`:
- o worker de push (`startPushWorker`, a cada 5 s, com limpeza de `PushDelivery`/`PushSubscription` a cada hora);
- a limpeza de fotos (`startStockMaintenance`, a cada hora).

Na Vercel o processo não persiste, então:

- **Envio imediato:** depois de cada mutação que grava itens no outbox de push (eventos de chamado e alerta de estoque), o app chama `dispatchPushBatch()` em `after()` do Next. A resposta ao usuário não espera o envio. O outbox, o lease, os retries e a revalidação de destinatário continuam iguais.
- **Rodada agendada:** um endpoint novo, chamado pelo Vercel Schedules **a cada 15 min**, faz quatro coisas:
  - processa o outbox pendente (`dispatchPushBatch` até esvaziar ou até um teto de tempo bem abaixo de 300 s);
  - limpa `PushDelivery`/`PushSubscription` antigos;
  - roda `purgeExpiredPhotos()`;
  - registra no log uma linha com o tamanho do banco (`pg_database_size`), sem nenhum dado pessoal.

  Isso também mantém o Supabase ativo.
- **Autenticação do endpoint:** o agendador da Vercel chama por **GET**. Isso é uma **exceção** à regra "mutação nunca por GET", e deve ser documentada no AGENTS.md como a de `POST /api/estoque/uso-avulso`. A proteção é o cabeçalho `Authorization: Bearer <CRON_SECRET>`, comparado em tempo constante. Sem o segredo, ou com segredo errado, a resposta é 401 e nada é feito. O endpoint não aceita sessão de usuário, e a resposta não é cacheável.
- Em desenvolvimento local, os `setInterval` atuais continuam valendo. Na Vercel eles não são ligados. Uma variável de ambiente indica o modo; o nome fica a critério de quem implementa.

### 2. Validação de produção

`validateProductionConfig` hoje exige `PUSH_WORKER_ENABLED=true`, que é o worker persistente. No modo Vercel, ela passa a exigir `CRON_SECRET` (com um tamanho mínimo, por exemplo 32 caracteres) no lugar do worker. As demais exigências continuam:
- HTTPS;
- `APP_URL` igual a `APP_DOMAIN`;
- cookies `Secure`;
- VAPID;
- proibição de seed demo e de banco `_demo`/`central_test_`.

### 3. IP do limite de login

`src/app/actions.ts` lê `x-client-ip`, que o Caddy sobrescreve. Na Vercel, o app passa a ler o IP do cliente que a própria Vercel informa e que o cliente não consegue forjar. Quem implementar deve confirmar na documentação da Vercel qual cabeçalho cumpre isso (`x-real-ip` ou o primeiro valor de `x-forwarded-for`). O modo VPS continua usando `x-client-ip`.

### 4. O que o Caddy fazia passa para o app

- **HSTS:** `Strict-Transport-Security: max-age=31536000` em `next.config.ts`, só em produção.
- **`/_next/image`:** precisa responder 4xx. O app não usa `next/image`. O caminho, seja configuração de `images` ou o `proxy`, fica a critério de quem implementa.
- **Tamanho de requisição:** a Vercel corta em 4,5 MB e as Server Actions já limitam a 128 KB. As rotas de API JSON (push subscriptions e similares) passam a recusar `content-length` acima de 256 KB, como o Caddy fazia.

### 5. Foto de autorização

- `MAX_PHOTO_BYTES` cai de 5 MB para **4 MB**, abaixo do corte de 4,5 MB contando o multipart. A checagem de `content-length` na rota acompanha.
- O formulário de uso avulso **reduz a imagem no navegador** antes de enviar: lado maior de no máximo 1600 px, em JPEG ou WebP. Isso também remove os metadados.
- O servidor continua processando com `sharp` (WebP, até 1600 px), sem confiar no que o navegador fez.
- **Alvo de ~400 KB por foto gravada.** O dono do projeto não sabe quantas fotos haverá por mês, então o desenho escolhe o lado seguro: o servidor baixa a qualidade (e, se preciso, o tamanho) até ficar perto de 400 KB. O teto de 2 MB do banco continua como trava. Com 400 KB, os 500 MB comportam cerca de 1.200 fotos guardadas, ou seja, uns 100 por mês com a guarda de 1 ano. A qualidade precisa continuar legível para print de conversa (texto pequeno). Quem implementar confere com um print real de celular. A guarda de 1 ano não muda.
- A mensagem para arquivo grande muda de "5 MB" para "4 MB".

### 6. Atualização automática a cada 30 s

- `src/components/live-updates.tsx` usa 5 s fixos. O intervalo passa a vir de configuração: **30 s em produção, 5 s em desenvolvimento**. O backoff em falha continua limitado a um teto.
- A pausa com aba escondida e o `router.refresh()` só quando a revisão muda continuam iguais.
- O README e o AGENTS.md trocam "Polling 5 s" por "5 s em desenvolvimento, 30 s em produção".

Estimativa para 15 telas, 8 h por dia, 22 dias: ~320 mil chamadas por mês de polling, mais navegação e ações, abaixo de 1 milhão.

### 7. Banco no Supabase

- **Conexões:**
  - O app usa o **pooler do Supabase em modo transação** (porta 6543), com o usuário limitado do app. No pooler, o nome de usuário segue o formato `<papel>.<project-ref>`.
  - O `max` do pool em `src/lib/db.ts` cai para 2 por instância na Vercel (ver Decisões do desenho).
  - Os advisory locks atuais são `pg_advisory_xact_lock`, por transação, e funcionam nesse modo. Não pode entrar advisory lock de sessão.
- **Migrations:** rodam com o usuário dono (`postgres`) pela **conexão direta ou pelo pooler em modo sessão** (porta 5432), nunca pelo modo transação. As migrations atuais não usam extensão, `SECURITY DEFINER` nem comando de superusuário.
- **`ops/database.mjs`:**
  - Hoje o endereço é fixo em `db:5432`. Passa a receber host, porta e SSL por variável de ambiente.
  - A lógica de papéis continua: cria e atualiza o `central_app` com `GRANT`s mínimos e com o `REVOKE` de `UPDATE`/`DELETE`/`TRUNCATE` nas tabelas de histórico e de `_prisma_migrations`.
  - Acrescenta: `REVOKE ALL` em todas as tabelas, sequências e funções de `public` para `anon` e `authenticated`, e o mesmo nos `DEFAULT PRIVILEGES` do dono, para tabelas futuras.
- **API automática:** desligada no painel do Supabase (Data API). Isso fica no passo a passo, junto com a revogação acima, como defesa dupla.
- **RLS:** o painel de segurança do Supabase vai avisar "RLS desligado" nas tabelas. Ligar RLS sem políticas bloquearia também o `central_app`, a menos que ele tenha `BYPASSRLS`. Quem implementar confere se o Supabase permite isso. Se não permitir, o aviso fica registrado como aceito, com a justificativa da revogação mais a Data API desligada.
- **Verificação obrigatória:** depois da configuração, uma consulta com a chave `anon` na API REST do Supabase precisa falhar (sem acesso), e o resultado entra no registro do deploy.

### 8. Configuração da Vercel

- **Região das funções:** `gru1`.
- **Build:** `npm run build`, que já faz `prisma generate` e `next build --webpack`. O `output: standalone` continua só para a VPS.
- **Fluid compute:** ligado, conferido no painel.
- **Variáveis:**
  - as de produção (`DATABASE_URL`, VAPID, `APP_URL`, `CRON_SECRET` etc.) ficam **só no ambiente Production**;
  - Preview e Development **não recebem `DATABASE_URL` de produção**;
  - um deploy de preview sem banco pode falhar, e isso é aceitável.
- **Ordem do deploy:**
  1. backup manual (`supabase db dump`);
  2. migrations (`ops/database.mjs migrate`, rodado da máquina do desenvolvedor contra o Supabase);
  3. deploy de produção.

  Para garantir essa ordem, o deploy de produção é **manual pela CLI** (`vercel deploy --prod`), e não automático a cada push na `main`. Esta decisão é minha (do desenho), não do dono do projeto.
- **Bootstrap inicial:** uma vez, `ops/database.mjs bootstrap`, que cria o ADMIN inicial. Depois, a senha temporária sai das variáveis.
- **Banco começa vazio**, por decisão do dono do projeto: só as migrations e o ADMIN inicial. Nada é copiado do banco local.

### 9. Documentação

- `docs/production.md` ganha uma seção **"Vercel + Supabase"**, que passa a ser o caminho atual, com:
  - criação dos projetos e escolha das regiões;
  - variáveis e ambientes;
  - pooler e conexão direta;
  - Data API desligada e verificação com `anon`;
  - migrations e bootstrap;
  - deploy pela CLI;
  - agendamento;
  - rotina mensal: conferir o uso da Vercel, o espaço do Supabase e se o projeto não foi pausado;
  - backup manual.
- A seção da VPS fica, marcada como alternativa.
- O AGENTS.md atualiza:
  - o alvo de produção;
  - a exceção do GET agendado;
  - o polling de 30 s;
  - "worker persistente" vira "outbox + `after()` + rodada agendada na Vercel; `setInterval` só fora dela".

## Testes

- Testes de unidade/integração (`npm test`, banco `central_test_*`):
  - o endpoint agendado recusa sem segredo e com segredo errado, e com segredo certo processa o outbox e a limpeza de fotos;
  - a validação de produção aceita o modo Vercel com `CRON_SECRET` e recusa sem ele;
  - a leitura do IP no modo Vercel;
  - o limite de 4 MB da foto;
  - `/_next/image` responde 4xx;
  - as rotas JSON recusam corpo grande.
- O E2E atual continua passando, com o polling local em 5 s.
- Validação completa conforme o AGENTS.md: lint, typecheck, test, build, test:e2e. Também `npm audit`, se entrar dependência.
- Prova no ar, registrada:
  - login;
  - abrir chamado;
  - push recebido em aparelho;
  - foto de uso avulso enviada do celular;
  - a chamada agendada aparecendo no log;
  - `anon` sem acesso.

## A critério de quem implementar

- Nomes de variáveis novas, do endpoint agendado e dos arquivos.
- Como detectar o modo Vercel: variável própria ou `VERCEL=1`.
- Onde colocar o `after()`: em cada action ou num ponto comum.
- O teto de tempo da rodada agendada.
- A forma de bloquear `/_next/image`.
- A biblioteca, ou o canvas nativo, para reduzir a foto no navegador. A preferência é canvas nativo, sem dependência nova.
