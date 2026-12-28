# Operação interna da loja

As rotas de negócio usam o prefixo `/api/v1`. Envie `Authorization: Bearer <access-token>` nas operações protegidas. O cadastro de clientes foi desativado. O histórico de clientes e pedidos anteriores permanece no PostgreSQL para consulta e operação autorizadas.


## Acessos

| Ação | Atendente `STAFF` | Gerente `MANAGER` | Proprietário `ADMIN` |
| --- | --- | --- | --- |
| Buscar itens, ler código e registrar venda de balcão | Sim | Sim | Sim |
| Consultar vendas no painel interno | Próprias vendas de balcão | Histórico operacional | Histórico operacional |
| Ajustar saldo, registrar perdas, contar estoque e receber compras | | Sim | Sim |
| Consultar financeiro detalhado e registrar estorno de balcão | | | Sim, com MFA |
| Convidar e bloquear contas da equipe | | | Sim, com MFA |

No desenvolvimento, use a conta administradora já criada pelo seed. Para uma instalação nova com o banco migrado, um operador autorizado pode executar `npm run auth:create-owner` com `ORLA_OWNER_EMAIL`, `ORLA_OWNER_NAME` e `ORLA_OWNER_PASSWORD_FILE`. O último campo aponta para um arquivo de segredo com acesso restrito. Cadastre o autenticador com `npm run auth:enroll-admin -- email-do-proprietario` antes do primeiro login.

O proprietário envia `POST /store/team/invitations` com `{name,email,role}`. Os papéis aceitos no convite são `STAFF` e `MANAGER`. O código segue por e-mail, expira após 24 horas e funciona uma vez em `POST /auth/staff/accept-invitation` com `{token,newPassword}`. Um reenvio invalida o convite anterior. A rota `GET /store/team` lista os acessos e `PATCH /admin/users/:id/status` com `{"status":"BLOCKED"}` encerra as sessões e invalida códigos pendentes. Há um [ensaio de e-mail local](INTEGRATIONS.md) para usar antes de configurar Gmail.

## Balcão

| Método e rota | Uso |
| --- | --- |
| `GET /store/items?sku=APL-IP15-128-PT` | Localiza o SKU exato cadastrado. |
| `GET /store/items?search=iphone&available=true` | Busca início do SKU, nome ou marca. Admite `category`, `tracking`, `available`, `limit` e `after`. Retorna preço e saldo disponível. |
| `POST /store/items/scan` | Recebe `{kind:"IMEI",identifier:"..."}` ou `kind:"SERIAL"`. Retorna `unitId`, identificação mascarada, produto e situação da unidade. |
| `POST /store/sales` | Registra recebimento confirmado com o turno de caixa aberto e baixa o estoque na mesma transação. |
| `GET /store/sales` | Filtra por `number`, `sku`, `from` e `to`, `channel`, `status`, `paymentStatus`, `method` e `sellerId`. |
| `GET /store/sales/:id` | Mostra o valor, os itens e o pagamento da venda. |

Envie `Idempotency-Key` com uma chave diferente por venda. Para repetir a mesma operação após falha de conexão, envie a mesma chave e os mesmos dados. A primeira confirmação retorna `201` e a repetição retorna `200`. Agrupe todas as quantidades do mesmo SKU numa linha e informe um `unitId` para cada unidade serializada.

```json
{
  "method": "PIX",
  "paymentReference": "PIX-EXEMPLO-001",
  "paymentReceived": true,
  "expectedTotalCents": 159900,
  "items": [
    {
      "variantId": "b28489fc-d85b-4344-90c3-7d7c87415842",
      "quantity": 1,
      "unitIds": ["107a3483-20a5-495f-9443-83f0c125ffe1"]
    }
  ]
}
```

Use `CASH`, `PIX`, `CARD_DEBIT` ou `CARD_CREDIT`. Abra o turno em `POST /store/cash/shifts` e envie a referência externa para pagamentos eletrônicos. O atendente confirma o recebimento na maquininha, no banco ou no caixa antes de chamar a API. O preço vem do PostgreSQL e uma divergência devolve `SALE_PRICE_CHANGED`. Uma disputa pela mesma unidade permite uma única venda bem-sucedida. A operação gera movimentos de estoque, caixa, histórico de pedido e auditoria pelo usuário da sessão.

Em caso de falha de conexão, repita com a mesma chave. Se a API confirmar conflito de preço ou estoque após o recebimento externo, confira o pagamento no canal em que foi realizado antes de cobrar novamente.

## Financeiro

- `GET /store/finance/summary` soma recebimentos e estornos registrados, incluindo devoluções parciais. Use `from`, `to`, `channel`, `method` e `currency`. Os totais são strings de centavos inteiros para preservar a precisão.
- `GET /store/finance/movements` detalha cada lançamento. Use os filtros do resumo e `kind=RECEIPT` ou `kind=REFUND`. Admite número de venda, `after` e `limit`.
- `POST /store/sales/:id/refund` recebe `{reason,refundCompleted:true,itemsReceivedAndSellable:true}`. É para estorno integral já realizado no meio de pagamento, com todos os itens conferidos e aptos à revenda. Registra o estorno, devolve o saldo e aceita repetição sem efeito duplicado.
- `POST /store/sales/:id/returns` registra uma devolução confirmada por item. Use `RESTOCK` para revenda e `QUARANTINE` para avaria. As duas rotas de estorno exigem turno aberto do proprietário.

Informe períodos em ISO 8601 com fuso explícito, por exemplo `2026-12-01T00:00:00-03:00` até `2027-01-01T00:00:00-03:00`. O fim é exclusivo e o intervalo máximo é de 366 dias. Em buscas paginadas, mantenha os filtros e envie o `meta.nextCursor` anterior no parâmetro `after` até que fique nulo.

O saldo do relatório é recebimentos menos estornos confirmados no período. A compra com fornecedor continua no fluxo de compras. Taxas, despesas, emissão fiscal e conciliação bancária usam seus próprios processos. Registros históricos de estorno sem data aparecem no contador `historicalRefundsWithoutDate` quando o recebimento pertence ao período consultado.

As buscas de balcão retornam apenas os campos de consulta. A leitura de identificadores usa os índices existentes e os filtros por data, canal e SKU de venda usam índices próprios. A conferência do saldo e do preço ocorre no PostgreSQL. As verificações de acesso são feitas por rota, inclusive para códigos de convite e estorno. [Padrões de autorização da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Patterns_Cheat_Sheet.html)
