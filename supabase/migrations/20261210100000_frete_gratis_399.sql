-- Frete grátis a partir de R$ 399,00 (mesmo valor do banner da capa).
-- O dono continua podendo mudar em Ajustes; isto só acerta o valor atual e o padrão.
alter table public.store_settings alter column free_shipping_min set default 399.00;
update public.store_settings set free_shipping_min = 399.00 where free_shipping_min = 349.90;
