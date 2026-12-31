![Planeta Imports](app/public/planeta-imports.webp)

# Planeta Imports

Sistema de gestão da Planeta Imports, loja de celulares, relógios, perfumes e acessórios: estoque por IMEI, vendas de balcão, compras, garantias, clientes e caixa.

**Status:** em desenvolvimento. A versão atual está publicada em [planetaimports.vercel.app](https://planetaimports.vercel.app/entrar), com acesso restrito ao proprietário. Alguns ajustes ainda serão feitos.

![Tela Loja, com o que pede ação agora](docs/imagens/loja.jpg)

![Calendário de vendas do mês](docs/imagens/calendario.jpg)

| Estoque | Vendas |
| --- | --- |
| ![Tela de estoque](docs/imagens/estoque.jpg) | ![Tela de vendas](docs/imagens/vendas.jpg) |
| **Pós-venda** | **Caixa** |
| ![Tela de pós-venda](docs/imagens/pos-venda.jpg) | ![Tela de caixa](docs/imagens/caixa.jpg) |

As imagens usam dados fictícios.

## O que o sistema faz

- **Estoque:** produtos com IMEI saem unidade por unidade. O identificador é criptografado.
- **Vendas:** a venda e a baixa no estoque acontecem na mesma transação. Repetir o envio após uma falha não grava duas vezes.
- **Calendário:** mostra, dia por dia, o que a loja vendeu e o que entrou e saiu do estoque.
- **Compras:** acompanha pedidos a fornecedores, recebimentos parciais e atrasos.
- **Pós-venda:** controla cada etapa da garantia.
- **Caixa:** abre e fecha turnos, compara o valor esperado com o contado e registra ocorrências.
- **Gestão:** reúne resumo do dia, financeiro, notas internas sem valor fiscal, catálogo e auditoria.

## Tecnologias

| Parte | Ferramentas |
| --- | --- |
| Front-end | React 19, TypeScript, Vite, Tailwind CSS, TanStack Query |
| Back-end | Node.js, TypeScript, Express 5, Prisma, Zod |
| Banco | PostgreSQL (Neon na versão publicada) |
| Testes | Vitest e Playwright |
| Publicação | Vercel |

## Rodar no seu computador

Requer Node.js 24. O PostgreSQL vem embutido, e os dados de exemplo são criados na primeira vez.

No Windows, abra `ABRIR.cmd`. Em Mac ou Linux (não testado pela equipe):

```sh
npm --prefix back ci && npm --prefix app ci && npm --prefix local ci
(cd back && npx prisma generate)
npm --prefix app run build
node local/iniciar.mjs
```

Abra http://localhost:4250. Os acessos de teste são gerados no seu computador, em `local/dados/acessos.txt`, que não vai para o Git.

## Testes

```sh
npm --prefix app run check
npm --prefix back run typecheck
node local/testar-back.mjs
```

## Organização

- `app`: front-end. Veja o [README](app/README.md) e as [regras do produto](app/PRODUCT.md).
- `back`: API e banco. Veja o [README](back/README.md), o [contrato OpenAPI](back/docs/openapi.json) e a [segurança](back/docs/SECURITY.md).
- `local`: ambiente completo com dados fictícios.
- `api` e `vercel`: publicação na Vercel. Veja o [passo a passo](back/docs/VERCEL.md).

## Autoria

Projeto da AJL Systems.

- **Back-end:** [Adriano Mikhael](https://github.com/AdrianoMikhael), com contribuições de João Lucas em clientes, pontos e desconto
- **Front-end:** [João Lucas](https://github.com/JoaoLucasVital)

Os componentes de terceiros e suas licenças estão em [THIRD_PARTY_NOTICES.md](app/THIRD_PARTY_NOTICES.md).
