# Planeta Imports

Operação de uma loja de celulares, relógios, perfumes e acessórios. O front segue o layout do Bancada Certa; os dados vêm do backend em `../back`.

## Quem usa

| Papel | O que faz |
| --- | --- |
| Vendedor | Vende no balcão, abre e fecha o próprio caixa, vê estoque, abre garantia das próprias vendas, cadastra clientes |
| Gerente | Tudo do vendedor, mais compras, estoque, catálogo, garantias, entradas e saídas e notas |
| Proprietário | Tudo, mais devolução, financeiro, equipe, auditoria e revisão de caixa. Entra com e-mail e senha. O código por e-mail só aparece ao criar a conta e ao recuperar a senha. São no máximo duas contas |

Só o proprietário entra. Vendedor e gerente ficam no sistema para o histórico e voltam se `STAFF_ACCESS_ENABLED` for ligada no servidor, mas o convite saiu das telas.

O servidor confere o papel em toda chamada. A tela só esconde o que ele recusaria.

## Telas

| Aba | Pergunta que responde |
| --- | --- |
| Loja | O que pede ação agora? |
| Estoque | O que tem, o que falta? Compras abrem daqui |
| Vendas | Vender, conferir, devolver, comprovante e nota. Clientes e calendário abrem daqui |
| Pós-venda | Em que etapa está cada garantia? |
| Caixa | Quanto deveria ter na gaveta? |

Gestão, Trocar senha e Sair ficam no nome da pessoa.

## Regras que a tela respeita

- Dinheiro em centavos inteiros.
- Vender e devolver exigem o próprio caixa aberto.
- Venda, compra, recebimento e devolução levam uma chave: repetir após uma falha não grava duas vezes.
- Se o preço mudou, a venda para e mostra o total novo.
- Produto com IMEI ou número de série sai unidade por unidade.
- Contagem parte do saldo visto ao abrir. Se ele mudou, o servidor recusa e a tela avisa.
- Garantia: Solicitada, Aguardando produto, Em análise, Concluída. Encerrar pede um texto.
- Compra: Pedida, Recebida em parte, Recebida. Cancelar só antes do primeiro recebimento.

## Clientes, pontos e desconto

- Toda venda tem cliente, com nome, telefone, e-mail e CPF. Telefone e CPF não se repetem: a tela diz de quem é e oferece aquele cadastro. Cliente não tem acesso ao sistema.
- Cadastro antigo incompleto continua valendo, e a venda pede o que falta. Vendas antigas sem cliente ficam como estão.
- A nota usa o CPF do cadastro. CNPJ é informado na hora.
- Contato completo só aparece a pedido, e a consulta fica na auditoria.
- Remover apaga os dados pessoais. Vendas e pontos ficam.
- Um ponto a cada R$ 10,00 pagos, sem fração. Devolver estorna os pontos. Não há resgate.
- Desconto em % ou em reais, sempre menor que a venda. Não há limite por cargo: fica na auditoria.
- Devolução em venda com desconto volta só o que foi pago.

## Calendário

- Um mês por vez. Cada dia mostra o valor vendido e o número de vendas; a cor fica mais forte perto do melhor dia do mês.
- Tocar no dia abre a lista dele. Entradas e saídas ficam em outra aba, para gerente e proprietário.
- Vale o fuso da loja: a venda das 23h fica no dia dela.
- Venda devolvida continua contada no dia em que foi feita. A devolução aparece no dia em que saiu o dinheiro, só para o proprietário.
- Venda cancelada ou não paga aparece na lista, sem somar.

## O que o backend não tem

Histórico de movimentos de estoque, busca por parte do número da venda e resgate de pontos. Nada disso é simulado na tela.
