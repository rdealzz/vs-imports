-- Asaas (checkout transparente): guarda a cobrança de cada pedido do site e a situação dela.
-- Quem marca "pago" é só o servidor (Edge Function pagamento-webhook), depois de consultar a cobrança no Asaas.
alter table public.orders
  add column if not exists asaas_payment_id text,
  add column if not exists asaas_installment_id text,
  add column if not exists asaas_status text,
  add column if not exists asaas_invoice_url text,
  add column if not exists paid_at timestamptz;
create index if not exists orders_asaas_payment_idx on public.orders (asaas_payment_id);

-- cliente do Asaas de cada conta (evita criar um cliente novo a cada compra)
alter table public.profiles add column if not exists asaas_customer_id text;
