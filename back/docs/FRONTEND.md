# Contrato do frontend com a API da Planeta Imports

Use `http://localhost:3333` em desenvolvimento. Todas as rotas de negócio abaixo começam com `/api/v1`. Para importar operações no Postman, use a [especificação OpenAPI](openapi.json). O [guia de operação interna](OPERACAO-INTERNA.md) descreve os fluxos de balcão e financeiro. As rotas de pedidos online, chat e webhooks descritas aqui respondem 404 enquanto `ONLINE_STORE_ENABLED` for `false`.

## Origens e sessão

| Ambiente | Frontend | API |
| --- | --- | --- |
| Desenvolvimento | `http://localhost:5173` | `http://localhost:3333` |
| Homologação | `https://homologacao.sua-empresa.com.br` | A mesma origem |
| Produção | `https://loja.sua-empresa.com.br` | A mesma origem |

Preencha `FRONTEND_URLS` com origens exatas, separadas por vírgula. Origem inclui esquema, host e porta. Em desenvolvimento, use `localhost` nos dois lados ou configure `127.0.0.1` nos dois lados. A API aceita as origens configuradas e a própria origem pública em `API_BASE_URL`. Clientes HTTP sem `Origin`, como Postman e chamadas de servidor, continuam sujeitos à autenticação da rota.

O preflight aceita `Authorization`, `Content-Type`, `Idempotency-Key` e `X-Orla-Session`. Nos retornos a origens permitidas, o frontend pode ler `X-Request-Id`, `Retry-After`, `RateLimit` e `RateLimit-Policy`. Um navegador que acesse a API de uma origem bloqueada normalmente mostra um erro de CORS, mesmo que o servidor tenha respondido com `403 ORIGIN_NOT_ALLOWED`. [CORS no Express](https://expressjs.com/en/resources/middleware/cors/)

- Guarde o access token apenas em memória e use `Authorization: Bearer …`. Ao recarregar a página, renove a sessão e consulte `GET /auth/me`. Evite gravar access tokens em `localStorage`, `sessionStorage`, URLs ou logs.
- Envie `credentials: "include"` em login, renovação e logout. O backend administra o refresh token em um cookie `HttpOnly`, restrito ao host da API e ao caminho `/api/v1/auth`. Em implantação HTTPS, o cookie também usa `Secure`. A política padrão `SameSite=Lax` atende frontend e API no mesmo site, inclusive em subdomínios HTTPS distintos. O JavaScript só recebe o access token. [Atributos de cookies no MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)
- Se frontend e API estiverem em sites diferentes, prefira servi-los sob o mesmo domínio registrável. Para usar a arquitetura entre sites, configure `AUTH_COOKIE_SAME_SITE=none` no perfil HTTPS e envie `X-Orla-Session: 1` no login, refresh e logout. A lista CORS continua obrigatória e o navegador pode restringir cookies de terceiros. Valide a sessão nos navegadores usados pelo público. [Proteção contra CSRF no OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- Serialize as renovações no cliente. Use uma promessa compartilhada por aba e, quando houver várias abas, um mecanismo entre abas como Web Locks. A renovação gira o cookie e reutilizar o anterior invalida a sessão. Ao receber `401 INVALID_TOKEN` numa rota protegida, tente renovar uma vez. Se a renovação receber `401`, descarte o access token e encaminhe para o login. No logout ou troca de senha, limpe o estado da sessão e desconecte o Socket.IO.

### Exemplo de login, retomada e perfil

```js
const api = "http://localhost:3333/api/v1";

const login = await fetch(`${api}/auth/login`, {
  method: "POST",
  credentials: "include",
  headers: { "Content-Type": "application/json", "X-Orla-Session": "1" },
  body: JSON.stringify({ email: "funcionario@example.test", password: "Senha-Ficticia-123!" }),
});
if (!login.ok) throw (await login.json()).error;
let accessToken = (await login.json()).data.accessToken;

// Execute este bloco na inicialização da sessão ou quando o access token expirar.
const refresh = await fetch(`${api}/auth/refresh`, {
  method: "POST",
  credentials: "include",
  headers: { "X-Orla-Session": "1" },
});
if (!refresh.ok) throw (await refresh.json()).error;
accessToken = (await refresh.json()).data.accessToken;
const me = await fetch(`${api}/auth/me`, {
  headers: { Authorization: `Bearer ${accessToken}` },
});
if (!me.ok) throw (await me.json()).error;
const profile = (await me.json()).data;
```

Use um usuário fictício com e-mail verificado. Consulte o [procedimento local de e-mail de teste](INTEGRATIONS.md) para obter os códigos de verificação e recuperação.

## Respostas e erros

- Respostas JSON de recurso usam `data`. Listagens ou exportações com paginação podem trazer `meta`. `204` não tem corpo. `202` indica solicitação aceita ou enfileirada. A recuperação de senha devolve uma mensagem genérica.
- Para requisições com corpo, envie `Content-Type: application/json`. IDs usam UUID, valores monetários usam inteiros em centavos e datas são serializadas em ISO 8601.
- Leia `error.code` para decidir a ação, `error.message` para exibi-la e `error.details` para apontar campos inválidos. `error.requestId` corresponde ao cabeçalho `X-Request-Id` e pode ser informado ao suporte.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Dados invalidos.",
    "requestId": "bffe91a3-7764-41fc-a2a0-ac139b099010",
    "details": [
      { "path": "body.email", "message": "Invalid email address" }
    ]
  }
}
```

| HTTP | Códigos comuns | Ação do cliente |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR`, `INVALID_JSON`, `IDEMPOTENCY_KEY_REQUIRED` | Corrija os campos, o JSON ou o cabeçalho. |
| 401 | `INVALID_CREDENTIALS`, `INVALID_TOKEN`, `MISSING_REFRESH_TOKEN` | No login, informe os dados solicitados. Em rota protegida, use o fluxo de renovação. |
| 403 | `FORBIDDEN`, `ORIGIN_NOT_ALLOWED`, `SESSION_HEADER_REQUIRED` | Confira o papel ou a configuração de navegador. |
| 404 | `ROUTE_NOT_FOUND`, `ORDER_NOT_FOUND`, `PRODUCT_NOT_FOUND` | Confira URL, identificador e acesso ao recurso. |
| 409 | `IDEMPOTENCY_CONFLICT`, `INVALID_ORDER_TRANSITION`, `INVENTORY_COUNT_STALE` | Recarregue o estado ou trate o conflito da operação. |
| 413 / 415 | `BODY_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` | Respeite o tamanho limite e o tipo de corpo. |
| 429 | `RATE_LIMITED`, `AUTH_RATE_LIMITED`, `LOGIN_RATE_LIMITED` | Aguarde o tempo de `Retry-After` antes de repetir. |
| 500 / 503 | `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`, `CHECKOUT_UNAVAILABLE` | Mostre falha temporária e conserve o ID da requisição para o suporte. |

## Mapa das rotas

### Conta, catálogo e pedidos

| Método e rota | Acesso | Entrada ou resultado |
| --- | --- | --- |
| `POST /auth/staff/accept-invitation` | Código de convite | Só com `STAFF_ACCESS_ENABLED=true`. `{token,newPassword}`. Confirma a posse do convite, ativa a conta e retorna `204`. |
| `POST /auth/login` | Público | `{email,password}`. Retorna perfil, access token e cookie. |
| `GET /auth/me` | Bearer | Perfil da sessão com `id`, `name`, `email`, `role` e `status`. |
| `POST /auth/refresh` | Cookie | Retorna access token e gira o cookie. Corpo vazio. |
| `POST /auth/logout` | Cookie, se houver | Revoga a sessão, limpa o cookie e retorna `204`. |
| `POST /auth/forgot-password` | Público | `{email}`. Sempre devolve mensagem genérica em `202` para um formato válido. |
| `POST /auth/reset-password` | Código de recuperação | `{email,code,newPassword}`, com o código de seis números do e-mail. Retorna `204`. |
| `POST /auth/change-password` | Bearer | `{currentPassword,newPassword}`. Retorna `204` e encerra as sessões. |
| `GET /catalog/categories` | Equipe | Categorias ativas. |
| `GET /catalog/products` | Equipe | Filtros `search`, `category` por slug, `page` e `limit` de até 50. Cache interno de 2 segundos por padrão. O checkout confirma preço e quantidade. |
| `GET /catalog/products/:slug` | Equipe | Detalhe do produto e suas variações. |
| `POST /orders` | Gerente ou proprietário | Itens, `buyer:{name,email}` e endereço, com `Idempotency-Key`. Retorna `201`. |
| `GET /orders/mine` | Bearer | Pedidos do usuário em páginas de 20, via `page`. |
| `GET /orders/:id` | Titular ou equipe | Detalhe do titular com endereço e histórico. A equipe recebe resumo operacional. |
| `POST /orders/:id/cancel` | Gerente ou proprietário titular | Cancela enquanto estiver em `PENDING_PAYMENT`, `PAID` ou `PACKING`. |
| `POST /orders/:id/return` | Gerente ou proprietário titular | `{reason}` para solicitar devolução integral de um pedido online entregue. |

Exemplo de corpo para `POST /api/v1/orders`. Substitua `variantId` pelo ID vindo de `variants` no catálogo. Gere um UUID com `crypto.randomUUID()` para o cabeçalho `Idempotency-Key` e guarde-o para repetir a mesma tentativa.

```json
{
  "items": [{ "variantId": "e16fdab0-ae83-4244-bd31-427a30000250", "quantity": 1 }],
  "address": {
    "recipient": "Cliente de teste",
    "postalCode": "01001000",
    "street": "Rua de teste",
    "number": "10",
    "district": "Centro",
    "city": "São Paulo",
    "state": "SP",
    "country": "BR"
  }
}
```

Na compra real, use o checkout hospedado recebido em `data.payment.checkoutUrl`. Confirme o resultado consultando `GET /orders/:id`, porque o webhook é processado em segundo plano. Em `503 CHECKOUT_UNAVAILABLE`, a tentativa fica registrada e a reserva é liberada. Use uma nova chave para iniciar outra tentativa. Em checkout ainda em preparação, consulte o mesmo pedido. As URLs de checkout do mock são referências de teste. Para homologar o ciclo, simule o pagamento pelo fluxo de webhooks documentado para operação local. [Integrações e webhooks](INTEGRATIONS.md)

### Chat e privacidade

| Método e rota | Acesso | Entrada ou resultado |
| --- | --- | --- |
| `POST /chat/conversations` | Bearer | `{title,orderId?}`. Cria a conversa e retorna `201`. |
| `GET /chat/conversations` | Participante | Conversas das quais a conta participa. |
| `GET /chat/conversations/:id/messages` | Participante | Histórico da conversa. |
| `POST /chat/conversations/:id/messages` | Participante | `{body}` com até 4.000 caracteres. Retorna `201`. |
| `GET /chat/support-queue` | Gerente ou admin | Fila de atendimento com dados resumidos. |
| `POST /chat/conversations/:id/participants` | Gerente ou admin | `{userId}` de um colaborador para assumir atendimento. |
| `GET /privacy/consents` | Cliente | Escolha de marketing e versão vigente do aviso. |
| `PUT /privacy/consents/marketing-email` | Cliente | `{granted,noticeVersion?}`. Informe a versão vigente para conceder. |
| `POST /privacy/export` | Cliente | `{password,section?,after?}`. Continue uma seção com `meta.nextCursor`. |
| `GET /privacy/erasure-requests` | Cliente | Protocolos da própria conta. |
| `POST /privacy/erasure-requests` | Cliente | `{password}`. Retorna protocolo em `202`. |

No Socket.IO use a URL base da API, `path: "/chat"` e `auth: { token: accessToken }`. Envie `message:send` com `{conversationId,body}` e receba `message:new` apenas em conversas das quais a conta participa. O callback de envio devolve `{ok:true,data}` ou `{ok:false,error}`. Na renovação, atualize o token da conexão e reconecte. O REST serve para carregar o histórico e recuperar mensagens após perder a conexão. [Configuração do Socket.IO](https://socket.io/docs/v4/handling-cors/)

### Administração, estoque e compras

| Método e rota | Acesso | Entrada ou resultado |
| --- | --- | --- |
| `GET /admin/dashboard` | Gerente ou admin | Indicadores, estoque baixo e pedidos recentes. |
| `GET /admin/audit-logs?view=&after=&limit=` | Admin | Auditoria com campos operacionais mínimos e o desconto da venda. `view` aceita `access`, `changes` e `discounts`. |
| `PATCH /admin/users/:id/status` | Admin | `{status: "ACTIVE" ou "BLOCKED"}` para conta verificada fora do papel admin. |
| `GET /admin/orders/:id/shipping-address` | Gerente ou admin | Endereço do pedido em expedição, com auditoria. |
| `PATCH /admin/orders/:id/status` | Gerente ou admin | `{status}` com `PACKING`, `READY_FOR_DELIVERY`, `SHIPPED` ou `DELIVERED`, respeitando a ordem do fluxo. |
| `POST /admin/orders/:id/cancel` | Gerente ou admin | Cancelamento administrativo. |
| `POST /admin/orders/:id/return/receive` | Gerente ou admin | Confirma recebimento, repõe o estoque e encaminha o reembolso. |
| `POST /admin/orders/:id/request-delivery` | Gerente ou admin | `{packageWeight?}` com `1kg`, `5kg` ou `10kg`. Obrigatório na 99Entrega. `202` enquanto a solicitação está na fila. |
| `GET /admin/inventory` | Equipe | Saldo, `stockVersion` e filtro opcional `search`. Custos são restritos a gerente e admin. |
| `GET /admin/inventory/variants/:id/units` | Equipe | Identificadores mascarados. Use `after` com `meta.nextCursor` e `limit` de até 100. |
| `POST /admin/inventory/adjustments` | Gerente ou proprietário | `{variantId,quantity,reason,identifiers?,unitIds?}`. Entradas serializadas recebem identificadores, saídas recebem IDs de unidades. |
| `POST /admin/inventory/dispositions` | Gerente ou admin | `{variantId,kind,quantity,reason,unitIds?}`. Tipos `LOSS`, `DAMAGE`, `RECOVERY`. |
| `POST /admin/inventory/counts` | Gerente ou admin | `{variantId,countedQuantity,expectedStockVersion,reason,unitIds?}`. Reconsulte o estoque se a versão mudou. |
| `GET /admin/purchases` | Gerente ou admin | Compras filtradas por `supplierId`, `status`, `from` e `to`, paginadas por `after` e `limit`. |
| `GET /admin/purchases/:id` | Gerente ou admin | Detalhe da compra. |
| `POST /admin/purchases/:id/cancel` | Gerente ou admin | Cancela uma compra ainda sem recebimento. |
| `GET /admin/purchases/suppliers` | Gerente ou admin | Fornecedores ativos, com filtro `search` opcional. |
| `GET /admin/purchases/suppliers/:id/contact` | Gerente ou admin | Contato do fornecedor, com auditoria. |
| `POST /admin/purchases` | Gerente ou admin | `{supplierId,expectedAt?,notes?,items}` com `{variantId,quantity,unitCostCents}` por item. |
| `POST /admin/purchases/:id/receive` | Gerente ou admin | `{items:[{variantId,quantity,identifiers?}]}`. Use `Idempotency-Key` por lote. |
| `POST /admin/purchases/:id/returns` | Gerente ou admin | `{reason,items:[{variantId,quantity,unitIds?}]}`, com `Idempotency-Key`. |
| `GET /admin/integration-jobs` | Gerente ou admin | Fila de integrações, com filtros `kind` e `status`. |
| `GET /admin/webhooks` | Gerente ou admin | Eventos recebidos, filtros `channel`, `status` e `limit`. |
| `GET /admin/webhooks/:id` | Gerente ou admin | Evento e histórico de tentativas. |
| `POST /admin/webhooks/:id/retry` | Admin | Reprocessa um evento elegível, com retorno `202`. |
| `GET /admin/privacy/erasure-requests` | Admin | Protocolos com filtro `status` e cursor `after`. |
| `POST /admin/privacy/erasure-requests/:id/decision` | Admin | `{decision:"HOLD"}` ou `{decision:"COMPLETE",releaseLegalHold?}`. |
| `POST /admin/development-mailbox/:id/read` | Admin local | Disponível com a caixa local habilitada. Lê uma única vez o código de teste. |

Em itens com rastreio `SERIALIZED`, envie um identificador por unidade em entradas e recebimentos. IMEIs têm 15 dígitos e dígito verificador válido. No ajuste de estoque, quantidades negativas representam saída. Perda ou avaria não retira unidades reservadas. No recebimento de compras, o formato anterior com `serializedItems` ainda funciona para receber todo o saldo. Na devolução serializada, a unidade precisa ter saído da compra indicada. Uma unidade em quarentena não diminui novamente o saldo disponível.

## Homologação

Configure o endereço do frontend de homologação no `FRONTEND_URLS` do ambiente `staging` e use a URL HTTPS da API correspondente. Use banco, Redis, chaves e contas fictícias exclusivos desse ambiente. Pagamento, entrega e e-mail usam mocks. As rotas `/health/live` e `/health/ready` ficam fora do prefixo da API. Os webhooks de provedores e a porta interna de métricas são integrações de servidor. [Guia da infraestrutura](INFRAESTRUTURA.md), [controles de privacidade](PRIVACIDADE.md)
