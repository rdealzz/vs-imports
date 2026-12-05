-- Asaas: o que caiu de verdade na conta (netValue do Asaas) em cada venda do site.
-- A taxa do Asaas vai para orders.card_fee (total do pedido − líquido), a mesma coluna que já é descontada
-- do lucro no resumo, no gráfico e no relatório: lucro = o que a loja recebeu − custo das peças.
-- No parcelado com juros o cliente paga mais que o pedido: o líquido pode passar do total e a "taxa" fica
-- negativa (o juro recebido entra no lucro), por isso card_fee deixa de exigir >= 0.
alter table public.orders add column if not exists asaas_net numeric(10,2);
alter table public.orders drop constraint if exists orders_card_fee_check;
