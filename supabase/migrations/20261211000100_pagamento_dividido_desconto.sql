-- Vender (PDV): pagamento dividido e desconto maior para o dono.
-- 1) Uma venda pode ser paga em até 4 partes (ex.: metade no Pix e o resto em dinheiro,
--    ou dois cartões). O pedido fica com payment = 'misto' e cada parte vai para order_payments,
--    com a parcela e a taxa da maquininha de cada cartão.
-- 2) O dono pode dar até 100% de desconto (antes 30%). O vendedor continua com até 10%.
-- O Resumo (vendas por forma de pagamento) e o Relatório passam a mostrar as partes.

alter table public.orders drop constraint if exists orders_payment_check;
alter table public.orders add constraint orders_payment_check
  check (payment = any (array['pix', 'credito', 'debito', 'dinheiro', 'misto']));

create table if not exists public.order_payments (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  method text not null check (method in ('pix', 'credito', 'debito', 'dinheiro')),
  amount numeric(10,2) not null check (amount > 0),        -- parte do total da venda
  installments smallint check (installments between 1 and 12),
  fee_payer text check (fee_payer in ('loja', 'cliente')),
  charged numeric(10,2),                                    -- cobrado na maquininha (com juros, se o cliente paga)
  fee numeric(10,2) not null default 0                      -- quanto a loja deixa de receber nesta parte
);
create index if not exists order_payments_order_idx on public.order_payments (order_id);
alter table public.order_payments enable row level security;
revoke all on public.order_payments from anon, authenticated;
grant select on public.order_payments to authenticated;
drop policy if exists "pagamentos: equipe lê" on public.order_payments;
create policy "pagamentos: equipe lê" on public.order_payments for select to authenticated
  using ((select public.is_staff()));

drop function if exists public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, integer, text, text);
create function public.register_store_sale(
  items jsonb, p_payment text, p_customer_name text default null, p_customer_phone text default null,
  p_customer_id uuid default null, p_discount_percent numeric default 0, p_channel text default 'loja',
  p_delivery text default 'retirada', p_notes text default null, p_installments integer default null,
  p_fee_payer text default 'loja', p_coupon text default null, p_payments jsonb default null)
returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  staff uuid := (select auth.uid());
  sub numeric(10,2);
  disc numeric(10,2);
  tot numeric(10,2);
  max_pct numeric;
  pct numeric := coalesce(p_discount_percent, 0);
  c public.coupons;
  code text;
  inst int;
  payer text;
  fpct numeric := 0;
  charged numeric(10,2);
  ph text := public._phone_norm(p_customer_phone);
  o public.orders;
  split boolean := p_payments is not null and jsonb_typeof(p_payments) = 'array' and jsonb_array_length(p_payments) > 1;
  pay text := p_payment;
  part jsonb;
  pm text;
  pa numeric(10,2);
  pi int;
  pp text;
  pf numeric;
  pc numeric(10,2);
  parts_sum numeric(10,2) := 0;
  fees numeric(10,2) := 0;
  n_credit int := 0;
begin
  if not public.is_staff() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  if split then
    if jsonb_array_length(p_payments) > 4 then raise exception 'pagamento_invalido' using errcode = '22023'; end if;
    for part in select * from jsonb_array_elements(p_payments) loop
      pm := part->>'method';
      if pm is null or pm not in ('pix', 'credito', 'debito', 'dinheiro') then raise exception 'pagamento_invalido' using errcode = '22023'; end if;
      if coalesce((part->>'amount')::numeric, 0) <= 0 then raise exception 'pagamento_invalido' using errcode = '22023'; end if;
      if pm = 'credito' then
        n_credit := n_credit + 1;
        if coalesce((part->>'installments')::int, 1) not between 1 and 12 then raise exception 'parcelas_invalidas' using errcode = '22023'; end if;
        inst := coalesce((part->>'installments')::int, 1);
        payer := case when part->>'fee_payer' = 'cliente' then 'cliente' else 'loja' end;
      end if;
    end loop;
    pay := 'misto';
    -- parcelas e quem paga a taxa no pedido só quando há um cartão de crédito
    if n_credit <> 1 then inst := null; payer := null; end if;
  else
    if p_payment is null or p_payment not in ('pix', 'credito', 'debito', 'dinheiro') then raise exception 'pagamento_invalido' using errcode = '22023'; end if;
    if p_payment = 'credito' then
      inst := coalesce(p_installments, 1);
      if inst not between 1 and 12 then raise exception 'parcelas_invalidas' using errcode = '22023'; end if;
      payer := case when p_fee_payer = 'cliente' then 'cliente' else 'loja' end;
      fpct := public.card_fee_pct(p_payment, inst);
    end if;
  end if;
  if p_channel is null or p_channel not in ('loja', 'instagram', 'whatsapp') then raise exception 'canal_invalido' using errcode = '22023'; end if;
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 or jsonb_array_length(items) > 50 then
    raise exception 'itens_invalidos' using errcode = '22023';
  end if;
  max_pct := 10;
  if public.is_owner() then max_pct := 100; end if;
  if pct < 0 or pct > max_pct then raise exception 'desconto_acima_do_limite' using errcode = '22023'; end if;
  if p_customer_id is not null then perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 0)); end if;
  if ph is not null then perform pg_advisory_xact_lock(hashtextextended(ph, 1)); end if;
  if nullif(btrim(coalesce(p_coupon, '')), '') is not null then c := public._coupon_for(p_coupon, p_customer_id, p_customer_phone); end if;
  insert into public.orders (user_id, channel, payment, customer_name, customer_phone, created_by, status, subtotal, discount, total, delivery, notes, installments, fee_payer)
  values (p_customer_id, p_channel, pay, left(p_customer_name, 120), left(p_customer_phone, 30), staff, 'pago', 0, 0, 0,
          case when p_delivery = 'entrega' then 'entrega' else 'retirada' end, left(p_notes, 500), inst, payer)
  returning * into o;
  sub := public._write_items(o.id, items, staff);
  disc := round(sub * pct / 100, 2);
  -- cupom: vale o maior desconto (cupom ou o % do vendedor), não soma
  if c.code is not null and round(sub * c.percent / 100, 2) >= disc then disc := round(sub * c.percent / 100, 2); code := c.code; end if;
  tot := sub - disc;

  if split then
    if tot <= 0 then raise exception 'pagamento_dividido_total' using errcode = '22023'; end if;
    for part in select * from jsonb_array_elements(p_payments) loop
      pm := part->>'method'; pa := round((part->>'amount')::numeric, 2);
      pi := null; pp := null; pc := null; pf := 0;
      if pm = 'credito' then
        pi := coalesce((part->>'installments')::int, 1);
        pp := case when part->>'fee_payer' = 'cliente' then 'cliente' else 'loja' end;
        pf := public.card_fee_pct('credito', pi);
        pc := case when pp = 'cliente' then ceil(pa / (1 - pf / 100) * 100) / 100 else pa end;
      end if;
      insert into public.order_payments (order_id, method, amount, installments, fee_payer, charged, fee)
      values (o.id, pm, pa, pi, pp, pc,
              case when pc is null then 0 else pa - (pc - round(pc * pf / 100, 2)) end);
      parts_sum := parts_sum + pa;
      fees := fees + case when pc is null then 0 else pa - (pc - round(pc * pf / 100, 2)) end;
    end loop;
    -- as partes têm de fechar o total da venda (o preço pode ter mudado desde que a tela abriu)
    if parts_sum <> tot then raise exception 'pagamento_dividido_total' using errcode = '22023'; end if;
    update public.orders set subtotal = sub, discount = disc, total = tot, coupon_code = code, card_charged = null, card_fee = fees
    where id = o.id returning * into o;
    return o;
  end if;

  if p_payment = 'credito' then
    charged := case when payer = 'cliente' then ceil(tot / (1 - fpct / 100) * 100) / 100 else tot end;
  end if;
  update public.orders set subtotal = sub, discount = disc, total = tot, coupon_code = code, card_charged = charged,
         card_fee = case when charged is null then 0 else tot - (charged - round(charged * fpct / 100, 2)) end
  where id = o.id returning * into o;
  return o;
end $$;
revoke all on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, integer, text, text, jsonb) from public, anon;
grant execute on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, integer, text, text, jsonb) to authenticated;

-- Resumo: venda dividida entra em cada forma de pagamento com o valor de cada parte
create or replace function public.sales_by_payment(p_from date, p_to date)
returns table (payment text, orders bigint, total numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  if not public.resumo_pin_ok() then raise exception 'pin_necessario' using errcode = '42501'; end if;
  return query
  with v as (
    select o.id, coalesce(o.payment, 'a_combinar') as m, o.total as amt
    from public.orders o
    where o.status <> 'cancelado' and o.payment is distinct from 'misto'
      and (o.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
    union all
    select o.id, p.method, p.amount
    from public.orders o join public.order_payments p on p.order_id = o.id
    where o.status <> 'cancelado' and o.payment = 'misto'
      and (o.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  )
  select v.m, count(distinct v.id)::bigint, sum(v.amt) from v group by 1 order by 3 desc;
end $$;

-- texto da forma de pagamento de uma venda dividida, ex.: "Pix R$ 280,00 + Dinheiro R$ 280,74"
create or replace function public._payment_parts_label(p_order uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(
    case p.method when 'pix' then 'Pix' when 'credito' then 'Crédito' || coalesce(' ' || p.installments || 'x', '')
                  when 'debito' then 'Débito' else 'Dinheiro' end
    || ' R$ ' || replace(to_char(p.amount, 'FM999999990.00'), '.', ','), ' + ' order by p.id)
  from public.order_payments p where p.order_id = p_order;
$$;
revoke all on function public._payment_parts_label(uuid) from public, anon, authenticated;

-- Relatório: mostra as partes no lugar de "misto"
create or replace function public.sales_report(p_from date, p_to date)
returns table (number bigint, created_at timestamptz, channel text, status text, payment text, customer text, items text,
               subtotal numeric, discount numeric, total numeric, cost numeric, profit numeric, installments smallint, card_fee numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  if not public.resumo_pin_ok() then raise exception 'pin_necessario' using errcode = '42501'; end if;
  return query
  with g as (
    select i.order_id, i.name, sum(i.qty) as qty, sum(i.qty * i.unit_cost) as cost,
           string_agg(i.qty || 'x ' || concat_ws(' ', i.color, i.size), ', ' order by i.id) as detail
    from public.order_items i group by i.order_id, i.product_id, i.name
  )
  select o.number, o.created_at, o.channel, o.status::text,
         case when o.payment = 'misto' then coalesce(public._payment_parts_label(o.id), 'misto') else o.payment end,
         coalesce(o.customer_name, p.full_name, '—'),
         string_agg(g.qty || 'x ' || g.name || ' (' || g.detail || ')', '; ' order by g.name),
         o.subtotal, o.discount, o.total,
         coalesce(sum(g.cost), 0),
         case when o.status = 'cancelado' then 0 else o.total - coalesce(sum(g.cost), 0) - o.card_fee end,
         case when o.payment = 'misto' then null else o.installments end, o.card_fee
  from public.orders o
  left join g on g.order_id = o.id
  left join public.profiles p on p.id = o.user_id
  where (o.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  group by o.id, p.full_name
  order by o.created_at;
end $$;

notify pgrst, 'reload schema';
