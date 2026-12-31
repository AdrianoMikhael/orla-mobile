# Baseline de seguranca

Ja implementado: Argon2id, verificacao de e-mail, access token curto, refresh token rotativo em cookie HttpOnly, RBAC, CORS por allowlist, Helmet, rate limiting, validacao Zod, transacoes serializaveis no estoque, idempotencia de pedido/webhook, auditoria, IMEI com AES-256-GCM e hash de busca, mascaramento de identificadores e logs com redacao.

## Sessões e administradores

- A API exige conta interna no catálogo, chat, pedidos e rotas de operação. Contas antigas de clientes ficam impedidas de entrar ou renovar sessões. Só contas `ADMIN` entram, renovam sessão e recuperam senha. `STAFF_ACCESS_ENABLED` nasce `false`; ligada, vendedor e gerente voltam a entrar e as rotas de convite passam a existir. As rotas financeiras internas, os estornos de balcão e a gestão da equipe exigem `ADMIN`. [Guia de operação interna](OPERACAO-INTERNA.md)

- O PostgreSQL confirma a sessão e o papel atual antes de cada requisição autenticada. O chat verifica a sessão ao conectar e antes de aceitar ou entregar mensagens.
- A reutilização de um refresh token já rotacionado revoga a sessão daquele login. Logout encerra a sessão daquele login. Bloqueio, troca e recuperação de senha revogam todas as sessões da conta.
- O login permite cinco tentativas por conta em 15 minutos no PostgreSQL e 12 por IP em 15 minutos por processo. Convites e senhas somam até 30 chamadas por IP no mesmo prazo. Renovar a sessão, ler o perfil e sair têm cota própria, de 600 por IP, para uma loja inteira na mesma rede. A recuperação tem limite por IP e intervalo mínimo de um minuto entre envios à mesma conta. O código de recuperação dura 10 minutos e funciona uma vez.
- O proprietário entra com e-mail e senha, sem segundo fator. Quem souber a senha acessa tudo, inclusive os CPFs. Para pedir também um código por e-mail a cada entrada, use `LOGIN_CODE_ENABLED=true`. O e-mail recupera a senha: quem entrar nele também acessa tudo.
- O cadastro e a recuperação da senha pedem um código de seis números enviado por e-mail. Ele dura 10 minutos, serve uma vez, aceita cinco tentativas e fica no banco só como hash. Ative a verificação em duas etapas na conta de e-mail.
- O cadastro aceita duas contas de proprietário. Ele exige só a confirmação do e-mail: enquanto houver vaga, qualquer pessoa com o endereço do site pode ocupá-la e ver todos os dados. Crie as duas contas logo após publicar. Uma trava no PostgreSQL mantém o limite com cadastros simultâneos. Conta bloqueada continua ocupando a vaga. As colunas do autenticador continuam no banco, sem uso.
- A recuperação vai só para o e-mail da própria conta, com no máximo cinco códigos por dia e um por minuto. Toda troca de senha gera um aviso para o mesmo e-mail.
- A auditoria guarda o tipo de evento e o contexto da sessão ou conta. Os códigos de autenticação ficam fora dos logs. O [modo de teste local de e-mail](INTEGRATIONS.md) usa uma caixa de desenvolvimento temporária e restrita.

Veja os [controles de dados e o processo de retenção](PRIVACIDADE.md), incluindo criptografia de campos, trilhas acessíveis apenas a administradores e procedimentos para o titular.

Conta nova de proprietário é criada no servidor com `npm run auth:create-owner`. [Procedimento](OPERACAO-INTERNA.md#acessos)

Novos IMEIs e seriais ficam criptografados, com um índice de unicidade calculado por HMAC e respostas mascaradas. Os relatórios de auditoria registram variações, quantidades e autores. Use o campo de identificadores para os seriais e mantenha IMEIs fora de razões e notas livres. A mesma chave de campos protege a leitura dos identificadores e deriva a chave do índice. A rotação exige uma migração coordenada do índice e dos dados criptografados.

## Validação da configuração de produção

Depois de `npm run build`, rode `npm run config:check` com as variáveis do ambiente de destino já fornecidas pelo ambiente ou pelo cofre. O comando ativa o perfil de produção, verifica os parâmetros e retorna código diferente de zero em caso de erro. A saída indica os campos a corrigir, sem imprimir os valores. A checagem é local. A conectividade, a validade das credenciais e as permissões nas contas são verificadas na homologação.

- `npm start` e a imagem Docker usam as mesmas regras antes de abrir a porta ou iniciar os workers. Para desenvolvimento e mocks, use `npm run dev`.
- Configure `API_BASE_URL` e `FRONTEND_URLS` com origens HTTPS em domínios públicos. Com a loja online ligada, as URLs de sucesso e cancelamento do checkout devem apontar para uma dessas origens de frontend. Desative `DEV_MAILBOX_ENABLED`. Use o perfil de cookies e as origens do [contrato do frontend](FRONTEND.md#origens-e-sessão).
- Configure `DATABASE_URL` com usuário, senha forte e banco. A validação de produção exige `sslmode=require&sslaccept=strict`. Durante a preparação da infraestrutura, instale a cadeia de confiança exigida pelo provedor e teste a conexão. [TLS no PostgreSQL com Prisma 6](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql#configuring-an-ssl-connection)
- Gere independentemente os segredos da aplicação. Os dois campos JWT precisam ter pelo menos 32 caracteres e valores distintos. `FIELD_ENCRYPTION_KEY` e `PRIVACY_ENCRYPTION_KEY` precisam conter 32 bytes aleatórios cada, em Base64. Preserve as chaves dos dados existentes ao preparar uma implantação ou rotação. [Procedimento de criptografia](PRIVACIDADE.md#criptografia-de-campos)
- `ONLINE_STORE_ENABLED` nasce `false`. Assim, pedidos online, chat e webhooks respondem 404, os processos deles não iniciam e nada de `PAYMENT_*` ou `DELIVERY_*` é exigido. Os dois itens seguintes só valem com a chave em `true`.
- Em produção, o pagamento online exige Stripe com chave secreta `sk_live_` ou restrita `rk_live_`, segredo do endpoint e `PAYMENT_WEBHOOK_LIVE_MODE=true`. Use a origem oficial para a API do Stripe. [Chaves Stripe](https://docs.stripe.com/keys), [assinatura de webhooks](https://docs.stripe.com/events/manage-webhook-endpoints#signature-errors)
- A entrega usa 99Entrega com credenciais OAuth, endereço e telefone de coleta e segredo de webhook. Use a origem oficial da 99Entrega. A Gâmi fica disponível como ponto de extensão até homologar o adaptador. Como o domínio da 99Entrega é o mesmo nos dois ambientes, confirme com o parceiro que as credenciais pertencem ao ambiente ativo. [FAQ 99Entrega](https://entrega-api.99app.com/doc/faq.html)
- A forma de pagamento do balcão é escolhida pela equipe e gravada na venda, no caixa e no painel. Nenhum serviço confirma o recebimento: a conferência é da loja, no fechamento do caixa.
- O CPF ou CNPJ informado na nota fica criptografado, sai mascarado em todas as respostas e é apagado com os dados do cliente. Se a nota já foi enviada ao governo, ele permanece pela obrigação fiscal. `orla_app` não pode apagar notas. [Nota fiscal](NOTA-FISCAL.md)
- Use Gmail com remetente autorizado, client ID, client secret e refresh token OAuth. [Autorização no Gmail](https://developers.google.com/workspace/gmail/api/auth/web-server)

Antes de producao:

1. Use TLS no proxy, PostgreSQL privado com TLS, backups criptografados e restauracao testada.
2. Use um cofre de segredos e rotacione JWT, chave de campos, banco e APIs. Nao copie `.env` para imagens.
3. Ative a verificação em duas etapas no e-mail do proprietário e defina o armazenamento compartilhado dos limites por IP, com o proxy confiável configurado.
4. Mova e-mail, expiracao de reservas e webhooks para uma fila com retentativa e dead-letter queue.
5. Adicione observabilidade, alertas, SAST/DAST, auditoria de dependencias e testes de autorizacao horizontal.
6. Defina retencao/exclusao, consentimento, resposta a incidentes e demais controles LGPD com assessoria juridica.
7. Nao armazene CVV ou dados completos de cartao. Delegue PCI ao checkout hospedado do PSP.

Seguranca e um processo: este projeto e uma base tecnica, nao uma certificacao nem substitui revisao profissional antes de receber dados reais.
