-- E-mails de pedido (Resend): quando um pedido do site muda de situação, o banco avisa a função email-pedido.
--   pago      -> pendente/cancelado vira pago/separado/entregue
--   enviado   -> pedido com entrega ganha código de rastreio
--   retirada  -> pedido para retirar na loja vira "separado"
--   entregue  -> pedido vira "entregue"
-- O aviso sai depois que a transação confirma (pg_net) e nunca trava a atualização do pedido.
-- Cada e-mail sai uma vez por pedido (order_emails).

create extension if not exists pg_net with schema extensions;

create table if not exists public.order_emails (
  order_id uuid not null references public.orders(id) on delete cascade,
  kind text not null check (kind in ('pago', 'enviado', 'retirada', 'entregue')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  resend_id text,
  error text,
  primary key (order_id, kind)
);
alter table public.order_emails enable row level security;
drop policy if exists order_emails_dono_le on public.order_emails;
create policy order_emails_dono_le on public.order_emails for select to authenticated using (public.is_owner());
revoke insert, update, delete on public.order_emails from anon, authenticated;

-- senha entre o gatilho e a função (fica no Vault; só o servidor lê)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'email_pedido_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'email_pedido_token', 'Senha do gatilho de e-mails de pedido');
  end if;
end $$;

create or replace function public.email_pedido_token() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'email_pedido_token' limit 1
$$;
revoke all on function public.email_pedido_token() from public, anon, authenticated;
grant execute on function public.email_pedido_token() to service_role;

-- reserva o envio: true = este chamado manda o e-mail. Falha antiga (sem sent_at) pode ser refeita depois de 5 min.
create or replace function public.claim_order_email(p_order uuid, p_kind text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.order_emails (order_id, kind) values (p_order, p_kind)
  on conflict (order_id, kind) do update set created_at = now(), error = null
    where public.order_emails.sent_at is null and public.order_emails.created_at < now() - interval '5 minutes';
  return found;
end $$;
revoke all on function public.claim_order_email(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_order_email(uuid, text) to service_role;

create or replace function public.orders_email_aviso() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  tipos text[] := '{}';
begin
  if new.channel is distinct from 'site' or new.user_id is null then return new; end if;
  if new.status::text in ('pago', 'separado', 'entregue') and old.status::text in ('pendente', 'cancelado') then tipos := tipos || 'pago'::text; end if;
  if new.delivery = 'entrega' and new.tracking_code is not null and new.tracking_code is distinct from old.tracking_code then tipos := tipos || 'enviado'::text; end if;
  if new.delivery is distinct from 'entrega' and new.status::text = 'separado' and old.status::text <> 'separado' then tipos := tipos || 'retirada'::text; end if;
  if new.status::text = 'entregue' and old.status::text <> 'entregue' then tipos := tipos || 'entregue'::text; end if;
  if cardinality(tipos) > 0 then
    begin
      perform net.http_post(
        url := 'https://lmwosmsnpsguqymbuanv.supabase.co/functions/v1/email-pedido',
        body := jsonb_build_object('order_id', new.id, 'tipos', to_jsonb(tipos)),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-email-token', public.email_pedido_token()),
        timeout_milliseconds := 15000);
    exception when others then
      raise warning 'email-pedido: %', sqlerrm; -- e-mail nunca impede o pedido de mudar
    end;
  end if;
  return new;
end $$;
revoke all on function public.orders_email_aviso() from public, anon, authenticated;

drop trigger if exists orders_email_aviso on public.orders;
create trigger orders_email_aviso after update of status, tracking_code on public.orders
  for each row execute function public.orders_email_aviso();
