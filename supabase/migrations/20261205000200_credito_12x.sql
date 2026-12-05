-- Crédito na maquininha até 12x, com escolha de quem paga a taxa.
-- Taxas padrão InfinitePay (até R$ 20 mil/mês, recebimento em 1 dia útil):
--   1x 3,15 · 2x 5,39 · 3x 6,12 · 4x 6,85 · 5x 7,57 · 6x 8,28
--   7x 8,99 · 8x 9,69 · 9x 10,38 · 10x 11,06 · 11x 11,74 · 12x 12,40 (%)
-- Loja assume (só até 3x): o cliente paga o valor da venda e a taxa sai do que a loja recebe.
-- Cliente assume (obrigatório a partir de 4x): cobra-se total / (1 − taxa), e a loja recebe o valor da venda.
-- orders.card_fee continua sendo "total − líquido" (o que reduz o lucro); card_charged guarda o valor passado na maquininha.

alter table public.orders
  add column if not exists card_charged numeric(10,2),
  add column if not exists fee_payer text check (fee_payer in ('loja', 'cliente'));

create or replace function public.card_fee_pct(p_payment text, p_installments int)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_payment = 'credito' then
    (array[3.15, 5.39, 6.12, 6.85, 7.57, 8.28, 8.99, 9.69, 10.38, 11.06, 11.74, 12.40])[coalesce(p_installments, 1)]
  else 0 end;
$$;

drop function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, int);
create function public.register_store_sale(items jsonb, p_payment text, p_customer_name text default null,
  p_customer_phone text default null, p_customer_id uuid default null, p_discount_percent numeric default 0,
  p_channel text default 'loja', p_delivery text default 'retirada', p_notes text default null,
  p_installments int default null, p_fee_payer text default 'loja')
returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  staff uuid := (select auth.uid());
  sub numeric(10,2);
  disc numeric(10,2);
  tot numeric(10,2);
  max_pct numeric;
  pct numeric := coalesce(p_discount_percent, 0);
  code text;
  inst int;
  payer text;
  fpct numeric := 0;
  charged numeric(10,2);
  o public.orders;
begin
  if not public.is_staff() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  if p_payment is null or p_payment not in ('pix', 'credito', 'debito', 'dinheiro') then raise exception 'pagamento_invalido' using errcode = '22023'; end if;
  if p_channel is null or p_channel not in ('loja', 'instagram', 'whatsapp') then raise exception 'canal_invalido' using errcode = '22023'; end if;
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 or jsonb_array_length(items) > 50 then
    raise exception 'itens_invalidos' using errcode = '22023';
  end if;
  if p_payment = 'credito' then
    inst := coalesce(p_installments, 1);
    if inst not between 1 and 12 then raise exception 'parcelas_invalidas' using errcode = '22023'; end if;
    -- a partir de 4x o juro é sempre do cliente
    payer := case when inst >= 4 or p_fee_payer = 'cliente' then 'cliente' else 'loja' end;
    fpct := public.card_fee_pct(p_payment, inst);
  end if;
  -- desconto manual: vendedor até 10%, dono até 30%
  max_pct := 10;
  if public.is_owner() then max_pct := 30; end if;
  if pct < 0 or pct > max_pct then raise exception 'desconto_acima_do_limite' using errcode = '22023'; end if;
  if p_customer_id is not null then perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 0)); end if;
  insert into public.orders (user_id, channel, payment, customer_name, customer_phone, created_by, status, subtotal, discount, total, delivery, notes, installments, fee_payer)
  values (p_customer_id, p_channel, p_payment, left(p_customer_name, 120), left(p_customer_phone, 30), staff, 'pago', 0, 0, 0,
          case when p_delivery = 'entrega' then 'entrega' else 'retirada' end, left(p_notes, 500), inst, payer)
  returning * into o;
  sub := public._write_items(o.id, items, staff);
  disc := round(sub * pct / 100, 2);
  -- cliente com conta e sem compras anteriores: no mínimo os 5% da primeira compra
  if p_customer_id is not null and not exists (
      select 1 from public.orders where user_id = p_customer_id and status <> 'cancelado' and id <> o.id) then
    if disc < round(sub * 0.05, 2) then disc := round(sub * 0.05, 2); code := 'PRIMEIRA5'; end if;
  end if;
  tot := sub - disc;
  if p_payment = 'credito' then
    charged := case when payer = 'cliente' then ceil(tot / (1 - fpct / 100) * 100) / 100 else tot end;
  end if;
  update public.orders set subtotal = sub, discount = disc, total = tot, coupon_code = code, card_charged = charged,
         -- taxa que pesa no lucro = total da venda − o que a loja recebe
         card_fee = case when charged is null then 0 else tot - (charged - round(charged * fpct / 100, 2)) end
  where id = o.id returning * into o;
  return o;
end $$;
revoke all on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, int, text) from public, anon;
grant execute on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, int, text) to authenticated;
