# Asaas na VS Imports (checkout transparente)

O cliente paga **sem sair do site**, no nosso layout:

- **Pix:** ao confirmar o pedido, o QR Code e o "copia e cola" aparecem na própria página. Quando o banco paga,
  o Asaas avisa o servidor e a tela muda sozinha para "Pagamento aprovado!".
- **Cartão de crédito:** o cliente digita no nosso cartão preto (que acompanha o que ele digita), escolhe **à vista ou
  até 3x sem juros** (parcela mínima R$ 5) e o pagamento é aprovado na hora. Recusado: o pedido continua reservado e
  ele tenta outro cartão ou o Pix na mesma tela.
- **Pagar na retirada** continua igual (WhatsApp). Sem a chave do Asaas salva, o site volta ao modo antigo (reserva + WhatsApp).

## Como funciona por dentro

| Peça | O que faz |
| --- | --- |
| `supabase/functions/pagamento-criar` | Cria o cliente no Asaas (CPF obrigatório) e a cobrança com o **valor do banco** (nunca o do navegador). Pix: devolve o QR Code (reaproveita o Pix aberto do mesmo pedido). Cartão: cobra na hora; aprovado ⇒ pedido **pago**. Os dados do cartão só passam a caminho do Asaas: não são gravados nem vão para o log. |
| `supabase/functions/pagamento-webhook` | Recebe os avisos do Asaas, confere o token, consulta a cobrança no Asaas e marca o pedido como **pago** (valor certo + pedido pendente). Pago depois de expirar, em duplicidade ou com valor diferente vira um aviso nas observações do pedido. |
| `supabase/migrations/20261204000100_asaas.sql` | Colunas `asaas_*` em `orders` e `asaas_customer_id` em `profiles`. |
| `src/checkout.js` | Cartão, parcelas, Pix na tela, espera pelo pagamento e a tela do pedido em `checkout.html?pedido=<id>` ("Pagar agora" em Meus pedidos). |
| Painel → Pedidos | Mostra a situação no Asaas de cada pedido. |

## Para ligar (sandbox primeiro)

1. ✅ Já feito em 04/12/2026: migration `asaas` aplicada e as duas Edge Functions publicadas
   (`pagamento-webhook` com **verify JWT desligado**: quem chama é o Asaas).
2. **Integrações → Chaves de API** no Asaas (produção ou sandbox). O servidor descobre sozinho de qual ambiente é a chave
   (testa a conexão); para forçar, salve também o secret `ASAAS_ENV` = `producao` ou `sandbox`.
3. Supabase → **Edge Functions → Secrets** (a própria pessoa cola, nunca no chat/WhatsApp/código):
   - `ASAAS_API_KEY` = a chave
   - `ASAAS_WEBHOOK_TOKEN` = uma senha longa inventada (a mesma do passo 4)
4. Asaas → **Integrações → Webhooks → Adicionar**:
   - URL: `https://<projeto>.supabase.co/functions/v1/pagamento-webhook`
   - Token de autenticação: o mesmo `ASAAS_WEBHOOK_TOKEN`
   - Versão v3, fila **ativa**, envio **sequencial**
   - Eventos: todos de **Cobranças** (`PAYMENT_*`)
5. Testar (lista abaixo). Depois trocar para a chave de **produção** (`$aact_prod_`) e refazer o webhook na conta real.

## Roteiro de teste

- [ ] `check`: o botão do checkout muda para "Confirmar e gerar o Pix" / "Pagar R$ …"
- [ ] Pix: QR aparece; no sandbox, **Cobranças → a cobrança → Confirmar pagamento**; a tela vira "Pagamento aprovado!" e o painel mostra **pago** / "Asaas: recebido"
- [ ] Cartão aprovado à vista (usar os cartões de teste da documentação do Asaas: docs.asaas.com → "Como testar pagamentos com cartão de crédito"; validade futura e qualquer CVV)
- [ ] Cartão em 2x/3x: pedido **pago** com o total, sem aviso de valor diferente
- [ ] Cartão recusado (cartão de teste de recusa da mesma página): mensagem de recusa, pedido continua pendente, pagar em seguida no Pix
- [ ] Retirada + Pix/cartão (pede CPF e, no cartão, CEP e número do titular)
- [ ] "Pagar agora" em Meus pedidos abre a tela de pagamento do pedido
- [ ] Logs da `pagamento-webhook` sem erro

Nunca colar a chave do Asaas em chat, WhatsApp ou no código: ela movimenta o dinheiro da conta.
