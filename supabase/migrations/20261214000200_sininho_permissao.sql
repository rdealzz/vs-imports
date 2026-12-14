-- Sininho do painel: as tabelas foram criadas sem permissão de tabela para "authenticated" e o painel recebia
-- "permission denied" (contador sempre zero, lista vazia, sem aviso pelo Realtime). As regras (RLS) continuam valendo:
-- store_notifications só dono/dev lê; notification_seen cada pessoa só a própria linha.
grant select on public.store_notifications to authenticated;
grant select, insert, update on public.notification_seen to authenticated;
