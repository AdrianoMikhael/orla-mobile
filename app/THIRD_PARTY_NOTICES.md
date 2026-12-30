# Código de terceiros

## Copiado para o projeto

**Liquid Glass**, em `src/components/liquid-glass`. MIT, © 2026 Bilal Abdullah Gürşen.
Origem: [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass), commit `eb79ea775ff7f099145a2731c4468dc756337fbf`. Os arquivos partem desse commit, com ajustes de desempenho no iPhone e de cor feitos no projeto Finanças do Jão e aqui. As mudanças de desempenho deste projeto estão em [OTIMIZACAO-VIDRO.md](OTIMIZACAO-VIDRO.md). Licença em `src/components/liquid-glass/LICENSE`. Na montagem, `vite-glass-shaders.ts` acrescenta uma exportação ao módulo gerado; o arquivo original não muda.

**Blur Reveal**, da [Spell UI](https://spell.sh/docs/blur-reveal), MIT. Adaptado para CSS em `src/components/ui/BlurText.tsx`.

## Dependências no produto

| Pacote | Versão | Licença | Uso |
| --- | --- | --- | --- |
| react, react-dom | 19.3.1 | MIT | Interface |
| react-router | 8.5.5 | MIT | Rotas |
| @tanstack/react-query | 5.108.10 | MIT | Leitura e cache da API |
| motion | 15.0.3 | MIT | Cartões da fila |
| @ui-sdk/core, @ui-sdk/react | 0.1.0-beta.13 | Apache-2.0 | Diálogos, avisos e base do Liquid Glass |
| lucide-react | 1.94.0 | ISC | Ícones |
| @fontsource-variable/gabarito | 5.3.1 | OFL-1.1 | Títulos |
| @fontsource-variable/onest | 5.3.2 | OFL-1.1 | Texto |

## Só no desenvolvimento

Vite, Tailwind CSS, Vitest, ESLint, typescript-eslint e globals (MIT); TypeScript, Playwright (Apache-2.0); axe-core (MPL-2.0). Versões exatas em `package-lock.json`.


## Originais

Marca, desenhos dos produtos, textos e dados de demonstração. Pessoas e vendas do ambiente local são fictícias.
