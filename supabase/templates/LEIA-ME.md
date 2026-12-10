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

## 4. E-mails de pedido (pagamento, envio, retirada, entrega)
Saem pela função `email-pedido` (Resend), disparada pelo banco quando um **pedido do site** muda de situação
(migração `20261210000100_emails_pedido.sql`). Vendas do balcão não recebem e-mail.

| Quando | E-mail para o cliente |
|---|---|
| Pagamento confirmado (Asaas, por aviso ou conferência no checkout) | Pagamento confirmado, com peças, total e endereço |
| Pedido com entrega ganha código de rastreio | Pedido enviado, com o código e o botão de rastreio |
| Pedido para retirar vira **Separado** no painel | Pronto para retirar, com horário e WhatsApp |
| Pedido vira **Entregue** | Pedido entregue / obrigado, com a regra de trocas |

Cada e-mail sai uma vez por pedido (tabela `order_emails`, que guarda quando saiu e o erro, se houver).
Se o envio falhar, o pedido segue normal.

**Secrets** (Supabase → Edge Functions → Secrets):
- `RESEND_API_KEY`: chave do Resend com **Sending access** (obrigatória; sem ela nada sai).
- `LOJA_EMAIL_AVISO` (opcional): e-mail(s) da loja, separados por vírgula, que recebem o aviso de **toda venda paga**:
  site, balcão, Instagram e WhatsApp (com o nome de quem registrou a venda no painel).
- `EMAIL_RESPONDER_PARA` (opcional): para onde vai a resposta se o cliente responder o e-mail.

**Testar** (Supabase → SQL Editor; troque pelo seu e-mail):
```sql
select net.http_post(
  url := 'https://lmwosmsnpsguqymbuanv.supabase.co/functions/v1/email-pedido',
  body := jsonb_build_object('teste', true, 'para', 'SEU_EMAIL'),
  headers := jsonb_build_object('Content-Type', 'application/json', 'x-email-token', public.email_pedido_token()));
```
Chegam os 4 modelos e o aviso da loja, com "[Teste]" no assunto. A resposta fica em `net._http_response`.
Para reenviar um e-mail de um pedido (dono logado, `supabase.functions.invoke('email-pedido', …)`): `{ order_id, tipo: 'pago' | 'enviado' | 'retirada' | 'entregue', reenviar: true }`.

## 5. Sininho do painel
Toda venda paga (site e painel) vira um aviso em `store_notifications` (migração `20261210000200_aviso_de_venda.sql`)
e aparece na hora no sininho do painel, com som, sem recarregar a página (Supabase Realtime).
Só dono e desenvolvedor veem. O número conta as vendas desde a última vez que a pessoa abriu o sininho.
