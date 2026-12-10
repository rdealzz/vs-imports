-- O PIN do Resumo passa a ser definido só direto no banco (SQL do Supabase), nunca pelo site.
-- Ninguém logado (nem o dono) consegue criar, trocar ou apagar o PIN chamando as funções.
-- O site só confere o PIN digitado (resumo_pin_check), e o banco responde apenas certo/errado.
revoke execute on function public.resumo_pin_set(text, text) from public, anon, authenticated;
revoke execute on function public.resumo_pin_reset() from public, anon, authenticated;
