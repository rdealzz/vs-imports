// E-mails de pedido para o cliente, pelo Resend (remetente nao-responda@vsimpoorts.com.br).
// Quem chama:
//  - o gatilho do banco (orders_email_aviso), quando o pedido do site muda de situação:
//      header x-email-token + { order_id, tipos: ['pago' | 'enviado' | 'retirada' | 'entregue' | 'loja'] }
//      ('loja' = aviso de venda para LOJA_EMAIL_AVISO, em toda venda paga: site e painel)
//      ou { teste: true, para }   -> exemplo de cada e-mail para "para" (teste pelo SQL Editor, ver LEIA-ME)
//  - o dono/dev, logado: { teste: true }                    -> manda um exemplo de cada e-mail para o próprio e-mail
//                        { order_id, tipo, reenviar: true } -> manda de novo um e-mail de um pedido
// Não confia no aviso: relê o pedido e só manda se a situação ainda bater. Cada e-mail sai uma vez por pedido
// (tabela order_emails). Falha no envio não mexe no pedido.
// Secrets: RESEND_API_KEY (obrigatório) · LOJA_EMAIL_AVISO (opcional: e-mails da loja que recebem aviso de venda, separados por vírgula)
//          EMAIL_FROM · EMAIL_RESPONDER_PARA · SITE_URL (opcionais)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { avisoLoja, LOJA_PADRAO, montar, type Email, type Pedido, type Tipo } from './modelos.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const RESEND = Deno.env.get('RESEND_API_KEY') || '';
const FROM = Deno.env.get('EMAIL_FROM') || 'VS Imports <nao-responda@vsimpoorts.com.br>';
const REPLY = (Deno.env.get('EMAIL_RESPONDER_PARA') || '').trim();
const AVISO = (Deno.env.get('LOJA_EMAIL_AVISO') || '').split(',').map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
const LOJA = { ...LOJA_PADRAO, site: Deno.env.get('SITE_URL') || LOJA_PADRAO.site };
type Envio = Tipo | 'loja';
const TIPOS: Envio[] = ['pago', 'enviado', 'retirada', 'entregue', 'loja'];
const CLIENTE: Tipo[] = ['pago', 'enviado', 'retirada', 'entregue'];

const igual = (a: string, b: string) => {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0 && a.length > 0;
};

async function enviar(to: string[], e: Email, chave: string, tipo: string) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json', 'Idempotency-Key': chave.slice(0, 256) },
    body: JSON.stringify({ from: FROM, to, subject: e.subject, html: e.html, text: e.text, ...(REPLY ? { reply_to: REPLY } : {}), tags: [{ name: 'tipo', value: tipo }] }),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`resend ${r.status}: ${String(out?.message || out?.name || '').slice(0, 200)}`);
  return String(out?.id || '');
}

// o e-mail ainda faz sentido para a situação atual do pedido?
const vale = (tipo: Envio, o: Record<string, unknown>) => {
  const st = String(o.status);
  if (tipo === 'loja') return ['pago', 'separado', 'entregue'].includes(st);
  if (o.channel !== 'site' || !o.user_id) return false;
  if (tipo === 'pago') return ['pago', 'separado', 'entregue'].includes(st);
  if (tipo === 'enviado') return o.delivery === 'entrega' && !!o.tracking_code && st !== 'cancelado';
  if (tipo === 'retirada') return o.delivery !== 'entrega' && st === 'separado';
  return st === 'entregue';
};

const CAMPOS = 'id, number, user_id, created_by, channel, status, delivery, customer_name, subtotal, discount, shipping, total, coupon_code, pix_paid, payment, installments, shipping_address, shipping_service_name, shipping_days, tracking_code, order_items(name, color, size, qty, unit_price)';
const paraPedido = (o: Record<string, any>, nome: string, vendedor: string): Pedido => ({
  channel: o.channel, vendedor: vendedor || null,
  number: o.number, customer_name: o.customer_name || nome, subtotal: +o.subtotal || 0, discount: +o.discount || 0, shipping: +o.shipping || 0, total: +o.total || 0,
  coupon_code: [o.coupon_code, o.pix_paid ? 'Pix' : null].filter(Boolean).join(' + ') || null, payment: o.payment, installments: o.installments, delivery: o.delivery, shipping_address: o.shipping_address,
  shipping_service_name: o.shipping_service_name, shipping_days: o.shipping_days, tracking_code: o.tracking_code,
  items: (o.order_items || []).map((i: any) => ({ name: i.name, color: i.color, size: i.size, qty: +i.qty || 1, unit_price: +i.unit_price || 0 })),
});

const EXEMPLO: Pedido = {
  number: 1234, customer_name: 'Cliente Exemplo', subtotal: 459.8, discount: 22.99, shipping: 24.9, total: 461.71, coupon_code: 'PRIMEIRACOMPRA',
  payment: 'credito', installments: 3, delivery: 'entrega', shipping_service_name: 'PAC', shipping_days: 6, tracking_code: 'AB123456789BR',
  shipping_address: { recipient: 'Cliente Exemplo', street: 'Rua Exemplo', number: '100', complement: 'Ap 12', district: 'Centro', city: 'Curitiba', state: 'PR', cep: '80000000' },
  items: [{ name: 'Camiseta Lacoste Básica', color: 'Preta', size: 'M', qty: 2, unit_price: 149.9 }, { name: 'Boné Aba Curva', color: 'Bege', size: 'Único', qty: 1, unit_price: 160 }],
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const body = await req.json().catch(() => ({}));
    const token = req.headers.get('x-email-token') || '';
    let gatilho = false;
    if (token) {
      const { data: t } = await admin.rpc('email_pedido_token');
      if (!igual(token, String(t || ''))) return json({ error: 'acesso_negado' }, 403);
      gatilho = true;
    } else {
      const jwt = req.headers.get('Authorization') || '';
      const user = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: jwt } } });
      const { data: owner } = await user.rpc('is_owner');
      if (!owner) return json({ error: 'acesso_negado' }, 403);
    }
    if (!RESEND) { console.warn('email-pedido: configure RESEND_API_KEY nos Secrets'); return json({ error: 'resend_sem_chave' }, 200); }

    // exemplo de cada e-mail para o próprio dono (não grava nada)
    if (body.teste) {
      let to = '';
      if (gatilho) to = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.para || '')) ? String(body.para) : '';
      else {
        const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
        const { data: who } = await admin.auth.getUser(jwt);
        to = who?.user?.email || '';
      }
      if (!to) return json({ error: 'sem_email' }, 400);
      const ids: Record<string, string> = {};
      const teste = (e: Email): Email => ({ ...e, subject: '[Teste] ' + e.subject });
      for (const t of CLIENTE) ids[t] = await enviar([to], teste(montar(t, t === 'retirada' ? { ...EXEMPLO, delivery: 'retirada' } : EXEMPLO, LOJA)), crypto.randomUUID(), t);
      ids.loja = await enviar([to], teste(avisoLoja(EXEMPLO, LOJA)), crypto.randomUUID(), 'loja');
      ids.balcao = await enviar([to], teste(avisoLoja({ ...EXEMPLO, channel: 'loja', vendedor: 'Vendedor Exemplo', delivery: 'retirada', payment: 'pix', installments: null, shipping: 0, total: 436.81 }, LOJA)), crypto.randomUUID(), 'loja');
      return json({ ok: true, para: to, ids });
    }

    const orderId = String(body.order_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: 'pedido_invalido' }, 400);
    const pedidos = gatilho ? (Array.isArray(body.tipos) ? body.tipos : []) : [body.tipo];
    const tipos = TIPOS.filter((t) => pedidos.includes(t));
    if (!tipos.length) return json({ error: 'tipo_invalido' }, 400);

    const { data: o } = await admin.from('orders').select(CAMPOS).eq('id', orderId).maybeSingle();
    if (!o) return json({ error: 'pedido_nao_encontrado' }, 404);
    const { data: u } = o.user_id ? await admin.auth.admin.getUserById(o.user_id) : { data: null };
    const email = u?.user?.email;
    const nome = String(u?.user?.user_metadata?.full_name || '');
    let vendedor = '';
    if (o.channel !== 'site' && o.created_by) {
      const { data: pr } = await admin.from('profiles').select('full_name').eq('id', o.created_by).maybeSingle();
      vendedor = String(pr?.full_name || '');
    }
    const p = paraPedido(o, nome, vendedor);
    const resultado: Record<string, string> = {};

    for (const tipo of tipos) {
      if (!vale(tipo, o)) { resultado[tipo] = 'nao_se_aplica'; continue; }
      const para = tipo === 'loja' ? AVISO : email ? [email] : [];
      if (!para.length) { resultado[tipo] = tipo === 'loja' ? 'sem_email_da_loja' : 'cliente_sem_email'; continue; }
      if (!gatilho && body.reenviar) await admin.from('order_emails').delete().eq('order_id', o.id).eq('kind', tipo);
      const { data: meu } = await admin.rpc('claim_order_email', { p_order: o.id, p_kind: tipo });
      if (!meu) { resultado[tipo] = 'ja_enviado'; continue; }
      try {
        const msg = tipo === 'loja' ? avisoLoja(p, LOJA) : montar(tipo, p, LOJA);
        const id = await enviar(para, msg, `pedido-${o.id}-${tipo}${body.reenviar ? '-' + Date.now() : ''}`, tipo);
        await admin.from('order_emails').update({ sent_at: new Date().toISOString(), resend_id: id, error: null }).eq('order_id', o.id).eq('kind', tipo);
        resultado[tipo] = 'enviado';
      } catch (e) {
        console.error('email-pedido', tipo, o.number, e);
        await admin.from('order_emails').update({ error: String((e as Error).message || e).slice(0, 300) }).eq('order_id', o.id).eq('kind', tipo);
        resultado[tipo] = 'falhou';
      }
    }
    return json({ ok: true, resultado });
  } catch (e) {
    console.error(e);
    return json({ error: 'falha_email' }, 500);
  }
});
