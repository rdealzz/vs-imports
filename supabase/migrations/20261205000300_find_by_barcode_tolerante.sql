-- Leitor de código: aceita variações comuns de leitores configurados de outro jeito
-- (sem o dígito verificador, com zero à esquerda (UPC/EAN-14), com prefixo de identificação).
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
  where v.barcode = c
     or (length(c) = 12 and left(v.barcode, 12) = c)            -- leitor sem o dígito verificador
     or (length(c) > 13 and right(c, 13) = v.barcode)            -- zero(s) ou prefixo na frente
     or (length(c) > 13 and left(c, 13) = v.barcode)             -- sufixo extra
     or ltrim(c, '0') = ltrim(v.barcode, '0')
  order by (v.barcode = c) desc
  limit 1;
end $$;
revoke all on function public.find_by_barcode(text) from public, anon;
grant execute on function public.find_by_barcode(text) to authenticated;
