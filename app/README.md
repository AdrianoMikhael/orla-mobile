# Planeta Imports

Front da operação da loja. Conversa com o backend em `../back`.

## Abrir

Dê dois cliques em `ABRIR.cmd`, na pasta de cima. Abre em http://localhost:4250. E-mails e senhas de teste ficam em `../local/dados/acessos.txt`. O código de "Esqueci a senha" aparece em `../local/dados/emails.txt`.

## Desenvolver

```bash
node ../local/iniciar.mjs --so-back   # banco e API em 3333
npm run dev                           # http://localhost:5230
npm run check                         # lint, tipos, testes e build
npm run test:e2e                      # fluxos sobre o build
```

## Testes de navegador

Rodam num banco separado, para não mexer no seu. Em um PowerShell, na pasta de cima:

```powershell
$env:ORLA_DADOS = "$PWD\local\dados-teste"; $env:ORLA_PG_PORTA = 55433; $env:ORLA_PORTA = 3343
node local/iniciar.mjs --so-back
```

Em outro, dentro de `app`:

```powershell
npm run build
npm run test:e2e
```

O servidor limita entradas por e-mail. Rodar tudo várias vezes em 15 minutos falha no login.

Testes do backend, sem `.env` nem PostgreSQL instalado: `node local/testar-back.mjs`, na pasta de cima.

Em outro servidor, defina `VITE_API_URL` antes do build e inclua o endereço do front em `FRONTEND_URLS` no backend.

## Mapa

| Pasta | Conteúdo |
| --- | --- |
| `src/api` | Cliente HTTP, tipos, consultas e comandos |
| `src/app` | Abertura, sessão, rotas e barra |
| `src/domain` | Regras puras e textos |
| `src/features` | Uma pasta por área |
| `src/components` | Vidro, peças de interface e desenhos |

Produto em [PRODUCT.md](PRODUCT.md), visual em [DESIGN.md](DESIGN.md), ajustes no vidro em [OTIMIZACAO-VIDRO.md](OTIMIZACAO-VIDRO.md).

O projeto nasceu como Orla Mobile. O nome antigo segue só em chaves internas. Vendas novas começam com `PLA-`; a busca ainda aceita `ORL-`.
