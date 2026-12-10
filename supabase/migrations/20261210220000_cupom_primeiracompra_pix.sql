-- Cupom PRIMEIRACOMPRA (o do banner) + 5% de desconto no Pix.
--
-- Cupom
--   - PRIMEIRACOMPRA: 5%, digitado pelo cliente no checkout (ou pelo vendedor no balcão).
--   - Vale 1 vez por cliente: por conta E por WhatsApp (criar outra conta com o mesmo número não libera de novo).
--     Pedido cancelado/expirado devolve o cupom.
--   - É o único cupom ativo: o PRIMEIRA5 automático sai do ar.
--
-- Pix
--   - store_settings.pix_discount_pct (padrão 5%) sobre as peças, já com o cupom. O frete não entra.
--   - O pedido guarda o desconto possível em orders.pix_discount e o total "cheio" (cartão).
--     Quando o pedido vira pago com payment = 'pix' (Asaas, consulta ou o dono no painel), o gatilho
--     orders_pix_desconto baixa o total e soma o desconto. Assim o cliente pode trocar Pix <-> cartão
--     na tela de pagamento e o valor certo sempre vale.

-- ---------- cupons ----------
alter table public.coupons add column if not exists once_per_user boolean not null default false;

insert into public.coupons (code, percent, first_purchase_only, once_per_user, active, description)
values ('PRIMEIRACOMPRA', 5, false, true, true, '5% de desconto: 1 vez por cliente')
on conflict (code) do update set percent = excluded.percent, once_per_user = true, active = true, description = excluded.description;

update public.coupons set active = false where code <> 'PRIMEIRACOMPRA';

-- WhatsApp só com os dígitos, sem o 55 do Brasil (o mesmo formato de profiles.phone_norm)
create or replace function public._phone_norm(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^55(\d{10,11})$', '\1'), '')
$$;
revoke all on function public._phone_norm(text) from public, anon, authenticated;

-- confere o cupom para um cliente (conta e/ou WhatsApp). Devolve o cupom ou dá erro com o motivo.
create or replace function public._coupon_for(p_code text, p_user uuid, p_phone text, p_skip_order uuid default null)
returns public.coupons
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.coupons;
  ph text := public._phone_norm(p_phone);
begin
  select * into c from public.coupons where code = upper(btrim(coalesce(p_code, ''))) and active;
  if c.code is null then raise exception 'cupom_invalido' using errcode = '22023'; end if;
  if c.once_per_user then
    if p_user is null and ph is null then raise exception 'cupom_precisa_cliente' using errcode = '22023'; end if;
    if exists (select 1 from public.orders o
               where o.coupon_code = c.code and o.status <> 'cancelado' and o.id is distinct from p_skip_order
                 and ((p_user is not null and o.user_id = p_user) or (ph is not null and public._phone_norm(o.customer_phone) = ph))) then
      raise exception 'cupom_ja_usado' using errcode = '22023';
    end if;
  end if;
  if c.first_purchase_only and exists (select 1 from public.orders o
      where o.status <> 'cancelado' and o.id is distinct from p_skip_order
        and ((p_user is not null and o.user_id = p_user) or (ph is not null and public._phone_norm(o.customer_phone) = ph))) then
    raise exception 'cupom_so_primeira_compra' using errcode = '22023';
  end if;
  return c;
end $$;
revoke all on function public._coupon_for(text, uuid, text, uuid) from public, anon, authenticated;

-- checkout: "Aplicar cupom" (só para quem está logado). Devolve o código e o percentual.
create or replace function public.coupon_check(p_code text)
returns table (code text, percent numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  c public.coupons;
begin
  if uid is null then raise exception 'login_required' using errcode = '28000'; end if;
  c := public._coupon_for(p_code, uid, (select p.phone from public.profiles p where p.id = uid));
  return query select c.code, c.percent;
end $$;
revoke all on function public.coupon_check(text) from public, anon;
grant execute on function public.coupon_check(text) to authenticated;

-- o PRIMEIRA5 automático acabou: o site antigo (em cache) deixa de mostrar o desconto que não vai mais ser dado
create or replace function public.first_purchase_eligible() returns boolean
language sql stable security definer set search_path = '' as $$ select false $$;

-- ---------- desconto no Pix ----------
alter table public.store_settings add column if not exists pix_discount_pct numeric(5,2) not null default 5;
do $$ begin
  alter table public.store_settings add constraint store_settings_pix_pct check (pix_discount_pct between 0 and 20);
exception when duplicate_object then null; end $$;
grant update (pix_discount_pct) on public.store_settings to authenticated; -- a política deixa só o dono alterar

-- percentual do Pix para o site mostrar (público, como o frete grátis)
create or replace function public.pix_discount_pct() returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.pix_discount_pct from public.store_settings s limit 1), 0)
$$;
grant execute on function public.pix_discount_pct() to anon, authenticated;

alter table public.orders add column if not exists pix_discount numeric(10,2) not null default 0;
alter table public.orders add column if not exists pix_paid boolean not null default false;

-- pedido do site pago no Pix: aplica o desconto do Pix uma única vez
create or replace function public._orders_pix_desconto() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.channel = 'site' and not old.pix_paid and new.pix_discount > 0 and new.payment = 'pix'
     and old.status = 'pendente' and new.status in ('pago', 'separado', 'entregue') then
    new.discount := coalesce(new.discount, 0) + new.pix_discount;
    new.total := new.total - new.pix_discount;
    new.pix_paid := true;
  end if;
  return new;
end $$;
revoke all on function public._orders_pix_desconto() from public, anon, authenticated;
drop trigger if exists orders_pix_desconto on public.orders;
create trigger orders_pix_desconto before update on public.orders
  for each row execute function public._orders_pix_desconto();

-- ---------- pedido do site: cupom digitado + forma de pagamento escolhida ----------
drop function if exists public.place_order(jsonb, text, text, bigint, uuid, text);
create function public.place_order(items jsonb, p_delivery text default 'retirada', p_notes text default null,
  p_address_id bigint default null, p_quote_id uuid default null, p_document text default null,
  p_coupon text default null, p_payment text default null)
returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  me public.profiles;
  addr jsonb;
  q public.shipping_quotes;
  c public.coupons;
  doc text := nullif(regexp_replace(coalesce(p_document, ''), '\D', '', 'g'), '');
  sub numeric(10,2); disc numeric(10,2) := 0; ship numeric(10,2) := 0; pix numeric(10,2) := 0;
  m numeric := (select free_shipping_min from public.store_settings limit 1);
  pay text := case p_payment when 'pix' then 'pix' when 'credito' then 'credito' end;
  units int;
  o public.orders;
begin
  if uid is null then raise exception 'login_required' using errcode = '28000'; end if;
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 or jsonb_array_length(items) > 30 then
    raise exception 'itens_invalidos' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(items) x left join public.products p on p.id = x ->> 'id' where p.id is null or not p.active) then
    raise exception 'produto_indisponivel' using errcode = '22023';
  end if;
  select * into me from public.profiles where id = uid;
  if p_delivery = 'entrega' then
    select to_jsonb(a) - 'user_id' - 'id' - 'created_at' - 'is_default' into addr from public.addresses a where a.id = p_address_id and a.user_id = uid;
    if addr is null then raise exception 'endereco_obrigatorio' using errcode = '22023'; end if;
    if doc is null or not public.cpf_valid(doc) then raise exception 'cpf_invalido' using errcode = '22023'; end if;
    if p_quote_id is not null then
      select * into q from public.shipping_quotes where id = p_quote_id and user_id = uid and created_at > now() - interval '2 hours';
      -- a cotação tem de ser do mesmo CEP e das mesmas peças e quantidades do pedido
      if q.id is null or q.cep <> addr ->> 'cep' or q.items_key is distinct from public._items_key(items) then
        raise exception 'frete_expirado' using errcode = '22023';
      end if;
    end if;
  end if;
  if (select count(*) from public.orders where user_id = uid and status = 'pendente') >= 5 then
    raise exception 'muitos_pedidos_pendentes' using errcode = '22023';
  end if;
  -- trava por conta e por WhatsApp: dois pedidos ao mesmo tempo não usam o mesmo cupom
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  if me.phone_norm is not null then perform pg_advisory_xact_lock(hashtextextended(me.phone_norm, 1)); end if;
  -- anti-bloqueio de estoque: no máximo 50 peças reservadas (pedidos sem pagamento) por cliente
  select coalesce(sum(i.qty), 0) into units from public.order_items i join public.orders o2 on o2.id = i.order_id
  where o2.user_id = uid and o2.status = 'pendente';
  units := units + (select coalesce(sum(case when (x ->> 'qty') ~ '^\d{1,3}$' then (x ->> 'qty')::int else 0 end), 0) from jsonb_array_elements(items) x);
  if units > 50 then raise exception 'muitos_itens_pendentes' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_coupon, '')), '') is not null then c := public._coupon_for(p_coupon, uid, me.phone); end if;

  insert into public.orders (user_id, channel, subtotal, discount, total, delivery, notes, customer_name, customer_phone, shipping_address, customer_document, payment)
  values (uid, 'site', 0, 0, 0, case when p_delivery = 'entrega' then 'entrega' else 'retirada' end, left(p_notes, 500),
          me.full_name, me.phone, addr, case when p_delivery = 'entrega' then doc end, pay)
  returning * into o;
  sub := public._write_items(o.id, items, uid);
  if c.code is not null then disc := round(sub * c.percent / 100, 2); end if;
  pix := round((sub - disc) * public.pix_discount_pct() / 100, 2);
  if p_delivery = 'entrega' then
    if q.id is not null then ship := case when sub >= m then 0 else q.price end;
    else select z.price into ship from public.shipping_quote(addr ->> 'cep', sub) z; ship := coalesce(ship, 0);
    end if;
  end if;
  update public.orders set subtotal = sub, discount = disc, shipping = ship, total = sub - disc + ship, pix_discount = pix,
         coupon_code = c.code,
         shipping_service = q.service, shipping_service_name = q.service_name, shipping_days = q.days, shipping_volume = q.volume
  where id = o.id returning * into o;
  return o;
end $$;
revoke all on function public.place_order(jsonb, text, text, bigint, uuid, text, text, text) from public, anon;
grant execute on function public.place_order(jsonb, text, text, bigint, uuid, text, text, text) to authenticated;

-- ---------- balcão: cupom pelo WhatsApp do cliente (sem o PRIMEIRA5 automático) ----------
drop function if exists public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, integer, text);
create function public.register_store_sale(items jsonb, p_payment text, p_customer_name text default null, p_customer_phone text default null,
  p_customer_id uuid default null, p_discount_percent numeric default 0, p_channel text default 'loja', p_delivery text default 'retirada',
  p_notes text default null, p_installments integer default null, p_fee_payer text default 'loja', p_coupon text default null)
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
    payer := case when p_fee_payer = 'cliente' then 'cliente' else 'loja' end;
    fpct := public.card_fee_pct(p_payment, inst);
  end if;
  max_pct := 10;
  if public.is_owner() then max_pct := 30; end if;
  if pct < 0 or pct > max_pct then raise exception 'desconto_acima_do_limite' using errcode = '22023'; end if;
  if p_customer_id is not null then perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 0)); end if;
  if ph is not null then perform pg_advisory_xact_lock(hashtextextended(ph, 1)); end if;
  if nullif(btrim(coalesce(p_coupon, '')), '') is not null then c := public._coupon_for(p_coupon, p_customer_id, p_customer_phone); end if;
  insert into public.orders (user_id, channel, payment, customer_name, customer_phone, created_by, status, subtotal, discount, total, delivery, notes, installments, fee_payer)
  values (p_customer_id, p_channel, p_payment, left(p_customer_name, 120), left(p_customer_phone, 30), staff, 'pago', 0, 0, 0,
          case when p_delivery = 'entrega' then 'entrega' else 'retirada' end, left(p_notes, 500), inst, payer)
  returning * into o;
  sub := public._write_items(o.id, items, staff);
  disc := round(sub * pct / 100, 2);
  -- cupom: vale o maior desconto (cupom ou o % do vendedor), não soma
  if c.code is not null and round(sub * c.percent / 100, 2) >= disc then disc := round(sub * c.percent / 100, 2); code := c.code; end if;
  tot := sub - disc;
  if p_payment = 'credito' then
    charged := case when payer = 'cliente' then ceil(tot / (1 - fpct / 100) * 100) / 100 else tot end;
  end if;
  update public.orders set subtotal = sub, discount = disc, total = tot, coupon_code = code, card_charged = charged,
         card_fee = case when charged is null then 0 else tot - (charged - round(charged * fpct / 100, 2)) end
  where id = o.id returning * into o;
  return o;
end $$;
revoke all on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, integer, text, text) from public, anon;
grant execute on function public.register_store_sale(jsonb, text, text, text, uuid, numeric, text, text, text, integer, text, text) to authenticated;

notify pgrst, 'reload schema';
