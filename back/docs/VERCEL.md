# Planeta Imports na Vercel

Telas e servidor sobem no mesmo endereço. O banco é um PostgreSQL do Neon, ligado ao projeto pela Vercel, em São Paulo.

- `vercel.json`: montagem, região e endereços. `api/index.mjs` entrega `/api` para `back/src/vercel.ts`.
- `vercel/instalar.mjs` instala e compila. `vercel/montar.mjs` aplica as migrações (só em produção) e gera as telas.
- `back/src/config/vercel.ts` completa endereço e banco a partir do que a Vercel informa.

## Variáveis do projeto

| Variável | Valor |
| --- | --- |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Criadas pela ligação com o Neon |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Aleatórias, diferentes entre si, 32 caracteres ou mais |
| `FIELD_ENCRYPTION_KEY`, `PRIVACY_ENCRYPTION_KEY` | 32 bytes aleatórios em base64, diferentes entre si. **Guarde uma cópia: sem elas, CPF e contatos não abrem mais** |
| `NODEJS_HELPERS` | `0` |
| `FRONTEND_URLS`, `API_BASE_URL` | Só com domínio próprio, por exemplo `https://loja.exemplo.com.br` |

## E-mail, contas e código de entrada

Sem `EMAIL_PROVIDER`, o envio fica desligado: a entrada pede só e-mail e senha, o cadastro fica fechado e "Esqueci a senha" avisa que ainda não funciona. Para ligar com a Brevo:

1. Na Brevo, verifique o remetente em **Senders** e crie uma chave de API em **Settings, API keys**.
2. Em **Security, Authorized IPs**, deixe o bloqueio de IPs desconhecidos desligado. A Vercel não tem IP fixo.
3. Na Vercel, cadastre as variáveis abaixo em **Production** e publique de novo.

| Variável | Valor |
| --- | --- |
| `EMAIL_PROVIDER` | `brevo` |
| `BREVO_API_KEY` | A chave de API, que começa com `xkeysib-` |
| `EMAIL_FROM` | O remetente verificado |
| `SIGNUP_CODE` | Código da loja, com 16 caracteres aleatórios ou mais. A tela de criar conta pede este código |

Com isso, a tela **Criar conta** aceita até duas contas de proprietário, e o cadastro e "Esqueci a senha" confirmam um código enviado por e-mail. Para pedir o código também a cada entrada, cadastre `LOGIN_CODE_ENABLED=true`. Sem nenhuma conta, o site abre direto nela.

## Limites

- Sem `REDIS_URL`, o limite de chamadas por IP vale por instância. O limite de cinco entradas por conta a cada 15 minutos fica no banco e vale sempre.
- `ONLINE_STORE_ENABLED` precisa continuar desligada: o chat pede um servidor sempre ligado.
