# Produção

## Vercel + Supabase

Caminho atual do MVP: Vercel Hobby para o Next.js e Supabase Free para PostgreSQL, em São Paulo. Uso pessoal, não comercial, conforme decisão do dono. A VPS continua como alternativa abaixo. **Preparar o código não significa que o sistema já foi publicado:** criação de projetos, migrations remotas, bootstrap e deploy pertencem à Tarefa 7, interativa com o dono. O banco remoto começa vazio; não copiar dados locais nem executar seed fictício.

### Contas, projetos e ambientes

Antes de qualquer comando de conta, o dono deve sair das contas antigas e entrar nas corretas. Só depois conferir `vercel whoami`, a identidade no painel Supabase e obter confirmação dos dois nomes. Não listar projetos da conta antiga. Conferir localmente se `.vercel/`, `VERCEL_*` e `SUPABASE_*` apontam para outro projeto, sem exibir tokens. Vincular apenas o projeto confirmado; `.vercel/` fica ignorado pelo Git.

Criar o Supabase na região `sa-east-1`. Criar/vincular a Vercel, conferir **Fluid compute ligado** e funções em `gru1` (`vercel.json`). Build: `npm run build`, com Prisma e webpack, sem `BUILD_STANDALONE=true` (standalone é só da VPS). Desligar o deploy Git automático de produção; o deploy de produção será manual após backup e migrations. A branch de implementação não deve publicar produção automaticamente.

Variáveis abaixo ficam **somente no ambiente Production** da Vercel, inseridas pelo dono em campos protegidos ou `vercel env add NOME production`, sem mostrar/gravar valores no histórico. Preview e Development nunca recebem URL, VAPID ou segredo de produção; preview sem banco pode falhar. Verificar também overrides por branch e variáveis compartilhadas antes de liberar.

| Variável                                                 | Configuração                                                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `APP_HOSTING`                                            | `vercel`                                                                                                            |
| `APP_ENV`                                                | `production`                                                                                                        |
| `APP_URL` / `APP_DOMAIN`                                 | `https://<host>.vercel.app` / apenas o mesmo hostname, sem caminho                                                  |
| `APP_ORGANIZATION_ID`                                    | `initial-organization` na instalação inicial                                                                        |
| `APP_TIMEZONE`                                           | `America/Belem` ou o fuso aprovado                                                                                  |
| `COOKIE_SECURE`                                          | `true`                                                                                                              |
| `DATABASE_URL`                                           | Pooler **transação**, porta **6543**, usuário `central_app.<project-ref>`, senha com percent-encoding; nunca o dono |
| `DATABASE_SSL_CA`                                        | Conteúdo PEM da CA pública baixada de Database Settings do projeto confirmado; colar com quebras de linha reais     |
| `CRON_SECRET`                                            | Segredo aleatório de pelo menos 32 caracteres, sem espaços ou quebras de linha; nunca `NEXT_PUBLIC_*`               |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Par preservado e contato real; privada somente no servidor                                                          |

O pool limita cada instância Vercel a duas conexões. `statement_timeout=30s` é configurado no papel do app pelo script, sem opção de startup incompatível com o pooler transacional. Com `DATABASE_SSL_CA`, o runtime remove os parâmetros SSL da URL e configura `pg` com CA e verificação de cadeia/hostname habilitada. Não usar `rejectUnauthorized: false` nem copiar um caminho de certificado da máquina local para a URL da função.

### Banco fechado e credenciais de operação

No painel Supabase, **desligar a Data API** antes de disponibilizar tabelas. `ops/database.mjs` também revoga privilégios de `anon,authenticated` e seus defaults; retira o acesso herdado de `PUBLIC` ao schema e às funções. O app mantém leitura/escrita de negócio, EXECUTE nos helpers dos triggers, sem DDL, sem `_prisma_migrations` e sem UPDATE/DELETE/TRUNCATE nas tabelas de histórico. Grants e rotação do papel são transacionais. Não usar a chave `service_role` no app.

As variáveis de operação ficam só na máquina do operador, em arquivo protegido **fora do checkout**, carregado como ambiente; nunca na Vercel nem em argumentos com senha:

| Variável                                | Configuração                                                               |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `POSTGRES_HOST`                         | Host copiado de Connect → Session pooler, ou conexão direta                |
| `POSTGRES_PORT`                         | **5432**, nunca 6543 para migrations                                       |
| `POSTGRES_USER`                         | `postgres.<project-ref>` no pooler de sessão; `postgres` na conexão direta |
| `POSTGRES_PASSWORD` / `POSTGRES_DB`     | Senha do dono / banco do projeto (normalmente `postgres`)                  |
| `POSTGRES_SSL` / `POSTGRES_SSL_CA_FILE` | `verify` / caminho da CA pública confiável baixada do painel               |
| `APP_DB_USER` / `APP_DB_PASSWORD`       | `central_app` (sem sufixo) / senha independente do dono                    |
| `PUBLIC_API_ROLES`                      | `anon,authenticated` (padrão); só alterar mediante revisão                 |

Host/porta locais padrão são `db:5432` e SSL `disable`; não usar esses defaults no Supabase. O nome com sufixo é só o login do pooler, nunca um identificador de papel SQL. O filho de migrations recebe também `sslcert` com a mesma CA para o conector nativo do Prisma. O script desliga logs sensíveis e, quando presentes, pgAudit/pg_stat_statements durante a transação de credenciais; se faltar permissão para isso, parar e corrigir, sem remover a proteção.

RLS: o app é criado com `NOBYPASSRLS`. Na Tarefa 7, conferir a disponibilidade de `BYPASSRLS` no projeto e registrar a decisão. **Ainda não há aceite do aviso “RLS desligado”.** Não ativar RLS sem política, porque bloquearia o app; qualquer aceite futuro exige registrar Data API desligada e provar a revogação de acesso REST com `anon`. Não conceder BYPASSRLS silenciosamente.

### Ordem de publicação: backup → migrations → app

Confirmar contas e vínculo correto antes dos comandos abaixo. Fazer backup manual antes de **cada** migration. O CLI usa Docker; preparar uma pasta nova protegida, em armazenamento seguro fora do checkout, com `umask 077`. No exemplo, `BACKUP_DIR` aponta para essa pasta nova. O dump padrão não contém dados nem papéis, por isso guardar as três partes:

```bash
supabase db dump --linked --file "$BACKUP_DIR/schema.sql"
supabase db dump --linked --data-only --use-copy --file "$BACKUP_DIR/data.sql"
supabase db dump --linked --role-only --file "$BACKUP_DIR/roles.sql"
```

Só continuar se todos terminarem com código zero, arquivos não vazios e armazenamento conferido. Backups contêm dados pessoais, fotos e hashes; restringir acesso e guardar também configuração/VAPID em cofre separado. Backup automático em nuvem ficou fora do MVP. Não restaurar por cima do banco ativo: recuperação exige destino novo, revisão de papéis/grants e revogação de sessões/subscriptions/push pendente e das chaves de API, como na alternativa VPS. No banco restaurado, revogue as chaves com `UPDATE "ApiKey" SET "revokedAt" = NOW() WHERE "revokedAt" IS NULL;`. Não desfazer migrations.

Com as variáveis de operação protegidas já carregadas:

```bash
node ops/database.mjs migrate
```

Esse comando aplica apenas migrations incrementais pendentes e reaplica os grants. A aplicação antiga deve ser compatível com o novo schema; caso contrário, usar janela de manutenção. Não subir o app se migration/grant falhar. Nunca usar `migrate reset`.

Só na instalação inicial, configurar `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_NAME`, `INITIAL_ADMIN_PASSWORD`, `APP_ORGANIZATION_ID` e `INITIAL_ORGANIZATION_NAME`, sem `SEED_DEMO`. Executar `node ops/database.mjs bootstrap` uma vez: cria o ADMIN, sem dados fictícios. Remover a senha temporária do ambiente depois; primeiro login exige troca. Bootstrap não faz parte da atualização recorrente.

Após migrations e bootstrap inicial, conferir variáveis Production, Data API desligada e auto-deploy Git desativado, então:

```bash
vercel deploy --prod
```

Não executar estes passos sem a participação do dono. Rollback somente do app e apenas para versão compatível com o schema atual; nunca reaplicar migrations antigas nem promover preview ligado ao banco de produção.

### Agendamento e verificações no destino

`vercel.json` declara Schedules (beta), não Cron Jobs legadas: `*/15 * * * *`, `requestMethod: GET`, caminho **`GET /api/operacao/agendada`**, região `gru1`. Conferir no painel o schedule de Production e evitar cópias ativas em previews. Hobby tem jitter de até 15 minutos; a execução pode atrasar em relação ao minuto previsto. Requests precisam de `Authorization: Bearer <CRON_SECRET>`; comparação em tempo constante, sem sessão nem Origin, resposta `no-store`. Sem segredo ou com segredo errado: 401 e nenhum trabalho. Esta é a exceção documentada à proibição de mutações GET.

Na Vercel, as ações bem-sucedidas chamam `after()` para despachar o outbox persistido. A rodada drena lotes por até 120 s entre lotes, depois limpa bookkeeping e fotos expiradas e registra somente `scheduled_run pushJobs=… photosPurged=… databaseBytes=…`; duração máxima da função 300 s. Interrupções mantêm pendências para outra rodada. Rotas JSON recusam Content-Length acima de 256 KiB antes da leitura; subscriptions continuam limitadas a 4 KiB no stream, inclusive chunked. Fora da Vercel, continuam os workers por `setInterval`. Polling: **5 s em desenvolvimento, 30 s em produção**, com pausa em aba oculta/edição e backoff limitado a 120 s.

Registrar na Tarefa 7: health 200; login e troca obrigatória; abertura de chamado; push exibido no celular com app fechado; upload de print real e legibilidade após compressão; chamada agendada sem segredo retorna 401; execução autenticada aparece nos logs (aguardar até 30 min); `/_next/image` e subcaminhos retornam 404; login/fila operam pelo pooler 6543 sem erro de prepared statements. O upload aceita até 4 MiB de foto mais 64 KiB de multipart, reduz no navegador para 1600 px e revalida no servidor (alvo 400 KiB, teto 2 MiB, guarda de 1 ano). Testes sintéticos não comprovam legibilidade de print real.

Com `anon` do projeto correto, chamar a REST API da tabela existente `/rest/v1/Ticket?select=id&limit=1`, usando os cabeçalhos `apikey` e `Authorization: Bearer` com essa chave. Fazer isso em ferramenta local protegida sem exibir chave ou corpo da resposta; registrar somente status. Deve haver recusa (401/403/404), **nunca 2xx, mesmo vazio**. Falha de rede ou 5xx não comprova isolamento. Confirmar também via SQL do dono que `anon`/`authenticated` não possuem SELECT/USAGE/EXECUTE em `public`, inclusive defaults. Se houver acesso, parar a publicação e corrigir.

### Rotina mensal e limites

Conferir painel **Usage da Vercel**, Fluid compute, frequência de invocações e CPU ativa; painel **Usage do Supabase**, tamanho do banco (Free: 500 MB) e disco (2 GB); logs do schedule e projeto não pausado. A rodada consulta o banco para mantê-lo ativo, mas não garante contratualmente que o Supabase não o pausará. A linha de log de tamanho é auxiliar: retenção curta da Vercel não substitui o painel mensal. Rever os limites vigentes antes do deploy; Schedules está em beta. Não prometer prazo exato de entrega de push nem garantia mensal apenas pela estimativa de 15 usuários.

Referências oficiais: [Schedules e métodos](https://vercel.com/docs/schedules/configuration), [autenticação dos schedules](https://vercel.com/docs/schedules/handle-runs), [IP sobrescrito pela Vercel](https://vercel.com/docs/headers/request-headers), [SSL Supabase](https://supabase.com/docs/guides/platform/ssl-enforcement), [credenciais e logs](https://supabase.com/kb/troubleshooting/provisioning-credentials-without-log-exposure), [dump completo](https://supabase.com/docs/reference/cli/supabase-db-dump), [defaults PostgreSQL](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html).

## VPS Linux (alternativa)

### Arquitetura e pré-requisitos

Uma instalação, uma Organization, um processo Next.js persistente (inclui worker Web Push), PostgreSQL 17 e Caddy. `compose.production.yaml` é independente do Compose de desenvolvimento: projeto/volumes próprios, sem banco/porta compartilhados com demo. Não há deploy externo automático.

VPS Linux com Docker Engine, Compose **2.24.4+** e OpenSSL, DNS **somente A (IPv4)** e portas TCP 80/443 abertas; UDP 443 é opcional para HTTP/3. Reserve inicialmente 2 vCPU/4 GB RAM e espaço para banco, imagens e backups; ajuste com medição. Compilar na VPS demanda memória adicional. Restrinja SSH no firewall; não exponha Docker, PostgreSQL ou a porta 3000. Mantenha Docker habilitado no boot (`sudo systemctl enable --now docker`).

Não publique registro AAAA (remova-o se o provedor criar automaticamente): a rede `edge` não tem IPv6, então o Docker entregaria todo acesso IPv6 ao Caddy com o mesmo endereço interno e esses usuários dividiriam um único limite de login por IP. Habilitar IPv6 exige rede `edge` com IPv6 sem NAT, regras de firewall próprias e o teste do passo 11 repetido por IPv6.

Somente Caddy publica portas. HTTPS/certificados são automáticos; volumes `caddy_data`/`caddy_config` preservam seu estado. O app roda como usuário não root, filesystem somente leitura, cache temporário, sem capabilities. Rede do banco é interna; app conserva saída para os serviços Web Push dos navegadores. Não colocar outro proxy na frente sem revisar origem/IP confiável.

Imagens usam `npm ci` e build multi-stage. `BUILD_STANDALONE=true` só no build Docker mantém `npm run start` local compatível. `runner` contém somente standalone, assets e runtime; `operations` inclui ferramentas de migration/bootstrap e não é um serviço permanente. Não há secrets no build. `NODE_IMAGE`, `POSTGRES_IMAGE` e `CADDY_IMAGE` já vêm fixados por **digest testado**, além do tag legível; atualize patches deliberadamente. Guarde a imagem de cada release: reconstruir tags móveis não reproduz os mesmos bytes.

### Configuração e primeiro deploy

1. Copie o checkout da versão aprovada para a VPS. Preserve o histórico de migrations.
2. `cp .env.production.example .env.production && chmod 600 .env.production`.
3. Preencha os campos de aplicação, banco, organização, ADMIN e VAPID. Configure os campos `BACKUP_*` conforme a seção Backup antes do uso oficial; os dois campos de decriptação ficam vazios até um ensaio/restore. Use valores sem aspas. O nome do projeto deve ser `central-suporte-prod` ou começar com `central-suporte-prod-`; nunca alterá-lo numa atualização normal.
4. `APP_DOMAIN` é somente o hostname definitivo, sem esquema/caminho. `APP_URL=https://<mesmo-hostname>`. `ACME_EMAIL` é contato operacional real. Mantenha `APP_ORGANIZATION_ID=initial-organization` na instalação inicial; a migration cria essa organização. Não trocar esse ID para renomear a organização.
5. Gere senhas independentes e aleatórias (por exemplo, `openssl rand -hex 32`) para `POSTGRES_PASSWORD` e `APP_DB_PASSWORD`. O app recebe somente a segunda. `DATABASE_URL` é construída no container com encoding; não duplicar senhas numa URL. O usuário de migrations é dono do schema; `central_app` não pode criar banco/roles/tabelas nem editar o controle de migrations.
6. Defina credenciais temporárias do ADMIN e nome da organização. Não existem credenciais padrão. O bootstrap mantém a organização histórica já criada e não renomeia dados existentes.
7. Gere o par VAPID uma única vez: com dependências locais instaladas, `npm run push:keys -- .env.production mailto:CONTATO_REAL`. As três variáveis precisam estar vazias antes do comando. Preserve as chaves entre releases e no plano de recuperação; mudar o par exige novas subscriptions.
8. Defina `RELEASE` com identificador imutável da versão (ex.: hash do commit aprovado). Execute `./ops/deploy.sh`. O script valida Compose, constrói imagens, aguarda o banco, executa migrations e só inicia app/proxy após sucesso. Não executa seed.
9. Crie exclusivamente o administrador/cadastros básicos:

```bash
docker compose --env-file .env.production -f compose.production.yaml run --rm migrate node ops/database.mjs bootstrap
```

10. Abra a origem HTTPS, troque a senha obrigatória e configure filiais/usuários. Remova `INITIAL_ADMIN_PASSWORD` do arquivo após o bootstrap e remova o container finalizado de migrations (`docker compose --env-file .env.production -f compose.production.yaml rm -f migrate`), pois seu ambiente pode conservar a senha temporária. O próximo deploy recria esse serviço.
11. Antes do uso oficial, confirme que o app recebe o IP real do cliente. `dig +short AAAA <APP_DOMAIN>` deve voltar vazio. De um aparelho fora da VPS, anote seu IPv4 público e faça uma tentativa de login (correta ou não). Em até 15 min, na VPS:

```bash
KEY=$(printf 'ip:%s:%s' '<APP_ORGANIZATION_ID>' '<SEU_IPV4_PUBLICO>' | sha256sum | cut -d' ' -f1)
echo "SELECT attempts FROM \"LoginThrottle\" WHERE key = '$KEY';" | docker compose --env-file .env.production -f compose.production.yaml exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA'
```

Deve retornar um número. Resultado vazio significa que o Caddy não está vendo o IP do cliente (outro proxy/NAT na frente ou AAAA ativo): não libere o uso até corrigir, porque todos dividiriam o mesmo limite de login.

`APP_ENV=production`, cookies Secure e worker ativo são fixados pelo Compose. O startup rejeita URL não HTTPS, origem divergente, configurações ausentes, timezone inválido, banco demo/teste e VAPID incompleto/incompatível. Os builds locais continuam usando `.env`/HTTP localhost sem selecionar `APP_ENV=production`.

Nunca executar `demo:setup`, seed fictício, migrate reset ou `down -v` nesta instalação. Não copiar `.env`/`.env.demo` para produção. Alterar senhas no arquivo não muda automaticamente a senha do dono de um volume PostgreSQL já inicializado; faça rotação coordenada no banco. A senha do papel da aplicação é reaplicada pela operação de migrations, junto com os grants: o papel não acessa `_prisma_migrations` e só insere/lê `TicketEvent`, `UserAudit` e `TicketComment` (sem UPDATE/DELETE/TRUNCATE), mantendo o histórico somente de acréscimo.

### Atualização e rollback

Antes de atualizar: execute backup, confirme seu armazenamento e compatibilidade das migrations com a versão antiga. Preserve `.env.production`, projeto, volumes e VAPID. Atualize checkout sem apagar migrations, escolha um novo `RELEASE`, execute `./ops/deploy.sh` e valide login/chamado/health. Migrations incompatíveis exigem janela de manutenção: pare app/proxy antes de aplicá-las. Nunca inicie duas versões com migrations incompatíveis no mesmo banco.

A partir da migration `202611100002`, voltar apenas a imagem da aplicação não é compatível: a imagem anterior não abre chamados, não cria categorias nem técnicos, por causa do `teamId` NOT NULL e do CHECK de equipe do técnico. Corrija para frente (nova versão), sem desfazer migrations.

Migrations isoladas (aplicação deve ser compatível ou estar parada):

```bash
docker compose --env-file .env.production -f compose.production.yaml run --rm migrate node ops/database.mjs migrate
```

Rollback **somente da aplicação**: após verificar compatibilidade do schema, volte `RELEASE` à imagem anterior ainda guardada e execute:

```bash
docker compose --env-file .env.production -f compose.production.yaml up -d --no-deps --no-build --wait app
```

Não execute deploy/build nem migrations do checkout antigo como rollback. Não desfaça migrations por SQL destrutivo. Se a versão anterior não suporta o schema atual, prefira correção adiante; recuperação do banco é uma operação separada, com perda potencial de dados posteriores ao backup e janela de manutenção explícita. Guarde as imagens com `docker image save` ou registro privado futuro; não faça prune indiscriminado.

### Operação e diagnóstico

Todos os comandos abaixo usam explicitamente produção:

```bash
docker compose --env-file .env.production -f compose.production.yaml ps
docker compose --env-file .env.production -f compose.production.yaml logs --tail=100 app proxy db
docker compose --env-file .env.production -f compose.production.yaml restart app
docker compose --env-file .env.production -f compose.production.yaml exec -T app node ops/healthcheck.mjs
```

`GET /api/health`: 200 `{"status":"ok"}` quando o banco responde; 503 `{"status":"unavailable"}` caso contrário. Não revela configuração/versões/contagens e não é cacheável. O healthcheck não atesta entrega de push nem disponibilidade da internet. `runtime_configuration_invalid` encerra o processo quando a configuração de produção é inválida (verifique env/HTTPS/cookies/timezone/VAPID). `push_worker_started` confirma o início do worker. Conexões SQL têm timeout de 3 s e consultas em produção, 30 s; reveja este orçamento com volumes reais. `health_database_unavailable`, `database_migrate_failed`, `push_worker_failed` e `push_delivery_failed` identificam falhas sem payload/token. Logs Docker rotacionam em 3 arquivos de 10 MB por serviço. Caddy não gera access logs com URLs/cookies. Não publique `docker inspect`/`compose config` completo: ambientes contêm secrets.

Containers permanentes têm `restart: unless-stopped`: após reboot voltam automaticamente se não foram parados explicitamente. Healthcheck marca falha, mas Docker **não reinicia automaticamente um processo apenas por unhealthy**; investigue logs e reinicie após resolver a causa. O worker retoma leases expirados. Após parada manual, use `docker compose --env-file .env.production -f compose.production.yaml up -d --wait`. Não há necessidade de seed/migration a cada reboot.

### Backup

Fotos de autorização do estoque ficam no PostgreSQL e aumentam o dump (até cerca de 2 MB cada, normalmente bem menos). Fotos conferidas são apagadas um ano após a conferência; questionadas, um ano após encerramento. Continuam nos backups antigos até expirarem `BACKUP_RETENTION_DAYS` e a retenção da cópia externa. Restore reativa as fotos presentes no dump; a manutenção automática as remove novamente na hora seguinte, preservando movimentos e conferências.

```bash
./ops/backup.sh
```

Arquivo `backups/<projeto>/central_<UTC>_<pid>.dump`: formato custom do pg_dump, comprimido, consistente mesmo com app ativo, sem owners/grants. Pasta 0700, arquivos 0600; escrita `.partial` só vira backup após dump/listagem válidos. `BACKUP_RETENTION_DAYS` (padrão 14) remove somente arquivos com esse padrão mais antigos **depois** do dump e da cópia externa terem sucesso. Uma falha conserva o backup local e retorna código diferente de zero.

#### Cópia externa criptografada

`ops/copy-backup-encrypted.sh` cifra cada dump com CMS/AES-256 e depois assina o conteúdo cifrado com uma identidade RSA separada. O resultado continua sendo um único `.cms`: o restore verifica a assinatura fixada **antes** de descriptografar. A chave privada de decriptação não é necessária para o backup e deve ficar fora da VPS quando não houver ensaio/recuperação. A chave privada de assinatura fica somente no produtor do backup, com modo 0600; o certificado público correspondente deve fazer parte do kit de recuperação e não pode ser obtido do mesmo armazenamento não confiável no momento do restore.

Gere pares exclusivos fora do repositório:

```bash
umask 077
openssl req -x509 -newkey rsa:3072 -sha256 -nodes \
  -keyout /caminho-protegido/backup-private.pem \
  -out /caminho-protegido/backup-public.crt \
  -days 3650 -subj '/CN=Central de Suporte Backup'
chmod 600 /caminho-protegido/backup-private.pem
openssl req -x509 -newkey rsa:3072 -sha256 -nodes \
  -keyout /etc/central-suporte/backup-signing-private.pem \
  -out /etc/central-suporte/backup-signing-public.crt \
  -days 3650 -subj '/CN=Central de Suporte Backup Signing'
chmod 600 /etc/central-suporte/backup-signing-private.pem
```

Configure `.env.production`:

```dotenv
BACKUP_COPY_HOOK=/opt/central-suporte/ops/copy-backup-encrypted.sh
BACKUP_ENCRYPTION_CERT_FILE=/etc/central-suporte/backup-public.crt
BACKUP_SIGNING_CERT_FILE=/etc/central-suporte/backup-signing-public.crt
BACKUP_SIGNING_KEY_FILE=/etc/central-suporte/backup-signing-private.pem
BACKUP_EXTERNAL_DESTINATION=/mnt/backup-externo/central-suporte
BACKUP_EXTERNAL_COPY_COMMAND=
BACKUP_FAILURE_HOOK=/usr/local/sbin/central-suporte-backup-alert
```

Com `BACKUP_EXTERNAL_COPY_COMMAND` vazio, o destino precisa ser um diretório absoluto existente, gravável e montado em armazenamento externo. A cópia única já contém cifra e assinatura, é comparada e promovida de `.partial` para `.cms` de forma atômica. Para SSH, armazenamento de objetos ou outra ferramenta, informe um executável absoluto: ele recebe `arquivo_autenticado_cifrado destino`, deve concluir a cópia antes de retornar e devolver código zero somente após confirmação. O projeto não interpreta a string de destino nem exige um fornecedor. Credenciais pertencem ao executável/arquivo protegido, nunca ao repositório.

Registre o fingerprint do certificado público de assinatura no procedimento de recuperação e preserve esse certificado fora da VPS e fora do destino dos backups. Em uma rotação, mantenha os certificados públicos antigos para restaurar arquivos históricos, selecionando em `BACKUP_SIGNING_CERT_FILE` o certificado correspondente. Perda da chave privada impede novos backups assinados, mas não impede verificar/restaurar os existentes; suspeita de comprometimento exige rotação e revisão dos arquivos produzidos desde o possível incidente.

`BACKUP_FAILURE_HOOK` é opcional e recebe `backup_failed etapa arquivo_local`. Pode chamar e-mail local, syslog ou monitoramento futuro. Se dump, validação ou cópia falhar, `backup.sh` registra `backup_failed`, preserva o código de erro e tenta o alerta; falha do próprio alerta também fica explícita. Cron e systemd conseguem detectar a falha pelo código de saída. Não inclua secrets nos argumentos ou na saída desses hooks.

Agende na VPS, por exemplo no crontab do operador Docker, ajustando o diretório real:

```cron
15 2 * * * cd /opt/central-suporte && ./ops/backup.sh >> /var/log/central-suporte-backup.log 2>&1
```

Configure também rotação desse log e confira periodicamente se o alerta chega ao responsável. Backup no mesmo disco não protege contra perda da VPS: habilite a cópia externa antes do uso real e ensaie restore periodicamente. O destino externo deve ter sua própria retenção; `BACKUP_RETENTION_DAYS` cuida apenas dos dumps locais. Backups contêm dados pessoais, hashes e subscriptions; restrinja acesso. Preserve `.env.production`/VAPID separadamente em cofre/backup seguro e o volume Caddy quando necessário; o dump contém apenas o banco. RPO depende da frequência dos backups, sem recuperação ponto a ponto/WAL nesta etapa.

### Restore protegido e promoção

Aceite somente backups confiáveis: dump pode conter SQL executável. **O script nunca sobrescreve banco existente.** Exige nome novo `central_restore_*` e confirmação contendo projeto+banco:

```bash
./ops/restore.sh backups/central-suporte-prod/ARQUIVO.dump central_restore_20260919 RESTORE:central-suporte-prod:central_restore_20260919
```

Para restaurar diretamente uma cópia externa `.cms`, disponibilize o certificado público de assinatura previamente fixado e, temporariamente, o certificado/chave de decriptação. Configure `BACKUP_SIGNING_CERT_FILE`, `BACKUP_DECRYPTION_CERT_FILE` e `BACKUP_DECRYPTION_KEY_FILE`; a chave privada deve estar 0600. O conteúdo cifrado verificado e o dump decifrado existem apenas em diretório temporário 0700 e são removidos ao terminar:

```bash
./ops/restore.sh /mnt/backup-externo/central_....dump.cms central_restore_20260919 RESTORE:central-suporte-prod:central_restore_20260919
```

O restore rejeita imediatamente `.cms` sem assinatura, alterado ou assinado por outra identidade, antes de usar a chave de decriptação. Depois valida o dump; `createdb` recusa alvo existente e restore usa transação única/exit-on-error. O alvo precisa começar com `central_restore_`, nunca pode ser o banco configurado e exige confirmação com projeto+banco. Falha pode deixar um banco novo vazio para inspeção; não há exclusão automática. Negócio/histórico são restaurados; sessões são removidas, subscriptions desativadas e entregas PENDING canceladas para não ressuscitar logins/notificações antigas. Os usuários terão que entrar e ativar notificações novamente. As chaves de API ativas também são revogadas; depois do restore, crie-as de novo em `/admin/chaves-api`.

Valide contagens/histórico e versão das migrations no banco novo antes de promover. Para ensaio, mantenha-o isolado: **não altere POSTGRES_DB nem pare a aplicação**. Conceda acesso apenas quando decidir promover. Para recuperação real:

1. Pare app/proxy; confirme janela e perda de dados após o backup.
2. Preserve cópia segura da configuração anterior. Troque somente `POSTGRES_DB` para o novo nome, mantendo projeto/volume/usuários.
3. Recrie serviço db para atualizar seu ambiente, sem recriar volume: `docker compose --env-file .env.production -f compose.production.yaml up -d --wait db`.
4. Use imagem compatível com o backup e execute `run --rm migrate node ops/database.mjs grant` para restaurar grants; migrations adicionais somente após revisão/backup.
5. `docker compose --env-file .env.production -f compose.production.yaml up -d --no-deps --wait app proxy`.
6. Verifique health/login/chamados; mantenha o banco antigo preservado até aprovação operacional. Nunca promova um ensaio por engano.

`PRODUCTION_ENV_FILE=/caminho/arquivo` e `BACKUP_DIR=/caminho/pasta` permitem ambiente de ensaio explicitamente separado. Scripts exigem nome de projeto de produção e não carregam env como código shell.

### Segurança e limites

Autorização/isolamento por Organization, Argon2id, sessão de 8h, CSRF/Origin e política intencional de senha de 6–128 caracteres são preservados. Login mantém 10 tentativas por conta/15 min e em produção acrescenta 100 tentativas/IP/15 min, persistidas como hash; nos limites por IP, IPv6 conta por /64 e IPv4 mapeado (`::ffff:`) conta como o IPv4 de origem. Caddy sobrescreve X-Client-IP e responde 404 a `/_next/image` (o app não usa `next/image`); app nunca deve ter porta pública. Limite por IP considera NAT corporativo e não substitui proteção contra ataque volumétrico. HTTPS/HSTS (sem preload/subdomínios), CSP, anti-iframe e nosniff permanecem; CSP ainda permite inline requerido pela configuração Next atual.

Worker Web Push continua no Node persistente, pós-commit com outbox, retries e revalidação de permissões. O servidor precisa de saída HTTPS aos endpoints permitidos dos navegadores. Não mudar VAPID ao atualizar; não habilitar cache de páginas privadas no proxy/SW. Entrega real em iOS/PWA, certificado público, DNS, firewall, capacidade e recuperação após reboot da VPS precisam de validação no destino. A validação local HTTPS usa certificado interno, sem contratar serviços nem instalar confiança global na máquina.

Referências: [Next standalone](https://nextjs.org/docs/app/api-reference/config/next-config-js/output), [ordem de startup Compose](https://docs.docker.com/compose/how-tos/startup-order/), [proxy Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html).

### Validação local reproduzível

Foi exercitado um projeto exclusivo `central-suporte-prod-validation`, banco `central_production_validation`, `.env.production-test` ignorado e HTTPS `localhost:3443` com Caddy/CA interna. O override de Compose substitui as portas do proxy por `127.0.0.1:3443:3443`; não altera o Compose de produção. Não importar a CA no sistema. O workflow de navegador existente pode ser reaplicado a uma instalação de validação **nova**, após migrations/bootstrap, com:

```bash
node --env-file=.env.production-test node_modules/@playwright/test/cli.js test --config=tests/production-browser.config.ts
```

A configuração de teste recusa outros hostnames, bancos e projetos; cria dados exclusivamente para validação. Não apontá-la à produção real. Após o ensaio, pare os serviços desse projeto, preservando ou removendo apenas seus volumes mediante decisão explícita. Testes de unidade/integração e E2E usuais continuam separados via `npm test`/`npm run test:e2e`.

#### Limites de upload do estoque

O Caddy aceita 6 MB exclusivamente em `/api/estoque/uso-avulso` e 256 KB nas demais rotas, com matchers sem sobreposição. O app exige Origin, sessão operacional e Content-Length; a foto tem limite de 4 MB, tipo verificado pelo conteúdo e até 40 milhões de pixels na leitura. Server Actions mantêm seu limite próprio. A limpeza de fotos roda no Node persistente independentemente do VAPID.
