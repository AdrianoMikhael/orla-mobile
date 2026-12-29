# Orla no seu computador

Precisa só do Node.js 22 ou mais novo. O banco vem embutido (não usa Docker).

- **Abrir:** dê dois cliques em `ABRIR.cmd` (na pasta `orla-mobile`). O sistema abre em http://localhost:4250.
- **Acessos:** e-mails e senhas em `local/dados/acessos.txt`.
- **Esqueci a senha:** o e-mail é simulado; o código aparece em `local/dados/emails.txt`.
- **Parar:** Ctrl+C na janela, ou `node local/iniciar.mjs --parar`.
- **Só banco e API:** `node local/iniciar.mjs --so-back` (http://localhost:3333).
- **Testar o backend:** `node local/testar-back.mjs`.
- **Recomeçar do zero:** pare e apague a pasta `local/dados`.
- **Segundo ambiente (testes):** defina `ORLA_DADOS`, `ORLA_PG_PORTA`, `ORLA_PORTA` e `ORLA_FRONT_PORTA`.

Os dados são fictícios. Pagamento, entrega e e-mail são simulados.

Depois de mudar o front, apague `app/dist` (ou rode `npm run build` em `app/`).

Para trocar de versão sem perder os dados: pare o sistema, extraia a versão nova em outra pasta e copie `local/dados` da antiga para ela. A migração do banco roda sozinha ao abrir. Contas de vendedor e gerente ficam bloqueadas, e o proprietário entra com a mesma senha, sem código.
