-- Complemento da auditoria de segurança (20261207000100): o que ficou de fora.
--  1. Limite de 50 peças reservadas em pedidos sem pagamento por cliente
--     (antes: 5 pedidos x 30 itens x 20 = 3.000 peças travadas por 48 h com uma conta).
--  2. Variantes (estoque, código de barras) e fotos de peças inativas não aparecem para o público.
--  3. commercial_period só para a equipe.

-- ============================================================ 1. limite de peças reservadas
-- place_order igual ao da auditoria, mais o limite de peças
create or replace function public.place_order(items jsonb, p_delivery text default 'retirada', p_notes text default null,
  p_address_id bigint default null, p_quote_id uuid default null, p_document text default null)
returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  me public.profiles;
  addr jsonb;
  q public.shipping_quotes;
  doc text := nullif(regexp_replace(coalesce(p_document, ''), '\D', '', 'g'), '');
  sub numeric(10,2); disc numeric(10,2) := 0; pct numeric; first boolean; ship numeric(10,2) := 0;
  m numeric := (select free_shipping_min from public.store_settings limit 1);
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
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  if me.phone_norm is not null then perform pg_advisory_xact_lock(hashtextextended(me.phone_norm, 1)); end if;
  -- anti-bloqueio de estoque: no máximo 50 peças reservadas (pedidos sem pagamento) por cliente
  select coalesce(sum(i.qty), 0) into units from public.order_items i join public.orders o2 on o2.id = i.order_id
  where o2.user_id = uid and o2.status = 'pendente';
  units := units + (select coalesce(sum(case when (x ->> 'qty') ~ '^\d{1,3}$' then (x ->> 'qty')::int else 0 end), 0) from jsonb_array_elements(items) x);
  if units > 50 then raise exception 'muitos_itens_pendentes' using errcode = '22023'; end if;
  first := public.first_purchase_eligible();
  insert into public.orders (user_id, channel, subtotal, discount, total, delivery, notes, customer_name, customer_phone, shipping_address, customer_document)
  values (uid, 'site', 0, 0, 0, case when p_delivery = 'entrega' then 'entrega' else 'retirada' end, left(p_notes, 500),
          me.full_name, me.phone, addr, case when p_delivery = 'entrega' then doc end)
  returning * into o;
  sub := public._write_items(o.id, items, uid);
  if first then
    select percent into pct from public.coupons where code = 'PRIMEIRA5' and active;
    if pct is not null then disc := round(sub * pct / 100, 2); end if;
  end if;
  if p_delivery = 'entrega' then
    if q.id is not null then ship := case when sub >= m then 0 else q.price end;
    else select z.price into ship from public.shipping_quote(addr ->> 'cep', sub) z; ship := coalesce(ship, 0);
    end if;
  end if;
  update public.orders set subtotal = sub, discount = disc, shipping = ship, total = sub - disc + ship,
         coupon_code = case when disc > 0 then 'PRIMEIRA5' end,
         shipping_service = q.service, shipping_service_name = q.service_name, shipping_days = q.days, shipping_volume = q.volume
  where id = o.id returning * into o;
  return o;
end $$;
revoke all on function public.place_order(jsonb, text, text, bigint, uuid, text) from public, anon;
grant execute on function public.place_order(jsonb, text, text, bigint, uuid, text) to authenticated;

-- ============================================================ 2. peças inativas fora do público
drop policy if exists "variantes: todos leem" on public.product_variants;
drop policy if exists "variantes: todos leem as de peças ativas, equipe lê todas" on public.product_variants;
create policy "variantes: todos leem as de peças ativas, equipe lê todas" on public.product_variants for select to anon, authenticated
  using ((select public.is_staff()) or exists (select 1 from public.products p where p.id = product_id and p.active));
drop policy if exists "fotos: todos veem" on public.product_images;
drop policy if exists "fotos: todos veem as de peças ativas, equipe vê todas" on public.product_images;
create policy "fotos: todos veem as de peças ativas, equipe vê todas" on public.product_images for select to anon, authenticated
  using ((select public.is_staff()) or exists (select 1 from public.products p where p.id = product_id and p.active));

-- ============================================================ 3. período comercial só para a equipe
create or replace function public.commercial_period(p_date date default (now() at time zone 'America/Sao_Paulo')::date, p_offset int default 0)
returns table (period_start date, period_end date)
language plpgsql stable security definer set search_path = '' as $$
declare
  d int := (select month_start_day from public.store_settings);
  s date;
begin
  if not public.is_staff() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  s := make_date(extract(year from p_date)::int, extract(month from p_date)::int, d);
  if p_date < s then s := (s - interval '1 month')::date; end if;
  s := (s + make_interval(months => p_offset))::date;
  period_start := s;
  period_end := ((s + interval '1 month')::date - 1);
  return next;
end $$;
