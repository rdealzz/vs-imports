// Avisos do Asaas (Integrações → Webhooks). Confere o token do aviso (token errado = ignorado) e não confia no conteúdo:
// pega só o id da cobrança e consulta o Asaas direto. Pago + valor certo + pedido pendente => pedido "pago".
// Sempre responde 200 (com erro o Asaas pausa a fila de avisos).
// Conferência: o banco chama a cada 5 min (cron vs-conferir-asaas, header x-conferir-token = senha do Vault) e esta função
// consulta no Asaas cada pedido do site pendente com cobrança. Assim um pagamento é baixado mesmo que o aviso do Asaas
// falhe (token errado, fila pausada) e o cliente tenha fechado a página.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const KEY = Deno.env.get('ASAAS_API_KEY') || '';
const HOOK = Deno.env.get('ASAAS_WEBHOOK_TOKEN') || '';
const PROD = 'https://api.asaas.com/v3', SBX = 'https://api-sandbox.asaas.com/v3';
// ambiente da chave: ASAAS_ENV (sandbox|producao), o formato da chave ou, sem pista, testando nos dois
let API = '', CONECTADO = false;
async function base() {
  if (API) return API;
  const env = (Deno.env.get('ASAAS_ENV') || '').toLowerCase();
  const hdr = { access_token: KEY, 'User-Agent': 'VS-Imports-Site' };
  const opcoes = env.startsWith('prod') ? [PROD] : env.startsWith('sand') ? [SBX] : KEY.includes('_hmlg_') ? [SBX] : KEY.includes('_prod_') ? [PROD] : [PROD, SBX];
  for (const b of opcoes) {
    const r = await fetch(`${b}/customers?limit=1`, { headers: hdr }).catch(() => null);
    if (r?.ok) { CONECTADO = true; return (API = b); }
  }
  return opcoes[0]; // não conectou: tenta de novo na próxima chamada
}
const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const TYPE: Record<string, string> = { PIX: 'pix', CREDIT_CARD: 'credito', DEBIT_CARD: 'debito' };
const get = async (path: string) => {
  const r = await fetch((await base()) + path, { headers: { access_token: KEY, 'User-Agent': 'VS-Imports-Site' } });
  return r.ok ? r.json() : null;
};
const ok = (t = 'ok') => new Response(t, { status: 200 });
// comparação em tempo constante (não revela o token pelo tempo de resposta)
const igual = (a: string, b: string) => {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
};

// confere uma cobrança no Asaas e atualiza o pedido dela (mesma regra para o aviso e para a conferência)
async function processar(admin: SupabaseClient, id: string): Promise<string> {
  const p = await get(`/payments/${encodeURIComponent(id)}`);
  if (!p) return 'desconhecido';
  const { data: o } = await admin.from('orders').select('id, status, total, pix_discount, pix_paid, notes, asaas_payment_id, asaas_installment_id').eq('id', String(p.externalReference || '')).maybeSingle();
  if (!o) return 'sem pedido';

  // parcelado: as outras parcelas são do mesmo pagamento, não mexem no pedido
  const mesmoParcelamento = !!p.installment && p.installment === o.asaas_installment_id;
  if (mesmoParcelamento && p.id !== o.asaas_payment_id) return 'ok';
  const pago = PAGO.includes(p.status);
  // aviso de uma cobrança antiga que não foi paga (ex.: Pix apagado quando o cliente trocou para o cartão): ignora
  if (!pago && o.asaas_payment_id && p.id !== o.asaas_payment_id && !mesmoParcelamento) return 'ok';
  // pedido já resolvido por outra cobrança: não sobrescreve; se for um 2º pagamento, avisa a loja
  if (o.status !== 'pendente' && o.asaas_payment_id && o.asaas_payment_id !== p.id && !mesmoParcelamento) {
    if (pago && !String(o.notes || '').includes(p.id)) {
      await admin.from('orders').update({ notes: [o.notes, `ATENÇÃO: pagamento ${p.id} em duplicidade. Estorne no Asaas.`].filter(Boolean).join(' · ') }).eq('id', o.id);
    }
    return 'ok';
  }

  // valor pago e líquido (o que cai na conta, já sem a taxa do Asaas): no parcelado soma todas as parcelas
  let valor = Number(p.value), liquido = Number(p.netValue ?? p.value), parcelas = 1;
  if (p.installment) {
    const list = await get(`/payments?installment=${encodeURIComponent(p.installment)}&limit=50`);
    if (list?.data?.length) {
      valor = list.data.reduce((s: number, x: { value: number }) => s + Number(x.value), 0);
      liquido = list.data.reduce((s: number, x: { netValue?: number; value: number }) => s + Number(x.netValue ?? x.value), 0);
      parcelas = list.data.length;
    }
  }
  // no Pix o pedido vale o total menos o desconto do Pix (o banco baixa o total quando vira pago no Pix;
  // aviso repetido de um pedido já pago no Pix: o total já está com o desconto)
  const deve = Math.round((Number(o.total) - (p.billingType === 'PIX' && !o.pix_paid ? Number(o.pix_discount || 0) : 0)) * 100) / 100;
  const valorOk = valor + 0.01 >= deve;
  const upd: Record<string, unknown> = { asaas_payment_id: p.id, asaas_installment_id: p.installment || null, asaas_status: p.status };
  // pago e não cancelado: grava o líquido e a taxa real (total do pedido − líquido), descontada do lucro
  if (pago && o.status !== 'cancelado') {
    liquido = Math.round(liquido * 100) / 100;
    Object.assign(upd, { asaas_net: liquido, card_fee: Math.round((deve - liquido) * 100) / 100, installments: p.billingType === 'CREDIT_CARD' ? parcelas : null });
  }
  let res = 'ok';
  if (pago) {
    if (o.status === 'pendente' && valorOk) {
      Object.assign(upd, { status: 'pago', paid_at: new Date().toISOString() });
      if (TYPE[p.billingType]) upd.payment = TYPE[p.billingType];
      res = 'pago';
    } else if (o.status === 'cancelado' && !String(o.notes || '').includes(p.id)) {
      upd.notes = [o.notes, `ATENÇÃO: pagamento ${p.id} recebido depois do pedido expirar. Confira o estoque ou estorne no Asaas.`].filter(Boolean).join(' · ');
    } else if (!valorOk && !String(o.notes || '').includes(p.id)) {
      upd.notes = [o.notes, `ATENÇÃO: pagamento ${p.id} com valor diferente do pedido. Confira no Asaas.`].filter(Boolean).join(' · ');
    }
  }
  await admin.from('orders').update(upd).eq('id', o.id);
  return res;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return ok();
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // conferência agendada pelo banco: senha do Vault (não é o token do Asaas)
    const conferir = req.headers.get('x-conferir-token') || '';
    if (conferir) {
      const { data: t } = await admin.rpc('asaas_conferir_token');
      if (!t || !igual(conferir, String(t))) return new Response('acesso negado', { status: 403 });
      if (!KEY) return ok('sem chave');
      const { data: pend } = await admin.from('orders').select('asaas_payment_id')
        .eq('channel', 'site').eq('status', 'pendente').not('asaas_payment_id', 'is', null)
        .gte('created_at', new Date(Date.now() - 49 * 3600e3).toISOString()).order('created_at').limit(40);
      const out: Record<string, number> = {};
      for (const r of pend || []) {
        const res = await processar(admin, String(r.asaas_payment_id)).catch((e) => { console.error('conferir', e); return 'erro'; });
        out[res] = (out[res] || 0) + 1;
      }
      if (out.pago) console.log(`conferência: ${out.pago} pedido(s) pago(s) sem aviso do Asaas (confira o webhook/token no Asaas)`);
      return new Response(JSON.stringify({ ok: true, conferidos: pend?.length || 0, ...out }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Com ASAAS_WEBHOOK_TOKEN configurado, aviso com token errado é ignorado (responde 200 para não pausar a fila).
    // O conteúdo nunca foi confiável (a cobrança é consultada no Asaas), mas sem essa trava qualquer um podia
    // inundar este endereço e gastar o limite de chamadas da API do Asaas, derrubando o checkout.
    // Se um aviso real for ignorado, a conferência agendada (acima) baixa o pagamento em até 5 minutos.
    if (!HOOK) console.warn('webhook: configure ASAAS_WEBHOOK_TOKEN (Secrets) e o mesmo token no painel do Asaas');
    else if (!igual(req.headers.get('asaas-access-token') || '', HOOK)) { console.warn('webhook: token diferente do ASAAS_WEBHOOK_TOKEN, aviso ignorado'); return ok('ignorado'); }
    const body = await req.json().catch(() => ({}));
    const id = String(body?.payment?.id || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (!String(body.event || '').startsWith('PAYMENT_') || !id || !KEY) return ok('ignorado');
    await processar(admin, id);
    return ok();
  } catch (e) {
    console.error(e);
    return ok('erro');
  }
});
