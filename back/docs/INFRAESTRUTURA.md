# Infraestrutura da Planeta Imports

## Ambientes

| Ambiente | Como executar | Isolamento |
| --- | --- | --- |
| Desenvolvimento | `npm run dev` com o `.env` local | PostgreSQL `orla`, shadow para desenvolvimento e integrações simuladas. O Compose local publica serviços apenas em loopback. |
| Testes | `npm run test:integration` e `npm run test:restore` | Banco e dados de teste isolados. O ensaio de restauração usa uma instância PostgreSQL temporária própria. |
| Homologação | `compose.deploy.yml` com `ORLA_ENVIRONMENT=staging` | Host, domínio, volumes, Redis, backups e chaves próprios. O perfil exige HTTPS/TLS e aceita e-mail simulado ou Gmail. |
| Produção | O mesmo manifesto com `ORLA_ENVIRONMENT=production` | Host, domínio, volumes, Redis, backups e chaves próprios. O perfil exige o Gmail. Stripe e 99Entrega só são exigidos com `ONLINE_STORE_ENABLED=true`. |

O manifesto publica somente as portas 80 e 443 do Caddy. Reserve hosts separados para homologação e produção com DNS apontando para cada proxy. As telas e a API ficam no mesmo domínio: `/api/*` e `/health/*` vão para a API e o resto sai de `app/dist`, com `index.html` para os endereços de tela. O Caddy emite e renova certificados públicos e redireciona HTTP para HTTPS. Mantenha o volume de dados do Caddy entre implantações. A API aceita encaminhamento HTTPS apenas do IPv4 configurado do proxy, inclusive no Socket.IO. O manifesto executa uma instância da API por ambiente. [HTTPS automático do Caddy](https://caddyserver.com/docs/automatic-https)

## Preparar o servidor

1. Copie o projeto inteiro para o host, com `app` ao lado de `back`, e gere as telas com `npm --prefix app ci` e `npm --prefix app run build`. Não defina `VITE_API_URL`. Repita o build a cada versão. Sem `app/dist`, o proxy para e o log dele avisa. Em cada host Linux com Docker Compose, copie `docker/deploy/compose.env.example` para um arquivo operacional fora do repositório. Escolha o ambiente, o domínio, o IP e a rede do proxy e os diretórios exclusivos daquele ambiente.
2. Crie o diretório pai protegido e execute `sh docker/deploy/prepare-secrets.sh /srv/orla/staging/secrets staging` para um diretório novo. O comando gera senhas aleatórias, a CA interna e certificados distintos para PostgreSQL e Redis. Guarde a chave da CA no cofre, fora dos contêineres. Planeje a renovação antes do vencimento dos certificados.
3. Mantenha os segredos em um cofre gerenciado, como o cofre do provedor de infraestrutura. Materialize os arquivos só no host do ambiente correspondente. Use `docker/deploy/runtime.env.example` e `docker/deploy/migrate.env.example` como bases. O arquivo de runtime montado na API precisa ser legível pelo UID 1000 do contêiner. Restrinja o acesso no host e use permissões de leitura necessárias para cada serviço. Os arquivos são montados como secrets e ficam fora da imagem. O acesso ao Docker do host dá acesso aos contêineres e deve ser restrito. [Segredos no Docker Compose](https://docs.docker.com/compose/how-tos/use-secrets/)
4. Em homologação, gere segredos distintos para os dois campos JWT com `openssl rand -hex 32`. Gere cada chave de criptografia com `openssl rand -base64 32`. Em `FRONTEND_URLS`, use `https://` mais o mesmo domínio de `ORLA_API_HOST`. Preencha a senha de cada papel na URL correspondente. As credenciais reais dos provedores e a homologação com eles ficam para a última etapa. [Requisitos da etapa 8](SECURITY.md#validação-da-configuração-de-produção)
5. Em uma máquina de recuperação, gere um certificado de destinatário e uma chave privada dedicados com `openssl req -x509 -newkey rsa:3072 -keyout backup-recipient.key -out backup-recipient.crt -days 730 -subj /CN=Orla-Backup`. Proteja a chave com senha e guarde-a no cofre de recuperação. Copie só `backup-recipient.crt` para a pasta de secrets. Crie o diretório de backups com acesso restrito.
6. Valide o manifesto, construa as imagens e execute o ambiente. No trecho abaixo, `$ORLA_COMPOSE_ENV` aponta para o arquivo privado de parâmetros do Compose.

```sh
docker compose --env-file "$ORLA_COMPOSE_ENV" -f compose.deploy.yml config --quiet
docker compose --env-file "$ORLA_COMPOSE_ENV" -f compose.deploy.yml build
docker compose --env-file "$ORLA_COMPOSE_ENV" -f compose.deploy.yml run --rm --no-deps api node dist/src/start.js --check-config
docker compose --env-file "$ORLA_COMPOSE_ENV" -f compose.deploy.yml up -d
```

O serviço `migrate` aplica as migrações e retira a permissão da API sobre `_prisma_migrations` antes de liberar o serviço `api`. O endpoint `/health/ready` checa PostgreSQL e Redis. Para um banco pré-existente, trate importação, permissões e chaves como migração de ambiente e teste em uma cópia antes de reservar o domínio. [Ordem de inicialização no Compose](https://docs.docker.com/compose/how-tos/startup-order/)

## PostgreSQL privado e Redis

- O PostgreSQL e o Redis estão na rede interna `data` e não publicam portas. O PostgreSQL exige TLS e SCRAM nas conexões da rede. `orla_migrate` é dono do schema, `orla_app` recebe os privilégios de dados necessários à API e `orla_backup` tem leitura. Os três papéis são separados do administrador do cluster. A CA interna é montada nos clientes e o backup exige verificação do hostname. [Regras de autenticação do PostgreSQL](https://www.postgresql.org/docs/17/auth-pg-hba-conf.html)
- Redis usa TLS, ACL restrita ao prefixo do ambiente e expiração em limites e reservas temporárias. O backend compartilha contadores por IP e coordena os ciclos dos workers. Se o Redis falhar, os endpoints limitados devolvem erro e os workers retomam no próximo ciclo disponível. Pedidos, filas de integrações e eventos continuam duráveis no PostgreSQL. [TLS no cliente Redis](https://redis.io/docs/latest/develop/clients/nodejs/connect/), [ACL do Redis](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/)
- Para experimentar Redis localmente, use `docker compose --profile redis up -d redis` e configure `REDIS_URL=redis://127.0.0.1:6379` no `.env` local. Esse Redis é destinado ao desenvolvimento na própria máquina.

## Backups e restauração

O serviço `backup` inicia um dump lógico do schema `public` ao subir e repete a cada 24 horas por padrão. O dump sai do PostgreSQL por TLS, é criptografado com o certificado de recuperação e só recebe o nome final `.dump.cms` quando a gravação termina. Falhas são registradas e têm nova tentativa após cinco minutos. O volume de destino deve usar armazenamento de acesso restrito. Envie cópias criptografadas para armazenamento externo versionado e defina retenção e alertas com o controlador. Sem `ORLA_BACKUP_KEEP_DAYS`, as cópias locais se acumulam até encher o disco. Com um número de dias, o serviço apaga as mais antigas depois de cada backup novo e sempre mantém a mais recente. O contêiner entra como root só para copiar os segredos e assumir a pasta de destino; o backup roda como `postgres`, UID 70, dono dos arquivos. [Backups lógicos do PostgreSQL](https://www.postgresql.org/docs/17/backup-dump.html)

Para gerar uma cópia sob demanda, use:

```sh
docker compose --env-file "$ORLA_COMPOSE_ENV" -f compose.deploy.yml run --rm --no-deps backup backup
```

Para restaurar, use uma máquina e um cluster de recuperação isolados. Crie um banco vazio chamado `orla_restore_<identificador>`. Use um arquivo obtido do armazenamento confiável de backups. Configure as variáveis `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, `PGSSLMODE=verify-full` e `PGSSLROOTCERT`, com a senha via `PGPASSWORD_FILE` ou o mecanismo de autenticação da instalação. Disponibilize `ORLA_BACKUP_CERT` e `ORLA_RESTORE_KEY` apenas na máquina de recuperação. Para uma chave privada protegida, informe a senha por um arquivo restrito do cofre em `ORLA_RESTORE_KEY_PASSWORD_FILE`. Aponte `ORLA_RESTORE_TMP_DIR` para um diretório privado em volume criptografado ou tmpfs.

```sh
node docker/deploy/backup.mjs restore /caminho/arquivo.dump.cms
```

O script verifica o backup criptografado antes de abrir a transação de restauração. Ele recusa banco sem o prefixo de recuperação e destino com objetos existentes. Antes de liberar acesso, confirme dados, permissões e chaves da época do backup. Reaplique exclusões e bloqueios de privacidade e reconcilie operações de pagamento, entrega e e-mail com os provedores antes de iniciar workers. [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html), [OpenSSL CMS](https://docs.openssl.org/3.5/man1/openssl-cms/)

O ensaio `npm run test:restore` usa PostgreSQL, `psql`, `pg_dump`, `pg_restore` e OpenSSL. No Windows, o runner procura PostgreSQL e o OpenSSL do Git nas instalações comuns. Use `PG_BIN_DIR` e `OPENSSL_BIN` para caminhos alternativos.

O [monitoramento](MONITORAMENTO.md) adiciona o painel, a coleta centralizada e os alertas por meio de um manifesto complementar.
