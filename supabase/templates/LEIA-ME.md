# E-mails da VS Imports (Supabase Auth)

Modelos em português, com o banner da marca. Gerados por `node scripts/build-emails.mjs`.
O banner fica em `produtos/email/banner.jpg` no Storage (link público).

## 1. Colar os modelos
Supabase → **Authentication → Emails → Templates**. Para cada modelo, cole o assunto e o HTML:

| Modelo no Supabase | Arquivo | Assunto |
|---|---|---|
| Confirm signup | `confirmar-cadastro.html` | Confirme seu e-mail e ganhe 5% na primeira compra |
| Reset password | `recuperar-senha.html` | Crie uma nova senha na VS Imports |
| Change email address | `alterar-email.html` | Confirme seu novo e-mail na VS Imports |
| Magic link | `link-de-acesso.html` | Seu link para entrar na VS Imports |
| Invite user | `convite.html` | Você foi convidado para a VS Imports |

## 2. Remetente "VS Imports" no lugar de "Supabase Auth" (obrigatório para clientes)
O servidor de e-mail padrão do Supabase **só entrega para membros da equipe do projeto**
e tem limite baixo por hora. Para os clientes receberem, os e-mails saem pelo **Resend**,
com o domínio `vsimpoorts.com.br` já verificado (região São Paulo).

1. Resend → **API Keys → Create API Key**: nome `supabase-auth`, permissão **Sending access**,
   domínio `vsimpoorts.com.br`. Copie a chave (começa com `re_`; só aparece uma vez).
2. Supabase → **Authentication → Emails → SMTP Settings** → ative **Enable Custom SMTP**:

   | Campo | Valor |
   |---|---|
   | Sender email | `nao-responda@vsimpoorts.com.br` |
   | Sender name | `VS Imports` |
   | Host | `smtp.resend.com` |
   | Port number | `465` |
   | Username | `resend` |
   | Password | a chave `re_...` do passo 1 |

3. **Authentication → Rate Limits**: suba o limite de e-mails por hora (começa em 30; ex.: 100).
4. Teste: crie uma conta com um e-mail seu pelo site e confira se chega como "VS Imports".
   O envio aparece em Resend → **Emails** (entregue, aberto ou recusado).

A chave fica só no Supabase: não cole no código, no `.env` nem em mensagem.

## 3. Endereço do site
Supabase → **Authentication → URL Configuration**: em **Site URL** e **Redirect URLs** coloque o
endereço do site (ex.: `https://vsimpoorts.com.br` e, no desenvolvimento, `http://localhost:5173`).
É para lá que o botão do e-mail leva o cliente.
