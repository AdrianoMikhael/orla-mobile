# Operação interna da loja

As rotas de negócio usam o prefixo `/api/v1`. Envie `Authorization: Bearer <access-token>` nas operações protegidas. O cadastro público de contas de cliente foi desativado. A equipe mantém um [cadastro de clientes da loja](#clientes-e-pontos), que não dá acesso ao sistema. O histórico de clientes e pedidos anteriores permanece no PostgreSQL para consulta e operação autorizadas.

## Acessos

**Só o proprietário entra.** As colunas de atendente e gerente valem apenas com `STAFF_ACCESS_ENABLED=true`; a chave nasce desligada.

| Ação | Atendente `STAFF` | Gerente `MANAGER` | Proprietário `ADMIN` |
| --- | --- | --- | --- |
| Buscar itens, ler código e registrar venda de balcão | Sim | Sim | Sim |
| Cadastrar, buscar e editar cliente da loja, ver contato e pontos | Sim | Sim | Sim |
| Remover os dados pessoais de um cliente da loja | | Sim | Sim |
| Consultar vendas no painel interno | Próprias vendas de balcão | Histórico operacional | Histórico operacional |
| Ajustar saldo, registrar perdas, contar estoque e receber compras | | Sim | Sim |
| Consultar entradas e saídas do estoque | | Sim | Sim |
| Emitir e consultar nota | Próprias vendas de balcão | Sim | Sim |
| Enviar nota ao governo | | Sim | Sim |
| Cancelar nota e mudar os dados da loja | | | Sim |
| Consultar financeiro detalhado e registrar estorno de balcão | | | Sim |
| Convidar e bloquear contas da equipe | | | Sim |

No desenvolvimento, use a conta administradora já criada pelo seed. Para uma instalação nova com o banco migrado, um operador autorizado pode executar `npm run auth:create-owner` com `ORLA_OWNER_EMAIL`, `ORLA_OWNER_NAME` e `ORLA_OWNER_PASSWORD_FILE`. O último campo aponta para um arquivo de segredo com acesso restrito. A pessoa já entra com o e-mail e a senha.

Com a chave ligada, o proprietário envia `POST /store/team/invitations` com `{name,email,role}`. Os papéis aceitos no convite são `STAFF` e `MANAGER`. O código segue por e-mail, expira após 24 horas e funciona uma vez em `POST /auth/staff/accept-invitation` com `{token,newPassword}`. Um reenvio invalida o convite anterior. A rota `GET /store/team` lista os acessos e `PATCH /admin/users/:id/status` com `{"status":"BLOCKED"}` encerra as sessões e invalida códigos pendentes. Há um [ensaio de e-mail local](INTEGRATIONS.md) para usar antes de configurar Gmail.

## Balcão

| Método e rota | Uso |
| --- | --- |
| `GET /store/items?sku=APL-IP15-128-PT` | Localiza o SKU exato cadastrado. |
| `GET /store/items?search=iphone&available=true` | Busca início do SKU, nome ou marca. Admite `category`, `tracking`, `available`, `limit` e `after`. Retorna preço e saldo disponível. |
| `POST /store/items/scan` | Recebe `{kind:"IMEI",identifier:"..."}` ou `kind:"SERIAL"`. Retorna `unitId`, identificação mascarada, produto e situação da unidade. |
| `POST /store/sales` | Registra recebimento confirmado com o turno de caixa aberto e baixa o estoque na mesma transação. |
| `GET /store/sales` | Filtra por `number`, `sku`, `from` e `to`, `channel`, `status`, `paymentStatus`, `method`, `sellerId` e `customerId`. |
| `POST /store/sales/:id/invoice` | Emite a [nota](NOTA-FISCAL.md) da venda. Usa o CPF do cadastro do cliente. Aceita `{taxId}` para trocar por CNPJ ou outro CPF. |
| `GET /admin/inventory/movements` | Entradas e saídas do estoque, com `from` e `to`, `variantId`, `direction` (`in` ou `out`) e `after`. `meta.totals` soma as unidades do período. |
| `GET /store/sales/:id` | Mostra o valor, os itens, o pagamento, o cliente e os pontos da venda. |

Envie `Idempotency-Key` com uma chave diferente por venda. Para repetir a mesma operação após falha de conexão, envie a mesma chave e os mesmos dados. A primeira confirmação retorna `201` e a repetição retorna `200`. Agrupe todas as quantidades do mesmo SKU numa linha e informe um `unitId` para cada unidade serializada.

```json
{
  "method": "PIX",
  "paymentReference": "PIX-EXEMPLO-001",
  "paymentReceived": true,
  "discountCents": 10000,
  "customerId": "5f0c7a52-6a0f-4a52-9a0b-0c7a1f0f7d11",
  "expectedTotalCents": 149900,
  "items": [
    {
      "variantId": "b28489fc-d85b-4344-90c3-7d7c87415842",
      "quantity": 1,
      "unitIds": ["107a3483-20a5-495f-9443-83f0c125ffe1"]
    }
  ]
}
```

Use `CASH`, `PIX`, `CARD_DEBIT` ou `CARD_CREDIT`. Abra o turno em `POST /store/cash/shifts` e envie a forma que a pessoa escolheu na tela. Nenhum serviço de pagamento é chamado: a escolha vale como recebida e aparece na venda, no caixa e em `methodsToday` do painel. `paymentReference` é opcional; quando vem, o mesmo código não entra duas vezes. O atendente confere o recebimento na maquininha, no banco ou no caixa antes de escolher. O preço vem do PostgreSQL e uma divergência devolve `SALE_PRICE_CHANGED`. Uma disputa pela mesma unidade permite uma única venda bem-sucedida. A operação gera movimentos de estoque, caixa, histórico de pedido e auditoria pelo usuário da sessão.

`customerId` é obrigatório, e o cliente precisa ter nome, telefone, e-mail e CPF: faltando algum, a resposta é `409 CUSTOMER_INCOMPLETE`. `discountCents` é opcional. O desconto vem em centavos, precisa ser menor que a soma dos itens (`DISCOUNT_TOO_HIGH`) e `expectedTotalCents` já é o valor com desconto. Não há limite de desconto por papel: o valor fica na auditoria da venda.

Em caso de falha de conexão, repita com a mesma chave. Se a API confirmar conflito de preço ou estoque após o recebimento externo, confira o pagamento no canal em que foi realizado antes de cobrar novamente.

## Clientes e pontos

| Método e rota | Uso |
| --- | --- |
| `POST /store/customers/search` | `{text?,after?,limit?}`. Busca por nome, CPF completo, telefone com DDD ou os quatro últimos números do telefone. Vai no corpo para não deixar dado pessoal em endereço e log. |
| `POST /store/customers` | `{name,contact:{phone,email,cpf}}`, tudo obrigatório. Telefone ou CPF repetido devolve `CUSTOMER_PHONE_IN_USE` ou `CUSTOMER_CPF_IN_USE` com o cliente que já o usa. Envie `Idempotency-Key`: repetir com os mesmos dados devolve o mesmo cliente, com `200`. |
| `GET /store/customers/:id` | Nome, quatro últimos números do telefone e do CPF, `complete` (se pode comprar), pontos e quantidade de compras. |
| `PATCH /store/customers/:id` | Muda nome ou contato. O contato é trocado inteiro, com os três dados. |
| `GET /store/customers/:id/contact` | Telefone, e-mail e CPF completos. Cada leitura fica na auditoria. |
| `GET /store/customers/:id/loyalty` | Extrato de pontos. |
| `DELETE /store/customers/:id` | Gerente ou proprietário. Apaga os dados pessoais e conserva vendas e pontos. Recusa com garantia aberta. |

A venda gera 1 ponto a cada R$ 10,00 pagos, já com o desconto e sem fração. O saldo é a soma do extrato. A devolução estorna os pontos até a venda valer o que restou pago. Não há resgate de pontos.

## Financeiro

- `GET /store/finance/summary` soma recebimentos e estornos registrados, incluindo devoluções parciais. Use `from`, `to`, `channel`, `method` e `currency`. Os totais são strings de centavos inteiros para preservar a precisão.
- `GET /store/finance/movements` detalha cada lançamento. Use os filtros do resumo e `kind=RECEIPT` ou `kind=REFUND`. Admite número de venda, `after` e `limit`.
- `POST /store/sales/:id/refund` recebe `{reason,refundCompleted:true,itemsReceivedAndSellable:true}`. É para estorno integral já realizado no meio de pagamento, com todos os itens conferidos e aptos à revenda. Registra o estorno, devolve o saldo e aceita repetição sem efeito duplicado.
- `POST /store/sales/:id/returns` registra uma devolução confirmada por item. Use `RESTOCK` para revenda e `QUARANTINE` para avaria. As duas rotas de estorno exigem turno aberto do proprietário. Em venda com desconto, a devolução por item estorna a parte proporcional do que foi pago, e a última fecha o total.

Informe períodos em ISO 8601 com fuso explícito, por exemplo `2026-12-01T00:00:00-03:00` até `2027-01-01T00:00:00-03:00`. O fim é exclusivo e o intervalo máximo é de 366 dias. Em buscas paginadas, mantenha os filtros e envie o `meta.nextCursor` anterior no parâmetro `after` até que fique nulo.

O saldo do relatório é recebimentos menos estornos confirmados no período. A compra com fornecedor continua no fluxo de compras. Taxas, despesas, emissão fiscal e conciliação bancária usam seus próprios processos. Registros históricos de estorno sem data aparecem no contador `historicalRefundsWithoutDate` quando o recebimento pertence ao período consultado.

As buscas de balcão retornam apenas os campos de consulta. A leitura de identificadores usa os índices existentes e os filtros por data, canal e SKU de venda usam índices próprios. A conferência do saldo e do preço ocorre no PostgreSQL. As verificações de acesso são feitas por rota, inclusive para códigos de convite e estorno. [Padrões de autorização da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Patterns_Cheat_Sheet.html)
