// Cliente único do Supabase. As chaves são públicas por natureza: quem
// protege os dados são as regras (RLS) e as funções do banco.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const hasSupabase = !!(url && key);
export const supabase = hasSupabase ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;

// mensagens do banco -> texto para o cliente
const MSG = {
  login_required: 'Entre na sua conta para finalizar.',
  pin_necessario: 'O faturamento travou. Digite o PIN de novo.',
  estoque_insuficiente: 'Uma das peças acabou de esgotar.',
  variante_inexistente: 'Essa cor ou tamanho não está mais disponível.',
  produto_indisponivel: 'Uma das peças não está mais à venda.',
  desconto_acima_do_limite: 'Desconto acima do permitido.',
  pagamento_dividido_total: 'Os valores das formas de pagamento não fecham o total da venda. Confira os valores (o preço de alguma peça pode ter mudado).',
  pagamento_invalido: 'Forma de pagamento inválida.',
  acesso_negado: 'Você não tem permissão para isso.',
  conta_existente: 'Já existe uma conta com esse e-mail ou WhatsApp. Entre ou recupere a senha.',
  email_ja_cadastrado: 'Já existe uma conta com esse e-mail. Entre ou recupere a senha.',
  telefone_ja_cadastrado: 'Esse WhatsApp já tem conta. Entre ou recupere a senha.',
  email_descartavel: 'Use um e-mail pessoal (e-mails temporários não são aceitos).',
  telefone_invalido: 'Digite seu WhatsApp com DDD.',
  endereco_obrigatorio: 'Escolha ou cadastre o endereço de entrega.',
  muitos_pedidos_pendentes: 'Você já tem pedidos aguardando pagamento. Fale com a gente no WhatsApp.',
  itens_invalidos: 'Sua sacola está vazia.',
  quantidade_invalida: 'Quantidade inválida.',
  'Database error saving new user': 'Não foi possível criar a conta: esse e-mail ou WhatsApp já está cadastrado.',
  'rate limit': 'Muitas tentativas. Aguarde alguns minutos.',
  'security purposes': 'Aguarde um minuto antes de pedir outro e-mail.',
  cep_invalido: 'CEP inválido: confira os 8 números.',
  cpf_invalido: 'CPF inválido: confira os números.',
  frete_expirado: 'O frete expirou ou mudou. Escolha a forma de envio de novo.',
  muitos_itens_pendentes: 'Você já tem muitas peças reservadas em pedidos sem pagamento. Pague ou fale com a gente no WhatsApp.',
  use_cancelar_pedido: 'Para cancelar use o botão "Cancelar e devolver estoque".',
  pedido_cancelado: 'Pedido cancelado não pode ser reaberto.',
  cupom_invalido: 'Cupom inválido ou expirado.',
  cupom_ja_usado: 'Esse cupom já foi usado nesta conta ou neste WhatsApp. Ele vale só na primeira compra.',
  cupom_precisa_cliente: 'Para usar o cupom, a conta precisa ter WhatsApp cadastrado (no balcão: escolha o cliente).',
  cupom_so_primeira_compra: 'Esse cupom vale só na primeira compra, e esta conta ou WhatsApp já tem pedido na loja.',
  'Invalid login credentials': 'E-mail ou senha incorretos.',
  'Email not confirmed': 'Confirme seu e-mail pelo link que enviamos.',
  'User already registered': 'Já existe uma conta com esse e-mail.',
  'known to be weak': 'Essa senha é fraca ou já vazou na internet. Escolha outra.',
  'Password should': 'A senha precisa ter pelo menos 8 caracteres, com letra maiúscula, minúscula e número.',
};
export function friendly(err) {
  const m = err?.message || String(err || '');
  for (const k in MSG) if (m.includes(k)) return k === 'estoque_insuficiente' ? m.replace('estoque_insuficiente:', 'Estoque insuficiente:') : MSG[k];
  // erro técnico do banco (nome de tabela, coluna, regra interna) não vai para a tela: ajuda quem tenta invadir
  if (!m || /violates|constraint|relation|column|function|syntax|permission denied|duplicate key|null value|schema|operator|invalid input|PGRST|JWT/i.test(m)) {
    if (m) console.warn('erro interno:', m);
    return 'Algo deu errado. Tente de novo.';
  }
  return m;
}
