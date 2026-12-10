-- Categorias: nova linha "Jaquetas" e cada peça na linha certa pelo tipo
-- (muitas bermudas, polos, calças, slides e tênis estavam em "Camisetas").
-- A categoria antiga "tenis" passa a ser "calcados" (Tênis e Chinelos/Slides).

alter table public.products drop constraint products_category_check;
alter table public.products add constraint products_category_check check (category = any (array[
  'camisetas','polos','bermudas','calcas','jaquetas','inverno','conjuntos','bones','calcados','acessorios','tenis']));

-- a primeira palavra do nome diz o tipo da peça
update public.products p set category = n.cat, updated_at = now()
from (
  select id, case
    when w ~ '^camisetas?$' then 'camisetas'
    when w ~ '^polos?$' then 'polos'
    when w ~ '^bermudas?$' then 'bermudas'
    when w ~ '^cal[cç]as?$' then 'calcas'
    when w ~ '^jaquetas?$' then 'jaquetas'
    when w ~ '^(moletom|moletons|moletinho|su[eé]ter|blusa|casaco|corta-vento)$' then 'inverno'
    when w ~ '^conjuntos?$' then 'conjuntos'
    when w ~ '^bon[eé]s?$' then 'bones'
    when w ~ '^(t[eê]nis|slides?|chinelos?|sapat[eê]nis|alexander)$' then 'calcados'
    when w ~ '^(cintos?|cuecas?|perfumes?|rel[oó]gios?|carteiras?|necessaire|bag|bolsas?|porta)$' then 'acessorios'
  end cat
  from (select id, split_part(lower(trim(name)), ' ', 1) w from public.products) x
) n
where n.id = p.id and n.cat is not null and n.cat <> p.category;

-- o que sobrou em "tenis" (nome fora do padrão) também vai para calçados
update public.products set category = 'calcados', updated_at = now() where category = 'tenis';

-- frete: jaqueta pesa e ocupa como peça de inverno
create or replace function public.package_dims(p public.products, out weight numeric, out height numeric, out width numeric, out length numeric)
language sql stable set search_path = '' as $$
  select coalesce(p.weight_kg, d.w), coalesce(p.height_cm, d.h), coalesce(p.width_cm, d.wi), coalesce(p.length_cm, d.l)
  from (select case p.category
      when 'camisetas' then 0.30 when 'polos' then 0.35 when 'bermudas' then 0.40 when 'calcas' then 0.70
      when 'conjuntos' then 0.90 when 'inverno' then 0.90 when 'jaquetas' then 0.90 when 'bones' then 0.25
      when 'calcados' then 1.20 when 'tenis' then 1.20 else 0.30 end w,
    case p.category when 'calcados' then 12 when 'tenis' then 12 when 'bones' then 12 when 'inverno' then 8 when 'jaquetas' then 8 when 'conjuntos' then 8 else 4 end h,
    case p.category when 'calcados' then 20 when 'tenis' then 20 when 'bones' then 20 else 25 end wi,
    case p.category when 'calcados' then 32 when 'tenis' then 32 when 'bones' then 25 else 30 end l) d
$$;
