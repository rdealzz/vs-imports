-- Excluir peça pelo painel (só o dono).
-- Sem vendas: apaga de vez (variantes, fotos, custo e movimentos de estoque vão junto).
-- Com vendas: os pedidos antigos dependem dela, então ela é ARQUIVADA: sai do site e do painel,
-- mas o histórico de vendas e os relatórios continuam certos.

alter table public.products add column if not exists archived_at timestamptz;

create or replace function public.delete_product(p_id text)
returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  perform 1 from public.products where id = p_id for update;
  if not found then raise exception 'produto_inexistente' using errcode = '22023'; end if;
  if exists (select 1 from public.order_items where product_id = p_id) then
    update public.products set active = false, featured = false, archived_at = now(), updated_at = now() where id = p_id;
    return 'arquivado';
  end if;
  delete from public.products where id = p_id;
  return 'excluido';
end $$;
revoke all on function public.delete_product(text) from public, anon;
grant execute on function public.delete_product(text) to authenticated;

-- peça arquivada não é encontrada pelo leitor de código
create or replace function public.find_by_barcode(p_code text)
returns table (product_id text, name text, color text, size text, stock integer, price numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  c text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
begin
  if not public.is_staff() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  if length(c) < 8 then return; end if;
  return query
  select v.product_id, p.name, v.color, v.size, v.stock, public.effective_price(p)
  from public.product_variants v join public.products p on p.id = v.product_id
  where p.archived_at is null and (
        v.barcode = c
     or (length(c) = 12 and left(v.barcode, 12) = c)
     or (length(c) > 13 and right(c, 13) = v.barcode)
     or (length(c) > 13 and left(c, 13) = v.barcode)
     or ltrim(c, '0') = ltrim(v.barcode, '0'))
  order by (v.barcode = c) desc
  limit 1;
end $$;

-- cadastrar de novo uma peça com o mesmo código de uma arquivada: ela volta (desarquiva)
create or replace function public.upsert_product(p jsonb)
returns public.products
language plpgsql security definer set search_path = '' as $$
declare
  r public.products;
  s jsonb;
  v public.product_variants;
  q int;
begin
  if not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  if coalesce(p ->> 'id', '') !~ '^[a-z0-9-]{3,60}$' then raise exception 'codigo_invalido' using errcode = '22023'; end if;
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'nome_obrigatorio' using errcode = '22023'; end if;
  if (p ->> 'price')::numeric is null or (p ->> 'price')::numeric < 0 then raise exception 'preco_invalido' using errcode = '22023'; end if;
  if nullif(p ->> 'promo_price', '')::numeric >= (p ->> 'price')::numeric then raise exception 'promocao_deve_ser_menor_que_o_preco' using errcode = '22023'; end if;
  insert into public.products (id, category, model, name, description, price, promo_price, promo_until, sizes, colors, print, featured, active)
  values (p ->> 'id', p ->> 'category', coalesce(p ->> 'model', 'tee'), left(trim(p ->> 'name'), 120), left(p ->> 'description', 2000),
          (p ->> 'price')::numeric, nullif(p ->> 'promo_price', '')::numeric, nullif(p ->> 'promo_until', '')::timestamptz,
          coalesce((select array_agg(left(x, 10)) from jsonb_array_elements_text(p -> 'sizes') x), '{}'),
          coalesce(p -> 'colors', '[]'::jsonb), nullif(left(p ->> 'print', 20), ''),
          coalesce((p ->> 'featured')::boolean, false), coalesce((p ->> 'active')::boolean, true))
  on conflict (id) do update set category = excluded.category, model = excluded.model, name = excluded.name,
    description = excluded.description, price = excluded.price, promo_price = excluded.promo_price, promo_until = excluded.promo_until, sizes = excluded.sizes, colors = excluded.colors,
    print = excluded.print, featured = excluded.featured, active = excluded.active, archived_at = null, updated_at = now();
  if p ? 'cost' and (p ->> 'cost') is not null then
    insert into public.product_costs (product_id, cost, updated_at) values (p ->> 'id', greatest((p ->> 'cost')::numeric, 0), now())
    on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
  end if;
  for s in select * from jsonb_array_elements(coalesce(p -> 'stock', '[]'::jsonb)) loop
    q := greatest(coalesce((s ->> 'qty')::int, 0), 0);
    select * into v from public.product_variants
      where product_id = p ->> 'id' and color = coalesce(s ->> 'color', '') and size = coalesce(s ->> 'size', '') for update;
    if found then
      if v.stock <> q then
        insert into public.stock_moves (product_id, variant_id, qty, reason, note, created_by)
        values (v.product_id, v.id, q - v.stock, 'ajuste', 'cadastro', (select auth.uid()));
        update public.product_variants set stock = q where id = v.id;
      end if;
    else
      insert into public.product_variants (product_id, color, size, stock)
      values (p ->> 'id', coalesce(s ->> 'color', ''), coalesce(s ->> 'size', ''), q) returning * into v;
      if q > 0 then
        insert into public.stock_moves (product_id, variant_id, qty, reason, note, created_by)
        values (v.product_id, v.id, q, 'compra', 'cadastro', (select auth.uid()));
      end if;
    end if;
  end loop;
  select * into r from public.products where id = p ->> 'id';
  return r;
end $$;
