# Planeta Imports Backend

Backend inicial para comercio, compras, estoque, chat, entrega terceirizada e administracao. Usa Node.js 22, TypeScript, Express 5, PostgreSQL e Prisma.

A operação é interna e só o proprietário entra. Vendedor e gerente dependem de `STAFF_ACCESS_ENABLED`, desligada. Consulte o [guia de balcão, vendas e financeiro](docs/OPERACAO-INTERNA.md) para criar os acessos e testar as rotas.

## Rodar localmente

1. Instale PostgreSQL 17 ou Docker Desktop. Com Docker: `docker compose up -d postgres`.
2. Copie `.env.example` para `.env` e troque todos os segredos. Para a chave de campos, gere 32 bytes aleatorios em base64.
3. Rode `npm install`, `npm run prisma:generate` e `npm run db:migrate -- --name initial`.
4. Rode `npm run db:seed` (somente desenvolvimento) e depois `npm run dev`.
5. Teste `GET http://localhost:3333/health/live` e `GET /health/ready`.

Comandos de qualidade: `npm run typecheck`, `npm test` e `npm run build`.

`npm start` inicializa o perfil de produção. Para verificar os parâmetros de produção sem iniciar o servidor, rode `npm run config:check` depois do build. Os comandos locais com mocks usam `npm run dev`. Consulte os [requisitos de produção](docs/SECURITY.md#validação-da-configuração-de-produção).

## Testes automatizados

- `npm test` roda os testes unitários sem PostgreSQL.
- `npm run test:integration` aplica as migrações e testa a API HTTP em um PostgreSQL temporário, com dados fictícios e serviços externos simulados. No Windows, o comando procura os binários na pasta padrão do PostgreSQL. Se estiverem em outro local, defina `PG_BIN_DIR` com o caminho da pasta `bin`.
- `npm run test:restore` ensaia o backup criptografado e a restauração num PostgreSQL temporário com dados fictícios.
- `npm run test:load` simula 60 sessões simultâneas e disputa pela última unidade em um PostgreSQL descartável. Use `ORLA_LOAD_CLIENTS` para variar a carga conforme o [guia de desempenho](docs/DESEMPENHO.md).
- `npm run test:monitoring` valida as regras e o fluxo de logs e alertas com dados fictícios. Consulte os binários necessários no [guia de monitoramento](docs/MONITORAMENTO.md).
- Para usar uma instância já instalada, defina `ORLA_TEST_DATABASE_URL` com a URL de um banco local chamado `orla_test` e de um usuário com permissão de criar schemas nesse banco. O comando cria e remove um schema próprio para cada execução. Os bancos `orla` e `orla_shadow` ficam fora da suíte.

## Organizacao

- `prisma/schema.prisma`: banco, relacionamentos, indices e enums.
- `src/modules`: autenticacao, catalogo, pedidos, estoque, compras, admin, chat e webhooks.
- `src/integrations`: interfaces substituiveis de pagamento, entrega e e-mail.
- `docs/FRONTEND.md`: rotas e convencoes para conectar React/Vue/Next etc.
- `docs/openapi.json` contém o contrato HTTP importável no Postman.
- `docs/INTEGRATIONS.md`: onde ligar PSP, Gmail, 99/Gami.
- `docs/SECURITY.md`: controles atuais e checklist de producao.
- `docs/PRIVACIDADE.md` descreve criptografia, migração de dados legados, consentimentos, exportação, exclusão e retenção.
- `docs/INFRAESTRUTURA.md` descreve a implantação com HTTPS, Redis, PostgreSQL privado e backups.
- `docs/MONITORAMENTO.md` descreve métricas, alertas, painel e logs centralizados.
- `docs/TESTES-FINAIS.md` registra os ensaios de carga, a revisão de segurança e a retomada na homologação.

## Decisoes importantes

Valores monetarios sao inteiros em centavos. Pedidos usam `Idempotency-Key`. Estoque e bloqueado em transacoes serializaveis. IMEI nao fica em texto puro. Dados de cartao nao passam pela API: o cliente e redirecionado ao checkout do provedor.

