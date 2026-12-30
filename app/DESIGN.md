# Direção visual

Mesmo layout do Bancada Certa, a pedido do usuário. Mudam paleta, marca, desenhos e assunto.

## Estrutura

- **Navegação** em cápsulas de vidro sobre o palco: marca, cinco abas com lente, busca, Nova venda e conta. No celular, doca no rodapé.
- **Loja**: a pendência mais urgente no palco, com o produto em raio-X e uma ação. Abaixo, Agir agora em cartões grandes; Esperando e Andando em compactos.
- **Detalhe** em página própria: caminho do registro, próxima ação, ficha e painéis.
- **Calendário**: o mês à esquerda e a lista do dia à direita; no celular, a lista fica embaixo. O azul da casa cresce com o valor do dia, sempre com o número escrito.
- **Clientes**: lista e página no padrão do app, com o saldo de pontos no cartão de vidro. O Bancada Certa não tem essa tela.
- **Celular**: a ação principal fica presa ao rodapé.

## Desenho

Dez produtos em SVG próprio: celular, relógio, perfume, fone, carregador, cabo, capa, película, caixa de som e embalagem. O tipo sai da categoria e do nome (`domain/goods.ts`). Aberto, mostra as camadas.

| Estado | Como aparece |
| --- | --- |
| Em falta | Contorno tracejado, coral |
| Baixo | Âmbar |
| Em ordem | Verde |
| Assunto da tela | Azul aceso |

O fundo do palco são órbitas do planeta da marca, com pulsos de luz só na Loja. O planeta com anel aparece também nos produtos.

## Cores

| Nome | Valor | Uso |
| --- | --- | --- |
| Espaço | `#05070D` | Palco, com luz azul nos cantos |
| Tinta | `#0B1120` | Texto, ação principal |
| Tinta suave | `#525D70` | Texto de apoio |
| Fundo | `#F3F5F9` | Página |
| Superfície | `#FFFFFF` | Cartões e campos |
| Azul | `#0057F0` | Marca e controles |
| Azul de texto | `#004BD1` | Links |
| Azul-luz | `#6AAEFF` | Ação e sinais sobre o palco |
| Azul da marca | `#0099FF` | Só na logo e no "agora" da cronologia |
| Ok, atenção, perigo | `#26704F`, `#8A4B0C`, `#A3243B` | Estados, sempre com ícone e texto |

## Tipo, material e movimento

Gabarito nos títulos, Onest no texto, números tabulares. Vidro em controles e no cartão da próxima ação; ficha, lista e formulário em fundo opaco. O vidro mostra sucesso depois que o servidor confirma. Deslize para o que não pode acontecer sem querer. A onda só fecha um fluxo. Com movimento reduzido ou sem WebGL, tudo funciona com controles opacos.
