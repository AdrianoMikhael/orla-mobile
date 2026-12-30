# Integrações da Planeta Imports

Pagamento pela internet, entrega e chat estão desligados (`ONLINE_STORE_ENABLED=false`). O e-mail continua ativo. O serviço fiscal tem [documento próprio](NOTA-FISCAL.md).

O desenvolvimento usa `PAYMENT_PROVIDER=mock` e `DELIVERY_PROVIDER=mock`. A suíte usa `EMAIL_PROVIDER=mock`. Execute `npm test` para os contratos com respostas HTTP simuladas e `npm run test:integration` para os fluxos com PostgreSQL isolado.

Para testar códigos de e-mail manualmente no próprio computador, use `NODE_ENV=development`, `EMAIL_PROVIDER=console` e `DEV_MAILBOX_ENABLED=true`. Reinicie a API e use a conta do proprietário. Identifique o job em `GET /api/v1/admin/integration-jobs?kind=AUTH_EMAIL` e leia-o uma vez com `POST /api/v1/admin/development-mailbox/:id/read`, pelo localhost. As mensagens ficam em memória por até 10 minutos. `DEV_MAILBOX_FILE` também as grava num arquivo; só vale com a caixa ligada, que a produção recusa. Desative a caixa no fim do teste.

## Adaptadores preparados para homologação

| Serviço | Adaptador | Configuração reservada |
| --- | --- | --- |
| Pagamento | `stripe` | `PAYMENT_API_KEY`, `PAYMENT_CHECKOUT_SUCCESS_URL`, `PAYMENT_CHECKOUT_CANCEL_URL`, `PAYMENT_WEBHOOK_SECRET` |
| E-mail | `brevo` | `BREVO_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME` |
| E-mail | `gmail` | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `EMAIL_FROM` |
| Entrega | `99` | `DELIVERY_99_CLIENT_ID`, `DELIVERY_99_CLIENT_SECRET`, `DELIVERY_99_PICKUP_JSON`, `DELIVERY_99_VEHICLE_TYPE`, `DELIVERY_WEBHOOK_SECRET` |
| Entrega | `gami` | Ponto de extensão reservado até obter o contrato técnico da Gâmi. |

### Pagamento

O adaptador Stripe cria uma sessão de checkout hospedada em BRL com o valor calculado pelo Orla. O ID do pedido é a referência da sessão e a base da chave de idempotência na criação. O cancelamento expira a sessão. O reembolso verifica o valor e a moeda antes de usar o PaymentIntent da sessão e mantém a referência da operação durante as retentativas. [Checkout Stripe](https://docs.stripe.com/api/checkout/sessions/create), [reembolsos Stripe](https://docs.stripe.com/api/refunds/create)

### E-mail

A Brevo recebe a mensagem em `POST /v3/smtp/email`. Use a chave de API, que começa com `xkeysib-`, e um remetente verificado na conta. Se o bloqueio de IPs desconhecidos estiver ligado na Brevo, ele recusa servidores sem IP fixo, como os da Vercel. Uma retentativa pode gerar outra cópia da mensagem; o código dela continua de uso único. [Envio pela Brevo](https://developers.brevo.com/reference/send-transac-email)

O Gmail usa OAuth2 e envia MIME com uma identificação de mensagem estável nas retentativas. Na homologação, use uma caixa autorizada a enviar em nome de `EMAIL_FROM` e autorize o escopo `gmail.send`. O Gmail pode aceitar uma mensagem mesmo quando o cliente perde a resposta. O código de autenticação permanece de uso único se uma retentativa gerar outra cópia. [Envio de mensagens no Gmail](https://developers.google.com/workspace/gmail/api/guides/sending)

### Entrega

O adaptador da 99Entrega envia os dados de coleta e entrega, obtém uma estimativa em centavos e solicita a corrida com a referência estável do pedido. Antes de repetir uma solicitação, consulta essa referência. Se precisar criar a entrega e o preço superar o frete do pedido, sinaliza `QUOTE_CHANGED`. [API 99Entrega](https://entrega-api.99app.com/doc/api_reference.html)

`DELIVERY_99_PICKUP_JSON` recebe os campos `street`, `number`, `district`, `city`, `state`, `postalCode`, `name` e `phone`. `country` (`BR`) e `complement` são opcionais. A solicitação administrativa pede a faixa de peso `1kg`, `5kg` ou `10kg`. O telefone do destinatário vem de `address.recipientPhone` ou do cadastro do cliente. Na homologação, confirme o formato de CEP e endereço aceito pela conta parceira.

A Gâmi informa que disponibiliza integrações comerciais. O adaptador reservado precisa da documentação do parceiro para definir autenticação, cotação, solicitação e eventos. [Integrações da Gâmi](https://gamidelivery.com.br/empresas/)

## Fila e indisponibilidade

- Cotação e checkout usam `INTEGRATION_TIMEOUT_MS` de 3000 ms por padrão. Só repetem uma vez em falha temporária, com a mesma referência e respeitando o `Retry-After`. Se a cotação falhar, o pedido ainda não reservou estoque. Se o checkout falhar, a reserva é liberada pelo ciclo do pedido.
- A API grava o envio de e-mail na mesma transação do código de recuperação, da troca de senha ou do convite. A tarefa de solicitar entrega também é persistida no PostgreSQL.
- O worker roda a cada cinco segundos enquanto a API estiver ligada. Falhas transitórias geram até cinco tentativas na fila de integrações. Falhas definitivas ficam em `FAILED`. Mensagens vencidas são descartadas e o conteúdo criptografado da tarefa é removido quando ela termina.
- Cancelamentos de checkout e reembolsos continuam na fila de ações de pagamento. Após seis tentativas ou uma falha definitiva, ficam em `NEEDS_REVIEW`.
- Gerentes e administradores podem consultar `GET /api/v1/admin/integration-jobs` com filtros opcionais por `kind` e `status`. A listagem mostra estado, tentativas e código de erro, mantendo o conteúdo das tarefas fora da resposta.

Em caso de resultado incerto, consulte o provedor pela referência já registrada antes de iniciar uma operação manual. Guarde as credenciais reais no cofre previsto para a última etapa.

## Notificações recebidas

Os endpoints validam o corpo original e gravam os eventos autenticados antes de devolver `204`. O código HTTP confirma o recebimento. O worker aplica o evento em segundo plano, a cada cinco segundos enquanto a API estiver ligada. Uma notificação repetida mantém o conteúdo original e incrementa o contador. O mesmo ID pode existir em canais distintos de pagamento e entrega.

- **Simulação.** Use `POST /api/v1/webhooks/payments/mock` ou `/deliveries/mock` com `application/json`, `X-Webhook-Timestamp` em segundos Unix e `X-Webhook-Signature` em hexadecimal. A mensagem autenticada é o timestamp, um ponto e os bytes do JSON. Use o segredo local de teste do canal correspondente. O corpo contém `id`, `type` e `data.externalId` e `data.status`. O campo opcional `occurredAt` é a hora do evento, distinta da hora da assinatura.
- **Stripe.** O caminho preparado é `POST /api/v1/webhooks/payments/stripe`. O receptor verifica `Stripe-Signature`, a tolerância padrão de cinco minutos, o ambiente `PAYMENT_WEBHOOK_LIVE_MODE` e, no processamento, o valor e a moeda do pedido. O modo de teste é o padrão de desenvolvimento. Produção exige modo ativo e as credenciais correspondentes. [Webhooks Stripe](https://docs.stripe.com/webhooks)
- **99Entrega.** O caminho preparado é `POST /api/v1/webhooks/deliveries/99`. O receptor verifica o HMAC e o timestamp incluído no corpo assinado. Configure uma única codificação em `DELIVERY_99_WEBHOOK_ENCODING`. A seção de verificação da documentação usa Base64 e o exemplo usa hexadecimal. Confirme o formato da sua conta na homologação. O worker consulta o detalhe do pedido para distinguir entrega, devolução ao remetente e reatribuição. [Webhook 99Entrega](https://entrega-api.99app.com/doc/webhook.html), [detalhes do pedido](https://entrega-api.99app.com/doc/en/api_reference.html#iv-get-order-details)
- **Outros serviços.** O Gmail faz apenas envio de e-mail neste projeto. Os eventos da Gâmi dependem do contrato técnico da parceria.

Após o pagamento confirmado, eventos de pendência ou recusa ficam como ignorados. Uma confirmação recebida após a liberação da reserva segue para reembolso. Uma entrega concluída preserva o estado e a hora de conclusão. Eventos antigos ou regressivos ficam registrados sem alterar o pedido.

Gerentes e administradores consultam `GET /api/v1/admin/webhooks` e o histórico em `GET /api/v1/admin/webhooks/:id`. Falhas transitórias recebem até cinco tentativas com intervalo crescente. Somente administradores podem solicitar `POST /api/v1/admin/webhooks/:id/retry` para falhas elegíveis, com limite de três reprocessamentos manuais. Cada reprocessamento usa o evento autenticado que já está salvo. A listagem exibe referências, estados, tentativas e códigos. O corpo bruto, as assinaturas e os segredos ficam fora da fila.

A suíte usa assinaturas e respostas de teste. As credenciais e a verificação nas contas dos provedores ficam para a última etapa.
