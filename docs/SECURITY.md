# Baseline de seguranca

Ja implementado: Argon2id, verificacao de e-mail, access token curto, refresh token rotativo em cookie HttpOnly, RBAC, CORS por allowlist, Helmet, rate limiting, validacao Zod, transacoes serializaveis no estoque, idempotencia de pedido/webhook, auditoria, IMEI com AES-256-GCM e hash de busca, mascaramento de identificadores e logs com redacao.

## Sessões e administradores

- A API exige conta interna no catálogo, chat, pedidos e rotas de operação. Contas antigas de clientes ficam impedidas de entrar ou renovar sessões. O proprietário cadastra a equipe por convite de uso único. As rotas financeiras internas, os estornos de balcão e a gestão da equipe exigem sessão `ADMIN` com MFA. [Guia de operação interna](OPERACAO-INTERNA.md)

- O PostgreSQL confirma a sessão e o papel atual antes de cada requisição autenticada. O chat verifica a sessão ao conectar e antes de aceitar ou entregar mensagens.
- A reutilização de um refresh token já rotacionado revoga a sessão daquele login. Logout encerra a sessão daquele login. Bloqueio, troca e recuperação de senha revogam todas as sessões da conta.
- O login permite cinco tentativas por conta em 15 minutos no PostgreSQL e 12 por IP em 15 minutos por processo. A recuperação tem limite por IP e intervalo mínimo de um minuto entre envios à mesma conta. O código de recuperação dura 20 minutos e funciona uma vez.
- Admins precisam de senha e um código TOTP de uso único por intervalo. O segredo fica criptografado no banco e o reset de senha preserva o autenticador.
- A auditoria guarda o tipo de evento e o contexto da sessão ou conta. Os códigos de autenticação ficam fora dos logs. O [modo de teste local de e-mail](INTEGRATIONS.md) usa uma caixa de desenvolvimento temporária e restrita.

Veja os [controles de dados e o processo de retenção](PRIVACIDADE.md), incluindo criptografia de campos, trilhas acessíveis apenas a administradores e procedimentos para o titular.

Com o banco migrado, um operador autorizado pode cadastrar o primeiro autenticador de cada conta `ADMIN` com `npm run auth:enroll-admin -- e-mail-do-administrador`. Execute em um terminal privado, adicione a chave ao autenticador e guarde o código de recuperação em separado. Se o aparelho for perdido, `auth:recover-admin` exige a senha e o código de recuperação de uso único. A troca invalida as sessões anteriores e gera um novo código. [MFA na OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html)

Novos IMEIs e seriais ficam criptografados, com um índice de unicidade calculado por HMAC e respostas mascaradas. Os relatórios de auditoria registram variações, quantidades e autores. Use o campo de identificadores para os seriais e mantenha IMEIs fora de razões e notas livres. A mesma chave de campos protege a leitura dos identificadores e deriva a chave do índice. A rotação exige uma migração coordenada do índice e dos dados criptografados.

## Validação da configuração de produção

Depois de `npm run build`, rode `npm run config:check` com as variáveis do ambiente de destino já fornecidas pelo ambiente ou pelo cofre. O comando ativa o perfil de produção, verifica os parâmetros e retorna código diferente de zero em caso de erro. A saída indica os campos a corrigir, sem imprimir os valores. A checagem é local. A conectividade, a validade das credenciais e as permissões nas contas são verificadas na homologação.

- `npm start` e a imagem Docker usam as mesmas regras antes de abrir a porta ou iniciar os workers. Para desenvolvimento e mocks, use `npm run dev`.
- Configure `API_BASE_URL` e `FRONTEND_URLS` com origens HTTPS em domínios públicos. As URLs de sucesso e cancelamento do checkout devem apontar para uma dessas origens de frontend. Desative `DEV_MAILBOX_ENABLED`. Use o perfil de cookies e as origens do [contrato do frontend](FRONTEND.md#origens-e-sessão).
- Configure `DATABASE_URL` com usuário, senha forte e banco. A validação de produção exige `sslmode=require&sslaccept=strict`. Durante a preparação da infraestrutura, instale a cadeia de confiança exigida pelo provedor e teste a conexão. [TLS no PostgreSQL com Prisma 6](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql#configuring-an-ssl-connection)
- Gere independentemente os segredos da aplicação. Os dois campos JWT precisam ter pelo menos 32 caracteres e valores distintos. `FIELD_ENCRYPTION_KEY` e `PRIVACY_ENCRYPTION_KEY` precisam conter 32 bytes aleatórios cada, em Base64. Preserve as chaves dos dados existentes ao preparar uma implantação ou rotação. [Procedimento de criptografia](PRIVACIDADE.md#criptografia-de-campos)
- Em produção, o pagamento exige Stripe com chave secreta `sk_live_` ou restrita `rk_live_`, segredo do endpoint e `PAYMENT_WEBHOOK_LIVE_MODE=true`. Use a origem oficial para a API do Stripe. [Chaves Stripe](https://docs.stripe.com/keys), [assinatura de webhooks](https://docs.stripe.com/events/manage-webhook-endpoints#signature-errors)
- A entrega usa 99Entrega com credenciais OAuth, endereço e telefone de coleta e segredo de webhook. Use a origem oficial da 99Entrega. A Gâmi fica disponível como ponto de extensão até homologar o adaptador. Como o domínio da 99Entrega é o mesmo nos dois ambientes, confirme com o parceiro que as credenciais pertencem ao ambiente ativo. [FAQ 99Entrega](https://entrega-api.99app.com/doc/faq.html)
- Use Gmail com remetente autorizado, client ID, client secret e refresh token OAuth. [Autorização no Gmail](https://developers.google.com/workspace/gmail/api/auth/web-server)

Antes de producao:

1. Use TLS no proxy, PostgreSQL privado com TLS, backups criptografados e restauracao testada.
2. Use um cofre de segredos e rotacione JWT, chave de campos, banco e APIs. Nao copie `.env` para imagens.
3. Defina um procedimento de recuperação do autenticador de administradores e o armazenamento compartilhado dos limites por IP, com o proxy confiável configurado.
4. Mova e-mail, expiracao de reservas e webhooks para uma fila com retentativa e dead-letter queue.
5. Adicione observabilidade, alertas, SAST/DAST, auditoria de dependencias e testes de autorizacao horizontal.
6. Defina retencao/exclusao, consentimento, resposta a incidentes e demais controles LGPD com assessoria juridica.
7. Nao armazene CVV ou dados completos de cartao. Delegue PCI ao checkout hospedado do PSP.

Seguranca e um processo: este projeto e uma base tecnica, nao uma certificacao nem substitui revisao profissional antes de receber dados reais.
