-- PIN da aba Resumo (faturamento).
-- O painel fica aberto no computador do balcão; o Resumo mostra faturamento, lucro e metas.
-- Agora a aba só abre com um PIN numérico (4 a 8 dígitos) definido pelo dono.
-- O PIN fica guardado só como hash (bcrypt) numa tabela sem acesso direto: tudo passa
-- pelas funções abaixo. 5 erros seguidos travam novas tentativas por 5 minutos.
create table public.resumo_pin (
  id boolean primary key default true check (id),
  pin_hash text,
  failed int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.resumo_pin default values;
alter table public.resumo_pin enable row level security;
revoke all on public.resumo_pin from anon, authenticated;

-- 'sem_pin' (dono ainda não criou) ou 'ok'
create or replace function public.resumo_pin_status()
returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'acesso negado'; end if;
  return case when (select pin_hash from public.resumo_pin where id) is null then 'sem_pin' else 'ok' end;
end $$;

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
    return true;
  end if;
  update public.resumo_pin
     set failed = case when r.failed + 1 >= 5 then 0 else r.failed + 1 end,
         locked_until = case when r.failed + 1 >= 5 then now() + interval '5 minutes' else null end
   where id;
  return false;
end $$;

-- Cria ou troca o PIN (só o dono). Se já existe PIN, exige o atual.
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
end $$;

-- "Esqueci o PIN": o painel pede a senha da conta do dono antes de chamar.
create or replace function public.resumo_pin_reset()
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Só o dono pode apagar o PIN do Resumo.'; end if;
  update public.resumo_pin set pin_hash = null, failed = 0, locked_until = null, updated_at = now() where id;
end $$;

revoke all on function public.resumo_pin_status(), public.resumo_pin_check(text),
  public.resumo_pin_set(text, text), public.resumo_pin_reset() from public, anon;
grant execute on function public.resumo_pin_status(), public.resumo_pin_check(text),
  public.resumo_pin_set(text, text), public.resumo_pin_reset() to authenticated;
