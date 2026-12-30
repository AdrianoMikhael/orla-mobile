# Validação final da Planeta Imports

## Ambiente

Os ensaios foram executados localmente com Node.js e instâncias descartáveis do PostgreSQL 18. A carga passou pela API Express e pelo Prisma com sessões fictícias, em uma única instância da API. O banco local `orla` ficou fora desses ensaios. Pagamento, e-mail e entrega usaram mocks. O checkout, a entrega real e o envio de e-mail serão validados com as contas dos provedores na etapa final.

## Como repetir

```powershell
npm run build
npm test
npm run test:integration
npm run test:restore
npm run test:load
npm audit
npm audit --omit=dev
```

O teste de carga sempre cria uma instância descartável em loopback, com sessões e endereços fictícios. Ele inicia 60 sessões simultâneas com navegação no catálogo, consulta de perfil e de pedidos, criação e cancelamento. Usa o limite normal de requisições com endereços de clientes simulados pelo proxy confiável do ensaio. O critério local é zero falhas inesperadas e p95 de até 1.000 ms por cenário medido. O aquecimento é registrado separadamente. Meça a capacidade com tráfego prolongado e a infraestrutura de destino antes de fixar metas de produção. [Critérios para testes de carga](https://grafana.com/docs/k6/latest/using-k6/thresholds/)

O ensaio de monitoramento usa `npm run test:monitoring -- --mock-alert-source` neste Windows. O `promtool` valida as regras, o Alertmanager entrega um alerta fictício ao receptor e Alloy/Loki confirmam a coleta de um log JSON. O servidor Prometheus permanece bloqueado pelo Controle de Aplicativos do Windows. [Guia de monitoramento](MONITORAMENTO.md)

## Resultados

O build, os **67 testes unitários** e os **71 testes de integração** passaram. O ensaio final de carga somou 537 requisições, incluindo aquecimento, preparação e confirmação das liberações, com zero respostas inesperadas.

| Cenário | Clientes simultâneos | Requisições | P50 | P95 | P99 | Resultado |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Aquecimento | 60 | 120 | 506 ms | 840 ms | 926 ms | 120 respostas 200 |
| Carga mista após aquecimento | 60 | 350 | 352 ms | 511 ms | 744 ms | 330 respostas 200 e 20 respostas 201 |
| Disputa da última unidade por quantidade | 32 | 32 | 322 ms | 393 ms | 402 ms | 1 reserva e 31 conflitos esperados |
| Disputa do último IMEI | 32 | 32 | 368 ms | 427 ms | 448 ms | 1 reserva e 31 conflitos esperados |

Uma rodada anterior sem aquecimento teve p95 de 1.174 ms e excedeu a referência local de 1.000 ms, com zero respostas inesperadas. Na rodada final, a carga mista levou aproximadamente três segundos. A criação de pedidos foi a operação com maior p95, de 901 ms. Os números representam ensaios locais de curta duração.

## Cobertura e revisão de segurança

- **Permissões.** A matriz cobre 32 rotas administrativas, de estoque, atendimento e privacidade para os quatro papéis e sem sessão. Também foram exercitados o acesso de um cliente aos pedidos de outro, o acesso restrito ao chat, a rotação e revogação de sessões e o MFA administrativo. [Controle de acesso em APIs REST](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- **Estoque.** A última unidade por quantidade e por IMEI foi disputada por 32 clientes em cada cenário. O cenário exige uma reserva vencedora, 31 respostas de conflito, um único registro de liberação e a unidade novamente disponível após o cancelamento.
- **Integrações.** O checkout simulado indisponível libera a reserva. O worker repete falhas transitórias de e-mail e entrega. Nas falhas definitivas, registra o estado final e mantém o pedido pago com a reserva para tratamento. Webhooks são testados com assinatura inválida, duplicidade, conflito, fora de ordem e reprocessamento. O pagamento e a entrega são simulados.
- **Backup.** O ensaio gera um dump criptografado via PostgreSQL com TLS, testa os privilégios dos papéis, restaura em um banco vazio e confere usuário, pedido, pagamento, auditoria e migrações. Também verifica a rejeição de arquivo corrompido e de destino não vazio.
- **Dependências.** A auditoria inicial reportou quatro entradas ligadas a dois avisos transitivos da configuração do Prisma. Foram atualizados `deepmerge-ts` para 8.0.0 e `effect` para 3.22.1, com substituições restritas a `@prisma/config`. O Prisma permaneceu em 6.19.3. As novas auditorias do conjunto completo e do recorte de produção retornaram zero vulnerabilidades conhecidas no registro. [Aviso de deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx), [aviso de Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw), [npm audit](https://docs.npmjs.com/cli/commands/npm-audit/)
- **Ajustes após revisão.** O catálogo público omite custo, versão e mínimo de estoque das variantes. A prontidão compartilha a sondagem de PostgreSQL e Redis em uma janela de dois segundos. O seed foi restrito aos bancos locais de desenvolvimento e teste e preserva o papel e o estado de contas existentes.
- **Configuração e segredos.** Foram conferidos os manifestos Docker Compose para homologação e produção, a configuração do Caddy, o bloqueio dos mocks em produção e os limites de exposição do backend. A busca por padrões conhecidos de chaves e tokens nos arquivos do projeto, excluindo o `.env` local e arquivos gerados, não retornou correspondências. Os tokens reais ficam reservados para a etapa final.

## Validações no servidor de destino

Na homologação, execute a medição com Docker, Caddy e Redis ativos. Verifique DNS, certificados, conectividade dos serviços, entrega de alertas ao canal autorizado e cópia externa dos backups. Use as credenciais dos provedores somente na etapa 13. A ativação da Gâmi também depende do contrato técnico do parceiro. [Infraestrutura](INFRAESTRUTURA.md)
