-- Despesas também travadas pelo PIN no BANCO (não só na tela).
-- Com PIN criado, o dono só lê, lança, altera ou apaga despesas depois de digitar o PIN
-- (o mesmo do Resumo, válido por 30 minutos). Sem PIN criado, nada muda.
-- O Resumo e o Relatório seguem somando as despesas pelas suas funções, que já pedem o PIN.
drop policy if exists "despesas: dono lê" on public.expenses;
drop policy if exists "despesas: dono lança" on public.expenses;
drop policy if exists "despesas: dono altera" on public.expenses;
drop policy if exists "despesas: dono apaga" on public.expenses;

create policy "despesas: dono lê" on public.expenses for select to authenticated
  using ((select public.is_owner()) and (select public.resumo_pin_ok()));
create policy "despesas: dono lança" on public.expenses for insert to authenticated
  with check ((select public.is_owner()) and (select public.resumo_pin_ok()));
create policy "despesas: dono altera" on public.expenses for update to authenticated
  using ((select public.is_owner()) and (select public.resumo_pin_ok()))
  with check ((select public.is_owner()) and (select public.resumo_pin_ok()));
create policy "despesas: dono apaga" on public.expenses for delete to authenticated
  using ((select public.is_owner()) and (select public.resumo_pin_ok()));
