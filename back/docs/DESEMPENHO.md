# Desempenho da API da Planeta Imports

A listagem interna `GET /api/v1/catalog/products` compartilha consultas idênticas por até dois segundos por instância da API, depois de validar a sessão. Busca, categoria, página e limite formam a chave do cache. Cada instância guarda até 64 respostas de até 128 KiB e descarta falhas. A configuração `CATALOG_CACHE_TTL_SECONDS` aceita valores de 0 a 10. O valor 0 desativa o cache.

Os preços e a disponibilidade exibidos na lista podem levar até dois segundos para refletir uma alteração na configuração padrão. O checkout calcula o preço e confirma a disponibilidade no PostgreSQL durante a reserva. As sessões são validadas no PostgreSQL a cada acesso autenticado. A rota de perfil reaproveita os dados carregados junto com a sessão. O checkout consulta as versões da chave de idempotência juntas e lê os dados adicionais de cancelamento quando a cobrança expira durante a criação.

## Reproduzir a carga

Execute os comandos em PowerShell na pasta do backend, com os binários do PostgreSQL disponíveis.

```powershell
$env:ORLA_LOAD_CLIENTS = '90'
npm.cmd run test:load
Remove-Item Env:ORLA_LOAD_CLIENTS
```

O teste aceita de 1 a 240 clientes e usa 60 por padrão. Ele cria um PostgreSQL descartável e usa dados fictícios, IPs simulados distintos e provedores simulados. O cenário misto percorre catálogo, perfil, histórico, checkout e cancelamento. A meta local é que 95% das requisições respondam em até 1 segundo. O teste também confere a reserva e liberação do estoque e as disputas pela última unidade com e sem IMEI.

Para medir o catálogo com sessões de funcionários, use `ORLA_LOAD_SCENARIO=catalogo`. O teste estabelece as conexões TCP em grupos e então inicia a navegação simultânea. Cada sessão faz três consultas com filtros diferentes. Para medir o efeito do cache, compare a mesma execução com `CATALOG_CACHE_TTL_SECONDS=0` e `CATALOG_CACHE_TTL_SECONDS=2`.

Use `ORLA_LOAD_SCENARIO=balcao` para medir busca por SKU e por nome, histórico e registro de vendas internas. O teste confirma o saldo baixado e a quantidade de pagamentos registrados.

## Ensaio da operação interna

Com 30 funcionários simulados, o balcão respondeu a 110 requisições como esperado, incluindo 10 vendas. O P95 global foi de 285 ms. A busca por SKU ficou em 209 ms, a busca por nome em 198 ms e o registro da venda em 427 ms. A rodada usou PostgreSQL descartável, catálogo e vendas fictícias.

## Resultados locais anteriores à operação interna

Os números abaixo registram as rodadas da configuração anterior, com catálogo público e checkout online.

| Cenário | Clientes | Requisições | P95 | Respostas inesperadas |
| --- | ---: | ---: | ---: | ---: |
| Catálogo com cache | 120 | 360 | 556 ms | 0 |
| Catálogo com cache | 180 | 540 | 1.063 ms | 0 |
| Catálogo com cache | 240 | 720 | 1.194 ms | 0 |
| Catálogo com cache desativado | 240 | 720 | 2.031 ms | 0 |
| Carga mista | 90 | 525 | 886 ms | 0 |
| Carga mista | 120 | 700 | 1.332 ms | 0 |

Com 240 visitantes e as mesmas três consultas de catálogo, o cache reduziu o P95 em 41%. O cenário público ficou abaixo da meta de 1 segundo com 120 visitantes. A primeira tentativa de abrir 240 conexões de uma vez teve oito recusas de conexão no Windows. Na tabela, as medições públicas usam conexões já estabelecidas.

As disputas por estoque mantiveram uma única reserva por última unidade, com liberação após o cancelamento. A carga mista ficou abaixo da meta geral de latência com 90 clientes. O checkout foi a rota mais lenta e marcou 1.877 ms de P95 nessa rodada. Com 120 clientes na carga mista, todas as requisições receberam as respostas esperadas e o P95 geral passou de 1 segundo.

## Capacidade no ambiente de implantação

A capacidade depende do servidor e do volume de consultas, compras e mensagens que ocorrem juntos. Em homologação, repita o teste pelo proxy HTTPS com Redis, PostgreSQL e as integrações simuladas. Meça a latência por rota, a taxa de erros, os recursos da API e as conexões do banco com o [monitoramento](MONITORAMENTO.md).

Se a API ficar saturada antes do banco, avalie distribuir as conexões HTTP entre instâncias. Nesse cenário, coordene o chat entre as instâncias e dimensione o pool do Prisma de acordo com a soma das conexões de todas as réplicas e serviços. [Pool de conexões do Prisma](https://www.prisma.io/docs/orm/v6/prisma-client/setup-and-configuration/databases-connections/connection-pool)
