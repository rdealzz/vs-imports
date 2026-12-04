-- Taxa da maquininha (InfinitePay) nas vendas do balcão no crédito.
-- O parcelado é sem juros para o cliente: a taxa sai do que a loja recebe,
-- então ela é gravada na venda e descontada do lucro (resumo, gráfico e relatório).
-- Taxas padrão InfinitePay (até R$ 20 mil/mês, recebimento em 1 dia útil):
--   1x 3,15% · 2x 5,39% · 3x 6,12%. Para mudar, altere public.card_fee_pct.

alter table public.orders
  add column if not exists installments smallint check (installments between 1 and 12),
  add column if not exists card_fee numeric(10,2) not null default 0 check (card_fee >= 0);

create or replace function public.card_fee_pct(p_payment text, p_installments int)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_payment = 'credito' then
    case coalesce(p_installments, 1) when 1 then 3.15 when 2 then 5.39 when 3 then 6.12 end
  else 0 end;
$$;

-- venda no balcão: mesma regra de antes + parcelas e taxa calculadas no servidor
drop function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text);
create function public.register_store_sale(items jsonb, p_payment text, p_customer_name text default null,
  p_customer_phone text default null, p_customer_id uuid default null, p_discount_percent numeric default 0,
  p_channel text default 'loja', p_delivery text default 'retirada', p_notes text default null,
  p_installments int default null)
returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  staff uuid := (select auth.uid());
  sub numeric(10,2);
  disc numeric(10,2);
  max_pct numeric;
  pct numeric := coalesce(p_discount_percent, 0);
  code text;
  inst int;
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
    if inst not between 1 and 3 then raise exception 'parcelas_invalidas' using errcode = '22023'; end if;
  end if;
  -- desconto manual: vendedor até 10%, dono até 30%
  max_pct := 10;
  if public.is_owner() then max_pct := 30; end if;
  if pct < 0 or pct > max_pct then raise exception 'desconto_acima_do_limite' using errcode = '22023'; end if;
  if p_customer_id is not null then perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 0)); end if;
  insert into public.orders (user_id, channel, payment, customer_name, customer_phone, created_by, status, subtotal, discount, total, delivery, notes, installments)
  values (p_customer_id, p_channel, p_payment, left(p_customer_name, 120), left(p_customer_phone, 30), staff, 'pago', 0, 0, 0,
          case when p_delivery = 'entrega' then 'entrega' else 'retirada' end, left(p_notes, 500), inst)
  returning * into o;
  sub := public._write_items(o.id, items, staff);
  disc := round(sub * pct / 100, 2);
  -- cliente com conta e sem compras anteriores: no mínimo os 5% da primeira compra
  if p_customer_id is not null and not exists (
      select 1 from public.orders where user_id = p_customer_id and status <> 'cancelado' and id <> o.id) then
    if disc < round(sub * 0.05, 2) then disc := round(sub * 0.05, 2); code := 'PRIMEIRA5'; end if;
  end if;
  update public.orders set subtotal = sub, discount = disc, total = sub - disc, coupon_code = code,
         card_fee = round((sub - disc) * public.card_fee_pct(p_payment, inst) / 100, 2)
  where id = o.id returning * into o;
  return o;
end $$;
revoke all on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, int) from public, anon;
grant execute on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, int) to authenticated;

-- resumo financeiro: nova coluna card_fees (no fim) e lucro líquido já sem a taxa
drop function public.finance_summary(date, date);
create function public.finance_summary(p_from date, p_to date)
returns table (orders bigint, items_sold bigint, revenue numeric, discounts numeric, cogs numeric,
               gross_profit numeric, gross_margin numeric, expenses numeric, net_profit numeric,
               ticket numeric, site_revenue numeric, store_revenue numeric, pending_orders bigint, card_fees numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  return query
  with o as (
    select * from public.orders
    where status <> 'cancelado' and (created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  ), i as (
    select sum(it.qty) as qty, sum(it.qty * it.unit_cost) as cost from public.order_items it join o on o.id = it.order_id
  ), e as (
    select coalesce(sum(amount), 0) as amount from public.expenses where spent_on between p_from and p_to
  )
  select count(o.*)::bigint,
         coalesce((select qty from i), 0)::bigint,
         coalesce(sum(o.total), 0),
         coalesce(sum(o.discount), 0),
         coalesce((select cost from i), 0),
         coalesce(sum(o.total), 0) - coalesce((select cost from i), 0),
         case when coalesce(sum(o.total), 0) > 0
              then round((coalesce(sum(o.total), 0) - coalesce((select cost from i), 0)) / sum(o.total) * 100, 1) else 0 end,
         (select amount from e),
         coalesce(sum(o.total), 0) - coalesce((select cost from i), 0) - (select amount from e) - coalesce(sum(o.card_fee), 0),
         coalesce(round(avg(o.total), 2), 0),
         coalesce(sum(o.total) filter (where o.channel = 'site'), 0),
         coalesce(sum(o.total) filter (where o.channel in ('loja', 'instagram', 'whatsapp')), 0),
         (select count(*) from public.orders po where po.status = 'pendente')::bigint,
         coalesce(sum(o.card_fee), 0)
  from o;
end $$;
revoke all on function public.finance_summary(date, date) from public, anon;
grant execute on function public.finance_summary(date, date) to authenticated;

-- gráfico dia a dia: lucro sem a taxa
create or replace function public.finance_daily(p_from date, p_to date)
returns table (day date, revenue numeric, cogs numeric, expenses numeric, net_profit numeric, orders bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  return query
  with d as (select generate_series(p_from, p_to, interval '1 day')::date as day),
  s as (
    select (o.created_at at time zone 'America/Sao_Paulo')::date as day, sum(o.total) as revenue, sum(o.card_fee) as fees, count(*) as orders
    from public.orders o where o.status <> 'cancelado'
      and (o.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to group by 1
  ), c as (
    select (o.created_at at time zone 'America/Sao_Paulo')::date as day, sum(it.qty * it.unit_cost) as cogs
    from public.orders o join public.order_items it on it.order_id = o.id
    where o.status <> 'cancelado' and (o.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to group by 1
  ), x as (
    select spent_on as day, sum(amount) as amount from public.expenses where spent_on between p_from and p_to group by 1
  )
  select d.day, coalesce(s.revenue, 0), coalesce(c.cogs, 0), coalesce(x.amount, 0),
         coalesce(s.revenue, 0) - coalesce(c.cogs, 0) - coalesce(x.amount, 0) - coalesce(s.fees, 0), coalesce(s.orders, 0)::bigint
  from d left join s using (day) left join c using (day) left join x using (day) order by d.day;
end $$;

-- relatório: parcelas e taxa por venda; lucro da venda sem a taxa
drop function public.sales_report(date, date);
create function public.sales_report(p_from date, p_to date)
returns table (number bigint, created_at timestamptz, channel text, status text, payment text, customer text,
               items text, subtotal numeric, discount numeric, total numeric, cost numeric, profit numeric,
               installments smallint, card_fee numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  return query
  with g as (
    select i.order_id, i.name, sum(i.qty) as qty, sum(i.qty * i.unit_cost) as cost,
           string_agg(i.qty || 'x ' || concat_ws(' ', i.color, i.size), ', ' order by i.id) as detail
    from public.order_items i group by i.order_id, i.product_id, i.name
  )
  select o.number, o.created_at, o.channel, o.status::text, o.payment,
         coalesce(o.customer_name, p.full_name, '—'),
         string_agg(g.qty || 'x ' || g.name || ' (' || g.detail || ')', '; ' order by g.name),
         o.subtotal, o.discount, o.total,
         coalesce(sum(g.cost), 0),
         case when o.status = 'cancelado' then 0 else o.total - coalesce(sum(g.cost), 0) - o.card_fee end,
         o.installments, o.card_fee
  from public.orders o
  left join g on g.order_id = o.id
  left join public.profiles p on p.id = o.user_id
  where (o.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  group by o.id, p.full_name
  order by o.created_at;
end $$;
revoke all on function public.sales_report(date, date) from public, anon;
grant execute on function public.sales_report(date, date) to authenticated;
