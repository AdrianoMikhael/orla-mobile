# Privacidade e retenção da Planeta Imports

## Inventário e acesso

| Dados | Finalidade | Proteção e acesso pela API |
| --- | --- | --- |
| Nome, e-mail, telefone, credenciais e sessões | Cadastro, autenticação, comunicação transacional e segurança | Nome e e-mail ficam no PostgreSQL. O e-mail é usado para login e recuperação. Telefone criptografado, senha com Argon2id, tokens opacos em hash, segredo TOTP criptografado. Dados da própria conta por sessão autenticada. |
| Clientes da loja: nome, telefone, e-mail, CPF, compras e pontos | Identificar quem compra em toda venda, nota e programa de pontos | Contato e CPF criptografados, com índices do telefone e do CPF em hash. A lista mostra o nome e os quatro últimos números do telefone. O CPF inteiro só sai na leitura do contato. A leitura do contato completo é auditada. Gerente ou administrador remove os dados pessoais, e vendas e pontos permanecem sem identificação. |
| Endereços, destinatário, pedidos e devoluções | Expedição, atendimento e execução da compra | Endereços e motivo de devolução criptografados. Titular recebe seu endereço no detalhe. Gerente e administrador usam a rota auditada de expedição durante o atendimento do pedido. A entrega terceirizada recebe o necessário para despacho. |
| Pagamentos, valores, referências e histórico | Cobrança, estorno e conciliação | Checkout hospedado. A Orla guarda valores, status e referências do provedor. As respostas operacionais omitem URLs privadas e metadados arbitrários. |
| Chat | Atendimento e registro de comunicações | Títulos e mensagens criptografados. Leitura e envio exigem que a conta participe da conversa. Gerente e administrador acessam a fila de metadados e atribuem colaboradores. |
| CPF ou CNPJ na nota da venda | Identificar quem comprou | O CPF vem do cadastro do cliente; o CNPJ, só quando a pessoa pede. Criptografado e sempre mascarado nas respostas. É apagado com os dados do cliente, exceto quando a nota já foi enviada ao governo. |
| Fornecedores, compras, estoques e unidades | Suprimentos e operação da empresa | Contatos legados de fornecedores e notas de compra ficam criptografados. Gerente e administrador consultam compras e custos. O contato do fornecedor exige rota auditada. Identificadores de unidades ficam criptografados e são mascarados na API de estoque. |
| IP, sessão, eventos técnicos e trilhas de auditoria | Prevenção de fraude, rastreabilidade e investigação | A auditoria pode guardar IP e metadados controlados no banco. Só administrador consulta a trilha pela API, com campos mínimos. Logs HTTP registram ID de requisição aleatório, método, status e duração. |
| Consentimentos e pedidos de exclusão | Registrar escolha e atender direitos | Histórico de escolha de marketing e registro de tramitação. Titular vê seus registros, administrador decide sobre exclusão com a própria sessão. |

O cadastro de clientes solicita CPF, obrigatório para vender desde 28/12/2026. Informe isso a quem compra e defina com o responsável legal a base e o prazo de guarda. O cadastro não solicita RG, documento digitalizado ou cartão. O modelo de fornecedor admite um hash fiscal legado, fora dos retornos da API. Cadastros de garantia podem conter texto legado em campos restritos. Mantenha documentos, dados sensíveis, IMEI completo e credenciais fora de mensagens, observações e motivos de estoque/compra. Use campos estruturados de identificação quando já existirem.

## Criptografia de campos

- Os novos campos usam AES-256-GCM com IV aleatório, autenticação e vínculo ao tipo de dado e ao ID do registro. Copiar o conteúdo criptografado para outra linha não permite sua leitura.
- `PRIVACY_ENCRYPTION_KEY_ID` identifica a chave ativa. Produção exige uma `PRIVACY_ENCRYPTION_KEY` própria de 32 bytes em base64. Em desenvolvimento e teste, um campo vazio faz o backend derivar a chave de `FIELD_ENCRYPTION_KEY`. A chave do identificador de idempotência também é derivada para uso separado.
- Para girar a chave desses campos, use um novo ID e mantenha a chave anterior disponível em `PRIVACY_ENCRYPTION_PREVIOUS_KEYS` (objeto JSON mapeando ID para chave em base64). Se o ID antigo usava a derivação padrão, seu valor anterior é a `FIELD_ENCRYPTION_KEY` daquela implantação. Os registros antigos continuam com a chave com que foram gravados. Antes de desativá-la, migre os registros e considere os backups que ainda dependem dela. A troca da chave de campos antiga requer planejamento separado para MFA, outbox, seriais e índices HMAC.
- Separe chaves dos dumps. Controle o acesso ao banco, aos logs e às chaves. Use TLS e criptografia de volume e backups em produção. A remoção de valores de colunas ativas não elimina cópias em WAL, réplicas, snapshots e backups anteriores.

### Atualização de um banco existente

Com a aplicação parada, aplique `npm run db:deploy` e execute `npm run privacy:backfill`. O comando move os valores legados e limpa a coluna antiga na mesma atualização de cada registro. Ele imprime só contagens e pode ser repetido. Execute uma segunda vez para verificar que as contagens ficaram em zero. Suba a versão nova em seguida. Os bancos e chaves de desenvolvimento e produção devem ser separados.

## Direitos do titular pela API

As rotas usam o prefixo `/api/v1`. As respostas autenticadas usam `Cache-Control: no-store`.

- `GET /privacy/consents` retorna a escolha e a versão vigente. Para permitir divulgação por e-mail, `PUT /privacy/consents/marketing-email` recebe `{ "granted": true, "noticeVersion": "orla-privacy-v1" }` com a versão retornada pelo GET. Para retirar o consentimento, use `{ "granted": false }`. Marketing começa desativado. Verificação de conta, recuperação e avisos transacionais são independentes dessa escolha.
- `POST /privacy/export` recebe `{ "password": "...", "section": "orders" }`. A resposta traz `meta.sections`, a seção atual e `meta.nextCursor`. Se houver cursor, solicite a mesma seção com `after` igual ao cursor. A seção padrão é `profile`. O fluxo fornece as seções do próprio cliente e separa os dados internos de autenticação.
- `POST /privacy/erasure-requests` recebe `{ "password": "..." }` e devolve o protocolo em `202`. `GET /privacy/erasure-requests` lista os protocolos antes do encerramento da conta. Oriente o cliente a guardar o protocolo para contato externo.
- `GET /admin/privacy/erasure-requests` lista protocolos por status. `POST /admin/privacy/erasure-requests/:id/decision` aceita `{ "decision": "HOLD" }` ou `{ "decision": "COMPLETE" }`. Um bloqueio de conservação precisa de liberação explícita com `"releaseLegalHold": true`. A justificativa e a evidência legal devem constar no procedimento interno com acesso restrito.
- A exclusão adia contas com operações pendentes, como pedido em andamento, entrega, devolução, garantia ou conciliação de reembolso. Ao concluir, remove contatos, endereços, sessões e conteúdo aplicável de chat, e desativa a conta. O histórico necessário de pedidos, pagamentos e estoque fica ligado a um identificador pseudonimizado e continua sujeito a controles. Para dados em provedores e backups, acione o procedimento do controlador.
- Mantenha um canal de privacidade para correção, oposição, informação sobre compartilhamento, revisão de casos e contas de colaboradores ou fornecedores. Solicitações de acesso completo podem exigir informações adicionais às seções da API, como origem, critérios e finalidade do tratamento.

## Retenção operacional

| Grupo | Regra preparada |
| --- | --- |
| Sessões revogadas ou expiradas, códigos expirados e limites de login vencidos | Remover após o prazo técnico aprovado. A validade de credenciais é aplicada desde a expiração. |
| IP na auditoria | Limpar o IP de registros antigos, preservando identificador, autoria e decisão. |
| E-mail transacional já finalizado | Limpar eventual conteúdo remanescente. O worker já remove a carga no processamento final. |
| Webhook processado ou ignorado | Limpar a carga auxiliar antiga, mantendo identidade, hash e trilha para deduplicação. Eventos abertos ou falhos elegíveis permanecem íntegros. |
| Pedidos, pagamentos, compras, estoque, garantias, chats e consentimentos | Aprovar prazos por finalidade e obrigação. A rotina periódica não apaga registros comerciais nem chats por idade. As decisões de exclusão e bloqueio são auditadas. |

`npm run privacy:retention` simula com janela técnica de 30 dias. Ajuste com `npm run privacy:retention -- --days=45`. Para uma política já aprovada, `npm run privacy:retention -- --days=45 --apply` executa a limpeza. Os números são exemplos técnicos. O comando não roda automaticamente. O bloqueio jurídico preserva dados diretamente vinculados à conta na rotina de retenção e suspende a limpeza das cargas antigas de webhooks e e-mail enquanto houver retenção legal ativa. Revise evidências ainda não vinculadas por conta antes de executar.

O controlador deve validar as bases legais, os prazos fiscais e contratuais, o aviso de privacidade, o canal de atendimento e os acordos com operadores. Também deve definir o prazo e o descarte dos logs da infraestrutura e dos backups. Após restaurar um backup, reaplique as exclusões e bloqueios antes de liberar acesso. Consulte a [LGPD, artigos 15, 16, 18, 19 e 46](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm) e os [direitos dos titulares na ANPD](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares).
