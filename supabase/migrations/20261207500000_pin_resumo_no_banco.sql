-- PIN do Resumo também no BANCO (não só na tela).
-- Antes: o PIN escondia a aba, mas quem estivesse logado como dono conseguia puxar o faturamento
-- chamando as funções direto (console do navegador). Agora, com PIN criado, as funções de
-- faturamento só respondem para quem digitou o PIN certo nos últimos 30 minutos.
-- Sem PIN criado, nada muda (compatível com o painel antigo).

create table if not exists public.resumo_pin_unlocks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  until timestamptz not null
);
alter table public.resumo_pin_unlocks enable row level security;
revoke all on public.resumo_pin_unlocks from anon, authenticated;

-- true quando não há PIN criado, ou quando este usuário destravou há pouco
create or replace function public.resumo_pin_ok()
returns boolean
language sql stable security definer set search_path = '' as $$
  select (select pin_hash from public.resumo_pin where id) is null
      or exists (select 1 from public.resumo_pin_unlocks u where u.user_id = (select auth.uid()) and u.until > now());
$$;

create or replace function public.resumo_pin_check(p_pin text)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare r public.resumo_pin;
begin
  if not public.is_staff() then raise exception 'acesso negado'; end if;
  select * into r from public.resumo_pin where id for update;
  if r.pin_hash is null then return false; end if;
  if r.locked_until is not null and r.locked_until > now() then
    raise exception 'PIN bloqueado por muitas tentativas. Tente de novo em alguns minutos.';
  end if;
  if r.pin_hash = extensions.crypt(coalesce(p_pin, ''), r.pin_hash) then
    update public.resumo_pin set failed = 0, locked_until = null where id;
    insert into public.resumo_pin_unlocks (user_id, until) values ((select auth.uid()), now() + interval '30 minutes')
    on conflict (user_id) do update set until = excluded.until;
    return true;
  end if;
  update public.resumo_pin
     set failed = case when r.failed + 1 >= 5 then 0 else r.failed + 1 end,
         locked_until = case when r.failed + 1 >= 5 then now() + interval '5 minutes' else null end
   where id;
  return false;
end $$;

-- Cria ou troca o PIN: derruba todos os desbloqueios e destrava só quem acabou de definir.
create or replace function public.resumo_pin_set(p_new text, p_current text default null)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare h text;
begin
  if not public.is_owner() then raise exception 'Só o dono define o PIN do Resumo.'; end if;
  if p_new !~ '^\d{4,8}$' then raise exception 'O PIN precisa ter de 4 a 8 números.'; end if;
  select pin_hash into h from public.resumo_pin where id for update;
  if h is not null and (p_current is null or h <> extensions.crypt(p_current, h)) then
    raise exception 'PIN atual incorreto.';
  end if;
  update public.resumo_pin
     set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), failed = 0, locked_until = null, updated_at = now()
   where id;
  delete from public.resumo_pin_unlocks where true;
  insert into public.resumo_pin_unlocks (user_id, until) values ((select auth.uid()), now() + interval '30 minutes');
end $$;

create or replace function public.resumo_pin_reset()
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Só o dono pode apagar o PIN do Resumo.'; end if;
  update public.resumo_pin set pin_hash = null, failed = 0, locked_until = null, updated_at = now() where id;
  delete from public.resumo_pin_unlocks where true;
end $$;

-- Botão "Bloquear", sair da aba ou ficar parado: trava também no banco.
create or replace function public.resumo_pin_lock()
returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.resumo_pin_unlocks where user_id = (select auth.uid());
$$;

revoke all on function public.resumo_pin_ok(), public.resumo_pin_lock() from public, anon;
grant execute on function public.resumo_pin_ok(), public.resumo_pin_lock() to authenticated;

-- Funções de faturamento (Resumo e Relatório) passam a exigir o PIN.
do $$
declare
  f text;
  def text;
begin
  foreach f in array array['finance_summary', 'finance_daily', 'top_products', 'sales_by_seller', 'sales_report', 'sales_by_payment'] loop
    select pg_get_functiondef(p.oid) into def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if def is null or def like '%resumo_pin_ok()%' then continue; end if;
    def := regexp_replace(def,
      '(using errcode = ''42501''; end if;)',
      E'\\1\n  if not public.resumo_pin_ok() then raise exception ''pin_necessario'' using errcode = ''42501''; end if;');
    if def not like '%resumo_pin_ok()%' then raise exception 'não achei a checagem de acesso em %', f; end if;
    execute def;
  end loop;
end $$;

notify pgrst, 'reload schema';
