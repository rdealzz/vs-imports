-- PRIMEIRACOMPRA passa a valer só na primeira compra: quem já tem algum pedido não cancelado
-- (site ou balcão, pela conta ou pelo WhatsApp) não usa. Continua 1 vez por cliente.
-- A regra já existe em public._coupon_for (first_purchase_only -> erro cupom_so_primeira_compra).
update public.coupons
set first_purchase_only = true,
    description = '5% na primeira compra: só para quem nunca comprou (conta ou WhatsApp)'
where code = 'PRIMEIRACOMPRA';
