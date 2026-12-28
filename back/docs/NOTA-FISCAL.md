# Nota da venda e nota fiscal

## O que funciona hoje

O Orla emite uma **nota própria**: número em sequência, dados da loja, itens, desconto, total, forma de pagamento e o CPF do cadastro de quem comprou, ou o CNPJ, se a pessoa pedir. Ela imprime pela tela.

**Essa nota não tem valor fiscal.** Não substitui a NFC-e nem a NF-e, e o papel diz isso. Enquanto o serviço do governo não for ligado, a loja continua emitindo a nota fiscal como faz hoje.

| Rota | Quem | Uso |
| --- | --- | --- |
| `GET /store/profile` | Equipe | Dados da loja. `null` se ainda não foram preenchidos |
| `PUT /store/profile` | Proprietário | Grava os dados. Valem para as próximas notas |
| `POST /store/sales/:id/invoice` | Equipe | Emite. Corpo `{}` ou `{taxId}`. Repetir devolve a mesma nota, com `200` |
| `GET /store/invoices` | Equipe | Lista por `from` e `to`, `status`, `number` e `after` |
| `GET /store/invoices/:id` | Equipe | Uma nota |
| `POST /store/invoices/:id/cancel` | Proprietário | Cancela, com `{reason}` de 15 a 255 letras |

- O vendedor só alcança as notas das próprias vendas de balcão.
- Só venda concluída e não devolvida recebe nota. Uma devolução posterior aparece na nota, mas não a cancela.
- A nota guarda os dados da loja do dia da emissão. Cancelar não apaga: a venda pode receber outra, com outro número.

## Rotas prontas para o governo

| Rota | Quem | Uso |
| --- | --- | --- |
| `GET /store/fiscal` | Equipe | Diz se há um serviço ligado |
| `POST /store/invoices/:id/fiscal/authorize` | Gerente e proprietário | Envia a nota |

Sem serviço, o envio responde `409 FISCAL_NOT_CONFIGURED`. Com serviço, a nota passa por `PENDING` e termina em `AUTHORIZED` ou `REJECTED`. O banco recusa `AUTHORIZED` sem chave de acesso e protocolo.

- Sem resposta, a nota fica `PENDING`. Depois de um minuto, o mesmo envio pode ser repetido com o mesmo `id`, e o serviço precisa tratar esse `id` como chave para não autorizar duas vezes.
- Cancelar uma nota autorizada cancela primeiro no governo. Se ele não aceitar, nada muda aqui.

## Para ligar um serviço

1. Escolha um intermediário de NFC-e e NF-e, ou a SEFAZ direto. O intermediário assina o XML e trata contingência, o que reduz muito o trabalho.
2. Em `src/integrations/fiscal.ts`, crie um objeto que siga `FiscalGateway` (`authorize` e `cancel`) e escolha-o por `env.FISCAL_PROVIDER`.
3. Em `src/config/settings.ts`, inclua o nome em `FISCAL_PROVIDER` e as credenciais. Em `production.ts`, exija-as.
4. Teste no ambiente de homologação da SEFAZ antes de produção.

Nenhuma tela muda: o botão de envio aparece quando o serviço está ligado.

## O que ainda falta para a nota fiscal

Isto depende da loja e do contador, e o sistema ainda não guarda:

- por produto: NCM, CFOP, CEST quando houver, origem e a tributação (CST ou CSOSN, e os campos de IBS e CBS);
- da loja: regime tributário, código do município e inscrição estadual ativa;
- credenciamento na SEFAZ do estado, certificado digital A1 e, na NFC-e, o CSC quando o estado exigir;
- endereço do comprador para NF-e;
- numeração e série fiscais: confirme se a sequência daqui pode ser usada;
- nota de devolução, inutilização de número e contingência;
- guarda do XML autorizado pelo prazo legal.
