-- Fotos mais leves: cada foto ganha uma miniatura (thumb_path, ~480 px) para cards, sacola e busca.
-- As fotos antigas são processadas pela Edge Function foto-miniatura, chamada pelo banco (pg_net):
--   select public.fotos_otimizar(50);   -- repete até devolver 0
-- A função também troca JPEG pesado (iPhone, 2000 px) por uma versão de 1600 px; o original fica no Storage.

alter table public.product_images add column if not exists thumb_path text;

-- as fotos da importação em lote já têm a versão -sm.webp
update public.product_images set thumb_path = regexp_replace(path, '\.webp$', '-sm.webp')
where thumb_path is null and path ~ '/foto-[01]\.webp$';

-- senha que o banco manda para a Edge Function (guardada no Vault, só o servidor lê)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'fotos_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'fotos_token', 'Senha do banco para a Edge Function foto-miniatura');
  end if;
end $$;
create or replace function public.fotos_token() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'fotos_token' limit 1
$$;
revoke all on function public.fotos_token() from public, anon, authenticated;
grant execute on function public.fotos_token() to service_role;

-- dispara a otimização das fotos sem miniatura (até p_limit por vez). Só o dono (ou o SQL Editor).
create or replace function public.fotos_otimizar(p_limit int default 50) returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; r record;
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  for r in select i.path from public.product_images i where i.thumb_path is null order by i.product_id, i.position limit least(coalesce(p_limit, 50), 200) loop
    perform net.http_post(
      url := 'https://lmwosmsnpsguqymbuanv.supabase.co/functions/v1/foto-miniatura',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-fotos-token', public.fotos_token()),
      body := jsonb_build_object('path', r.path),
      timeout_milliseconds := 60000);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.fotos_otimizar(int) from public, anon;
grant execute on function public.fotos_otimizar(int) to authenticated;

-- Lotes pequenos: muitas fotos ao mesmo tempo estouram o limite das Edge Functions do plano grátis.
-- Cada foto é tentada no máximo 4 vezes (thumb_tries); a ordem é sorteada para uma foto com problema não travar a fila.
alter table public.product_images add column if not exists thumb_tries smallint not null default 0;

create or replace function public.fotos_otimizar(p_limit int default 3) returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; r record;
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'acesso_negado' using errcode = '42501'; end if;
  for r in select i.id, i.path from public.product_images i where i.thumb_path is null and i.thumb_tries < 4
           order by random() limit least(coalesce(p_limit, 3), 20) loop
    update public.product_images set thumb_tries = thumb_tries + 1 where id = r.id;
    perform net.http_post(
      url := 'https://lmwosmsnpsguqymbuanv.supabase.co/functions/v1/foto-miniatura',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-fotos-token', public.fotos_token()),
      body := jsonb_build_object('path', r.path),
      timeout_milliseconds := 60000);
    n := n + 1;
  end loop;
  -- acabou a fila: desliga o agendamento
  if n = 0 and exists (select 1 from cron.job where jobname = 'fotos-otimizar') then perform cron.unschedule('fotos-otimizar'); end if;
  return n;
end $$;
revoke all on function public.fotos_otimizar(int) from public, anon;
grant execute on function public.fotos_otimizar(int) to authenticated;

-- processa as fotos antigas: 3 a cada 20 segundos, até acabar (o agendamento se desliga sozinho)
select cron.schedule('fotos-otimizar', '20 seconds', 'select public.fotos_otimizar(3)');
