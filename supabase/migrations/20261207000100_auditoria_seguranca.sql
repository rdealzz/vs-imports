-- Auditoria de segurança (dez/2026): fecha brechas encontradas no banco.
--  1. Frete: a cotação fica presa às peças cotadas (não dá para cotar 1 peça leve e usar o frete num pedido pesado).
--  2. Pedidos: mudança de status direto pela API respeita as regras (vendedor não marca pedido do site como pago,
--     ninguém "descancela" um pedido nem cancela sem devolver o estoque).
--  3. Produtos e custos: só mudam pelas funções do painel (upsert_product, stock_*, purchase_entry), que exigem o dono.
--  4. Função interna de trigger fora da API pública.
--  5. Cotações velhas apagadas todo dia (a tabela não cresce sem limite).

-- ============================================================ 1. frete preso às peças
alter table public.shipping_quotes add column if not exists items_key text;

-- chave das peças do pedido: "id:qtd" por produto, em ordem (mesma regra da função frete-cotar)
create or replace function public._items_key(items jsonb) returns text
language sql immutable set search_path = '' as $$
  select string_agg(t.id || ':' || t.q, ',' order by t.id collate "C")
  from (select x ->> 'id' as id, sum((x ->> 'qty')::int) as q from jsonb_array_elements(items) x group by 1) t;
$$;
revoke all on function public._items_key(jsonb) from public, anon, authenticated;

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

-- ============================================================ 2. regras de status do pedido
-- Vale só para quem altera direto pela API (papel "authenticated"). As funções do banco (cancel_order,
-- expiração automática) e as funções de pagamento/frete (service_role) seguem como antes.
create or replace function public._guard_order_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' or new.status is not distinct from old.status then return new; end if;
  if old.status = 'cancelado' then raise exception 'pedido_cancelado' using errcode = '42501'; end if;
  if new.status = 'cancelado' then raise exception 'use_cancelar_pedido' using errcode = '42501'; end if;
  -- pedido do site: só o dono confirma pagamento na mão ou volta para "pendente"
  if old.channel = 'site' and (old.status = 'pendente' or new.status = 'pendente') and not public.is_owner() then
    raise exception 'acesso_negado' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._guard_order_status() from public, anon, authenticated;
drop trigger if exists orders_guard_status on public.orders;
create trigger orders_guard_status before update of status on public.orders
  for each row execute function public._guard_order_status();

-- ============================================================ 3. produtos e custos só pelas funções do dono
revoke insert, update on public.products from authenticated, anon;
revoke insert, update on public.product_costs from authenticated, anon;
drop policy if exists "produtos: equipe altera" on public.products;
create policy "produtos: dono altera" on public.products for update to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

-- ============================================================ 4. função de trigger fora da API
revoke all on function public._variant_barcode() from public, anon, authenticated;

-- ============================================================ 5. limpeza das cotações de frete
select cron.unschedule(jobid) from cron.job where jobname = 'vs-limpar-cotacoes';
select cron.schedule('vs-limpar-cotacoes', '23 4 * * *',
  $$delete from public.shipping_quotes where created_at < now() - interval '1 day'$$);
