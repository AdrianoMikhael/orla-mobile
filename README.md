# Orla Mobile: back-end

API para a operação interna de uma loja de celulares e acessórios: catálogo, estoque por IMEI, vendas de balcão, caixa, compras, garantia, pedidos e chat.

**Status:** em desenvolvimento, testado com dados fictícios. Ainda não está em produção. Pagamento, entrega e e-mail usam simuladores por padrão.

## Tecnologias

Node.js 22, TypeScript, Express 5, PostgreSQL, Prisma, Zod, Socket.IO, Redis (opcional), Docker e Vitest.

## O que o projeto resolve

- **Estoque sem venda duplicada:** pedidos e baixas rodam em transações serializáveis, com `Idempotency-Key` para repetições seguras.
- **Aparelhos por IMEI:** o identificador é criptografado e só os últimos caracteres aparecem nas consultas.
- **Dinheiro sem erro de arredondamento:** valores são inteiros em centavos.
- **Acesso por função:** atendente, gerente e proprietário, com sessões renováveis e segundo fator para o proprietário.
- **Integrações trocáveis:** pagamento, entrega e e-mail ficam atrás de interfaces, com webhooks assinados e protegidos contra repetição.
- **Privacidade:** exportação, exclusão e retenção de dados pessoais.

## Rodar localmente

1. Suba o PostgreSQL com `docker compose up -d postgres` ou use uma instalação própria.
2. Copie `.env.example` para `.env` e troque todos os segredos. Para `FIELD_ENCRYPTION_KEY`, gere 32 bytes aleatórios em base64.
3. Instale e prepare o banco:

```sh
npm install
npm run prisma:generate
npm run db:migrate
npm run db:seed
```

4. Rode `npm run dev` e teste `GET http://localhost:3333/health/live`.

O seed cria dados fictícios e serve só para desenvolvimento. O arquivo `.env` nunca deve ir para o Git.

## Testes

| Comando | O que verifica |
| --- | --- |
| `npm run typecheck` | Tipos do TypeScript |
| `npm test` | Testes unitários, sem banco |
| `npm run test:integration` | API HTTP num PostgreSQL temporário |
| `npm run test:load` | Sessões simultâneas disputando a última unidade |
| `npm run test:restore` | Backup criptografado e restauração |

## Organização

- `src/modules`: autenticação, catálogo, pedidos, estoque, compras, loja, chat, privacidade e webhooks
- `src/integrations`: pagamento, entrega e e-mail
- `prisma`: modelo de dados e migrações
- `docker`: implantação e monitoramento
- `docs`: [contrato OpenAPI](docs/openapi.json), [uso pelo front-end](docs/FRONTEND.md), [segurança](docs/SECURITY.md), [infraestrutura](docs/INFRAESTRUTURA.md) e [operação interna](docs/OPERACAO-INTERNA.md)

## Autoria

Back-end desenvolvido por [Adriano Mikhael](https://github.com/AdrianoMikhael) na AJL Systems. A interface do Orla Mobile é um projeto de João Lucas e não faz parte deste repositório.
