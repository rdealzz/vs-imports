-- Auditoria 14/12/2026
-- 1) Conferência automática do Asaas: a cada 5 min o banco chama a pagamento-webhook (modo "conferir"), que consulta
--    no Asaas os pedidos do site pendentes com cobrança e marca como pago o que já foi pago. Assim nenhum pedido pago
--    expira se o aviso (webhook) do Asaas falhar ou chegar com token errado e o cliente tiver fechado a página.
-- 2) Pix mínimo de R$ 5: o Asaas recusa Pix abaixo de R$ 5. O desconto do Pix para onde o total chega a R$ 5.

-- ---------- 1) conferência ----------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'asaas_conferir_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'asaas_conferir_token', 'Senha da conferência agendada do Asaas');
  end if;
end $$;

create or replace function public.asaas_conferir_token() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'asaas_conferir_token' limit 1
$$;
revoke all on function public.asaas_conferir_token() from public, anon, authenticated;
grant execute on function public.asaas_conferir_token() to service_role;

-- só chama a função quando há pedido para conferir (sem pedido pendente, não gasta chamada nem a API do Asaas)
create or replace function public.asaas_conferir_pendentes() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.orders where channel = 'site' and status = 'pendente'
             and asaas_payment_id is not null and created_at > now() - interval '49 hours') then
    perform net.http_post(
      url := 'https://lmwosmsnpsguqymbuanv.supabase.co/functions/v1/pagamento-webhook',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-conferir-token', public.asaas_conferir_token()),
      timeout_milliseconds := 60000);
  end if;
end $$;
revoke all on function public.asaas_conferir_pendentes() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'vs-conferir-asaas') then perform cron.unschedule('vs-conferir-asaas'); end if;
end $$;
select cron.schedule('vs-conferir-asaas', '*/5 * * * *', 'select public.asaas_conferir_pendentes()');

-- ---------- 2) Pix mínimo ----------
-- roda depois do orders_pix_desconto (ordem alfabética); pedido já pago no Pix (pix_paid) não muda
create or replace function public._orders_pix_minimo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.channel = 'site' and not coalesce(new.pix_paid, false) and new.pix_discount > 0 and new.total - new.pix_discount < 5 then
    new.pix_discount := greatest(0, round(new.total - 5, 2));
  end if;
  return new;
end $$;
revoke all on function public._orders_pix_minimo() from public, anon, authenticated;

drop trigger if exists orders_pix_minimo on public.orders;
create trigger orders_pix_minimo before insert or update of total, pix_discount on public.orders
  for each row execute function public._orders_pix_minimo();

-- pedidos pendentes já criados abaixo do mínimo
update public.orders set pix_discount = greatest(0, round(total - 5, 2))
where channel = 'site' and status = 'pendente' and not pix_paid and pix_discount > 0 and total - pix_discount < 5;
