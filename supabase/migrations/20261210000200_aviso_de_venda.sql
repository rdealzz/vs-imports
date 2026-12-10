-- Aviso de venda: toda venda paga (site e painel: balcão, Instagram, WhatsApp) vira
--   - uma notificação no sininho do painel (só dono/dev vê; chega na hora pelo Realtime)
--   - um e-mail para a loja (função email-pedido, tipo "loja", para o secret LOJA_EMAIL_AVISO)
-- Venda paga = pedido criado já pago (painel) ou pedido que sai de pendente/cancelado para pago/separado/entregue (site).

create table if not exists public.store_notifications (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null default 'venda' check (kind in ('venda')),
  order_id uuid not null references public.orders(id) on delete cascade,
  seller text, -- quem registrou a venda no painel (vazio = site)
  unique (order_id, kind)
);
create index if not exists store_notifications_recentes on public.store_notifications (created_at desc);
alter table public.store_notifications enable row level security;
drop policy if exists store_notifications_dono on public.store_notifications;
create policy store_notifications_dono on public.store_notifications for select to authenticated using (public.is_owner());
revoke insert, update, delete on public.store_notifications from anon, authenticated;

-- até quando cada pessoa já viu as notificações (o número do sininho conta as mais novas)
create table if not exists public.notification_seen (
  user_id uuid primary key references auth.users(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.notification_seen enable row level security;
drop policy if exists notification_seen_proprio on public.notification_seen;
create policy notification_seen_proprio on public.notification_seen for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- o painel recebe a notificação na hora (Realtime respeita a regra acima: só dono/dev)
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'store_notifications') then
    alter publication supabase_realtime add table public.store_notifications;
  end if;
end $$;

-- e-mail "loja" (aviso de venda) também sai uma vez por pedido
alter table public.order_emails drop constraint if exists order_emails_kind_check;
alter table public.order_emails add constraint order_emails_kind_check check (kind in ('pago', 'enviado', 'retirada', 'entregue', 'loja'));

create or replace function public.orders_email_aviso() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  tipos text[] := '{}';
  old_status text;
  old_track text;
  venda boolean;
begin
  if tg_op = 'UPDATE' then old_status := old.status::text; old_track := old.tracking_code; end if;
  venda := new.status::text in ('pago', 'separado', 'entregue') and (tg_op = 'INSERT' or old_status in ('pendente', 'cancelado'));

  if venda then
    begin
      insert into public.store_notifications (order_id, kind, seller)
      values (new.id, 'venda', case when new.channel <> 'site' then (select nullif(full_name, '') from public.profiles where id = new.created_by) end)
      on conflict (order_id, kind) do nothing;
    exception when others then
      raise warning 'sininho: %', sqlerrm; -- aviso nunca impede a venda
    end;
    tipos := tipos || 'loja'::text;
  end if;

  if new.channel = 'site' and new.user_id is not null then
    if venda then tipos := tipos || 'pago'::text; end if;
    if tg_op = 'UPDATE' then
      if new.delivery = 'entrega' and new.tracking_code is not null and new.tracking_code is distinct from old_track then tipos := tipos || 'enviado'::text; end if;
      if new.delivery is distinct from 'entrega' and new.status::text = 'separado' and old_status <> 'separado' then tipos := tipos || 'retirada'::text; end if;
      if new.status::text = 'entregue' and old_status <> 'entregue' then tipos := tipos || 'entregue'::text; end if;
    end if;
  end if;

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
create trigger orders_email_aviso after insert or update of status, tracking_code on public.orders
  for each row execute function public.orders_email_aviso();
