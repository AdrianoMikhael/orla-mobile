# Monitoramento da Planeta Imports

`compose.monitoring.yml` complementa a infraestrutura da etapa 9. Ele mantém a observabilidade em rede interna, sem rotas públicas pelo Caddy. Em cada ambiente, Grafana, Prometheus e Alertmanager são acessíveis em loopback no host. Para acesso remoto, use um túnel SSH. O Loki e o receptor simulado ficam na rede interna.

## Ativação

No servidor de destino, use o mesmo arquivo privado de parâmetros da infraestrutura. Guarde os dois arquivos adicionais em `ORLA_SECRET_DIR`, com permissões que permitam leitura pelo proprietário UID 1000 e pelo grupo suplementar 1000 dos coletores.

| Arquivo | Uso |
| --- | --- |
| `metrics-token` | Segredo interno de 32 bytes em hexadecimal, montado na API e no Prometheus. Gere separadamente por ambiente. |
| `grafana-admin` | Senha forte e exclusiva do administrador inicial do Grafana. |

```sh
docker compose --env-file "$ORLA_COMPOSE_ENV" \
  -f compose.deploy.yml -f compose.monitoring.yml config --quiet

docker compose --env-file "$ORLA_COMPOSE_ENV" \
  -f compose.deploy.yml -f compose.monitoring.yml up -d --build
```

- Grafana em `127.0.0.1:3001`, com o painel **Orla — Operação** e fontes já provisionadas.
- Prometheus em `127.0.0.1:9090`, com métricas, alvos de coleta e regras.
- Alertmanager em `127.0.0.1:9093`, com alertas pendentes, ativos ou silenciados.
- A coleta de logs usa a porta UDP `1514` em loopback. O Docker encaminha o JSON da API para o Alloy, que entrega ao Loki. O driver fica em modo não bloqueante e pode descartar logs quando seu buffer enche. O coletor usa um buffer de trabalho próprio e não precisa do socket do Docker. [Driver syslog do Docker](https://docs.docker.com/engine/logging/drivers/syslog/), [entrada syslog do Alloy](https://grafana.com/docs/alloy/latest/reference/components/loki/loki.source.syslog/)

O receptor de alertas atual registra disparos e resoluções no contêiner `alert-sink`. Veja esses registros com `docker compose ... logs alert-sink`, usando os mesmos arquivos do Compose. Para notificações a uma equipe, configure o destino autorizado no Alertmanager na etapa final. Os tokens dos provedores de pagamento, entrega e e-mail ficam para essa etapa. [Receptores do Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/#receiver)

## Sinais e alertas

| Área | Sinais disponíveis | Alertas iniciais |
| --- | --- | --- |
| API | Volume por grupo de rota, famílias de status, histograma de latência e recursos do processo Node.js | Coleta indisponível, taxa de erros 5xx, p95 acima de um segundo e memória elevada |
| Banco e Redis | Sucesso e duração da coleta PostgreSQL, conexões, limite, tamanho do banco e resposta do Redis | Coleta PostgreSQL indisponível, conexões acima de 80% do limite e Redis indisponível |
| Pedidos, pagamento e estoque | Pedidos em andamento, checkout e cotação, recusas, pagamentos tardios, variantes abaixo do limite e reservas expiradas | Falhas repetidas na criação do checkout ou cotação, pagamentos que exigem revisão, estoque baixo e reservas vencidas |
| Filas e entrega | Quantidade por estado, atraso da tarefa elegível, ciclos e resultados dos workers e falhas de entrega confirmadas | Atraso, falhas definitivas em sequência e entrega que falhou |
| Webhooks | Eventos aceitos, duplicados, conflitantes, inválidos e resultados de processamento | Conflito de conteúdo e assinaturas inválidas repetidas |

As regras incluem janelas de persistência e volume mínimo nos alertas de erro e latência da API. Ajuste os limiares após observar o ambiente de homologação. A coleta de estoque conta variantes cujo saldo disponível está no mínimo configurado ou abaixo. Os nomes de produtos permanecem no painel de estoque da API.

### Privacidade da telemetria

- `/health/live` e `/health/ready` devolvem uma indicação mínima de disponibilidade. Em falha, `/health/ready` responde `503 SERVICE_UNAVAILABLE` com o identificador da requisição. A porta de métricas é separada da API pública e exige o segredo montado para coleta.
- As métricas não recebem IP, e-mail, endereço, conteúdo de pedidos, rota dinâmica, identificadores de titulares ou segredos. As consultas de monitoramento retornam somente agregados e estatísticas do banco atual.
- Os logs HTTP usam um identificador gerado pelo servidor. Os logs de pagamentos, entregas e webhooks acrescentam IDs internos úteis à investigação. A trilha de auditoria e o histórico de pedidos permanecem no PostgreSQL. Restrinja o acesso ao Grafana e aos volumes de telemetria.
- Loki tem retenção inicial de sete dias e Prometheus tem retenção de até 15 dias, limitada também por tamanho. Confirme a retenção com o controlador, junto com o descarte de backups e logs do host. [Retenção do Loki](https://grafana.com/docs/loki/latest/operations/storage/retention/), [privacidade na Orla](PRIVACIDADE.md)

## Testar sem tokens externos

- `npm run test:integration` usa PostgreSQL isolado, checkout e entrega simulados e webhooks assinados com segredos fictícios. O teste confirma métricas autenticadas, falhas, estoques, filas e rejeição de segredos na exposição da telemetria.
- `npm run test:monitoring` executa Prometheus, `promtool`, Alertmanager, Alloy e Loki localmente. Tenha os binários no `PATH` ou aponte `ORLA_MONITORING_BIN_DIR` para a pasta que os reúne. Usa portas temporárias, um exportador fictício e o receptor simulado. O ensaio testa as regras de produção, a entrega do alerta internamente e a consulta do log centralizado. [Testes de regras com promtool](https://prometheus.io/docs/prometheus/latest/configuration/unit_testing_rules/)
- Se o Prometheus servidor estiver indisponível na máquina de teste, `npm run test:monitoring -- --mock-alert-source` testa as regras no `promtool` e injeta um alerta fictício no Alertmanager para validar a entrega. A coleta de logs continua no Alloy e Loki reais.
