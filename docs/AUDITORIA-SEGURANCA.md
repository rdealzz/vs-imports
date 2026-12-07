# Auditoria de segurança — dezembro/2026

Checklist de 14 ataques comuns, conferido no código e no banco de produção (Supabase `vs-imports`).

| # | Ataque | Resultado | Onde está a proteção |
|---|---|---|---|
| 1 | Digitar /admin | Protegido | `admin.html` abre, mas os dados vêm do banco com RLS e as funções exigem `is_staff()`/`is_owner()` |
| 2 | Trocar o ID na URL | Protegido | RLS em `orders`/`order_items`/`addresses`; `pagamento-criar` filtra por `user_id`; PDFs na pasta do próprio usuário |
| 3 | Chave de API no navegador | Protegido | Só a chave publicável está no front; Asaas, SuperFrete e service role ficam nos Secrets das funções |
| 4 | Mudar o preço | Protegido | `place_order` lê preço/promoção do banco. **Corrigido:** o frete cotado agora fica preso às peças (`items_key`) |
| 5 | Comprar -1 item | Protegido | `_write_items` só aceita quantidade de 1 a 20 por item e até 30 itens |
| 6 | Fingir o Pix pago | Protegido | Webhook e consulta perguntam ao Asaas e conferem o valor. **Corrigido:** vendedor não marca pedido do site como pago pela API |
| 7 | Cupom 100 vezes | Protegido | Só o PRIMEIRA5 automático, com trava por conta e por telefone |
| 8 | Premium sem pagar | Não se aplica | Não há plano ou assinatura |
| 9 | Admin no cadastro | Protegido | O cliente só altera `full_name`/`marketing_opt_in`; o papel muda só por `set_role` (dono) |
| 10 | Adivinhar o código | Atenção | Supabase Auth tem limite de tentativas. Falta subir a senha mínima e ligar a checagem de senha vazada (ver abaixo) |
| 11 | Mandar a IA ignorar | Não se aplica | O site não usa IA |
| 12 | Script no usuário (XSS) | Protegido | O painel escapa nome, endereço e observações. **Corrigido:** escape também nas páginas do cliente (`src/lib/esc.js`); jsPDF 2 → 4 (DOMPurify vulnerável) |
| 13 | Senhas no GitHub | Protegido | Histórico do git varrido: nenhuma chave secreta; `.env` só tem URL e chave publicável |
| 14 | Abrir o banco de dados | Protegido | RLS ligado em todas as tabelas; buckets com tipo e tamanho limitados. **Corrigido:** produtos e custos só mudam pelas funções do dono |

## Correções deste pacote

- `supabase/migrations/20261207000100_auditoria_seguranca.sql`
  - cotação de frete presa ao CEP **e às peças/quantidades** (`shipping_quotes.items_key`);
  - trigger `orders_guard_status`: pela API ninguém "descancela" pedido nem cancela sem devolver o estoque (precisa usar `cancel_order`); pedido do site só vira "pago" ou volta a "pendente" pela mão do dono;
  - `products` e `product_costs` sem INSERT/UPDATE direto (o painel já usa `upsert_product`, `stock_*` e `purchase_entry`);
  - `_variant_barcode()` fora da API pública;
  - job diário que apaga cotações de frete com mais de 1 dia.
- `supabase/functions/frete-cotar`: grava a chave das peças; visitante sem conta vê o preço, mas a cotação não é gravada (não dá para lotar a tabela).
- `src/checkout.js`: recota o frete quando as peças mudam.
- jsPDF atualizado para a 4.2.1 (`npm audit` zerado).

### Reforço (2ª rodada)
- **Cabeçalhos HTTP na Vercel** (`vercel.json`): Content-Security-Policy rígida (só scripts do próprio site; conexões só com o Supabase do projeto e o ViaCEP; iframes só Instagram e Google Maps), `X-Frame-Options: DENY` (o site não abre dentro de outro site), `nosniff`, `Referrer-Policy`, `Permissions-Policy` (câmera, microfone e localização bloqueados), HSTS e `Cross-Origin-Opener-Policy`. O `admin.html` não é indexado nem guardado em cache.
- **Senha forte** no cadastro e na troca de senha: 8+ caracteres, com maiúscula, minúscula e número (o login segue aceitando as senhas antigas).
- Escape do nome no "Olá, …" e do e-mail na mensagem de conta criada; busca sem `onsubmit` inline (exigência da CSP).
- Testado: as 8 páginas abrem com a CSP ativa sem nenhum bloqueio nem erro de JavaScript.

**Ordem de publicação:** 1) publicar `frete-cotar`; 2) aplicar a migration; 3) publicar o site.

## Pendências no painel do Supabase (não dá para fazer por código)

1. **Authentication → Providers → Email → senha mínima 8** (o site aceita 6 hoje) e ligar **Leaked password protection** (pode exigir plano Pro).
2. Conferir que o **token do webhook** no Asaas é o mesmo de `ASAAS_WEBHOOK_TOKEN`.
3. Ligar o **MFA (2 fatores)** para as contas de dono e dev.

## Riscos aceitos e recomendações

- **Reserva de estoque:** o pedido pendente segura o estoque por 48 h (até 5 pedidos por conta). Se alguém abusar, reduzir para 24 h em `expire_pending_orders` e no `HOURS` do `pagamento-criar`.
- **`check_signup`** diz se um e-mail ou telefone já tem conta (ajuda no cadastro, mas permite descobrir quem é cliente). Manter, ou trocar por mensagem genérica.
- **Ao adicionar um serviço externo** (pixel de anúncio, chat, outro iframe), incluir o domínio dele na CSP do `vercel.json`, senão o navegador bloqueia.
