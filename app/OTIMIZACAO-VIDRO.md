# Otimização do vidro

Objetivo: o mesmo desenho, com menos trabalho por quadro. Nenhuma duração, mola, cor ou resposta ao toque mudou.
Cada mudança está marcada no código com `Ajuste da loja, OTIMIZACAO-VIDRO.md N`. Quem atualizar a biblioteca precisa reaplicá-las.

| N | Onde | O que mudou | Como desfazer |
|---|---|---|---|
| 1 | `liquid-glass/engine.ts` (`unmoved`, `rest`, `last`) e `glass-layer.tsx` (`rest`) | Quando só o cursor andou, o botão longe dele, parado e sem toque não refaz a conta da lente: se a luz da borda é a mesma, nem é redesenhado; se mudou, usa a lente que já tinha | Apagar `unmoved`, a linha que o chama no laço `frame()` e o `rest` do `glass-layer.tsx` |
| 2 | `engine.ts` (`stepFlash`) | O brilho do toque, apagado e parado, não é recalculado | Apagar a saída antecipada no começo da função |
| 3 | `glass-lens.tsx` (`settled`, `unchanged`) | Os rótulos das abas são redesenhados para a lente só quando algo neles muda, e não a cada quadro da viagem | Trocar `unchanged: () => settled(padTop)` por `unchanged: () => false` |
| 4 | `ui/ViewTabs.tsx` | A medição da faixa de abas espera o próximo quadro: antes, montava a página duas vezes ao trocar de tela | Tirar o `requestAnimationFrame` do efeito |
| 5 | `art/Orbitas.tsx` e `styles/arte.css` (`data-fora`) | As luzes das órbitas param quando o topo sai da tela e seguem de onde estavam | Apagar o efeito e a regra `.orbitas[data-fora]` |

## Conferência (30/12/2026)

Chromium, 1280 × 800, relógio parado, quadro a quadro, antes contra depois:

- 195 quadros comparados: abertura, mouse passeando, abas indo e voltando, botão sob o mouse, apertado, puxado e solto, menu da conta abrindo e fechando, troca de tela. Maior diferença: 2 de 255 em um canal de cor, igual à de duas gravações da mesma versão.
- Trabalho em uma troca de aba (60 quadros): textos desenhados de 1.218 para 318; estilos lidos de 1.580 para 635; medições de 1.666 para 678; envios de imagem à placa de vídeo de 124 para 34. Quadros desenhados: 67 nas duas.
- Página parada e rolada, em 2 s: 202 atualizações de estilo antes do ajuste 5, 67 depois.

Tempo de quadro medido no relógio variou mais entre repetições do que entre versões; por isso a tabela conta trabalho, e não milissegundos.
Nada disto foi medido em celular físico.
