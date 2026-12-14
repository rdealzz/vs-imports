// Checkout transparente do Asaas: o cliente paga sem sair do site.
//  { check: true }                       -> diz se o Asaas está ligado (chave salva no servidor)
//  { order_id, metodo: 'pix', cpf }      -> cria (ou reaproveita) a cobrança Pix e devolve o QR Code e o copia e cola
//  { order_id, metodo: 'cartao', cpf, parcelas, cartao: { nome, numero, mes, ano, cvv }, cep?, numero_end? }
//                                        -> cobra o cartão na hora; aprovado => pedido "pago"
//  { order_id, consultar: true }         -> confere a cobrança direto no Asaas (não depende do webhook); paga => pedido "pago"
// Desconto do Pix: o pedido guarda o total "cheio" (cartão) e o desconto possível (pix_discount). O Pix cobra
// total − pix_discount; quando vira pago no Pix, o banco (gatilho orders_pix_desconto) baixa o total do pedido.
// O valor vem do pedido no banco (já conferido pelo place_order), nunca do navegador.
// Os dados do cartão só passam por aqui a caminho do Asaas: nunca são gravados nem escritos no log.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const KEY = Deno.env.get('ASAAS_API_KEY') || '';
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
const HOURS = 47; // o pedido expira em 48 h
// parcelamento no cartão (dá para mudar nos Secrets, sem mexer no código):
//  ASAAS_MAX_PARCELAS (padrão 12) · ASAAS_SEM_JUROS (padrão 3) · ASAAS_JUROS_MES em % ao mês (padrão 2.99, tabela Price)
const MAX_PARCELAS = Math.min(12, Math.max(1, Math.floor(Number(Deno.env.get('ASAAS_MAX_PARCELAS')) || 12)));
const SEM_JUROS = Math.min(MAX_PARCELAS, Math.max(1, Math.floor(Number(Deno.env.get('ASAAS_SEM_JUROS')) || 3)));
const JUROS = Math.max(0, Number(Deno.env.get('ASAAS_JUROS_MES') ?? 2.99) || 0) / 100;
const PARCELA_MIN = 5; // o Asaas não aceita parcela abaixo de R$ 5
// valor da parcela e total pago em n vezes (com juros só acima de SEM_JUROS)
const plano = (total: number, n: number) => {
  if (n <= SEM_JUROS || !JUROS) return { parcela: Math.floor((total / n) * 100) / 100, total, juros: false };
  const parcela = Math.ceil(((total * JUROS) / (1 - Math.pow(1 + JUROS, -n))) * 100) / 100;
  return { parcela, total: Math.round(parcela * n * 100) / 100, juros: true };
};
const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const TYPE: Record<string, string> = { PIX: 'pix', CREDIT_CARD: 'credito', DEBIT_CARD: 'debito' };

const asaas = async (path: string, init: RequestInit = {}) => {
  const r = await fetch((await base()) + path, { ...init, headers: { access_token: KEY, 'Content-Type': 'application/json', 'User-Agent': 'VS-Imports-Site', ...(init.headers || {}) } });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
};
// valor pago e líquido (o que cai na conta, sem a taxa do Asaas); no parcelado soma todas as parcelas
async function totais(p: { value: number; netValue?: number; installment?: string }) {
  let valor = Number(p.value), liquido = Number(p.netValue ?? p.value), parcelas = 1;
  if (p.installment) {
    const list = await asaas(`/payments?installment=${encodeURIComponent(p.installment)}&limit=50`);
    const d = list.ok ? list.data?.data : null;
    if (d?.length) {
      valor = d.reduce((t: number, x: { value: number }) => t + Number(x.value), 0);
      liquido = d.reduce((t: number, x: { netValue?: number; value: number }) => t + Number(x.netValue ?? x.value), 0);
      parcelas = d.length;
    }
  }
  return { valor, liquido: Math.round(liquido * 100) / 100, parcelas };
}
// grava o líquido e a taxa real (total do pedido − líquido): é ela que sai do lucro no painel
const liquidoUpd = (total: number, p: { billingType?: string }, t: { liquido: number; parcelas: number }) =>
  ({ asaas_net: t.liquido, card_fee: Math.round((total - t.liquido) * 100) / 100, installments: p.billingType === 'CREDIT_CARD' ? t.parcelas : null });
const erroAsaas = (d: { errors?: { description?: string }[] }) => String(d?.errors?.[0]?.description || '').slice(0, 200);
const cpfValido = (c: string) => {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +c[9] && dv(10) === +c[10];
};
// vencimento no fuso de Brasília: amanhã (Pix e cartão compensam na hora)
const amanha = () => new Date(Date.now() - 3 * 3600e3 + 24 * 3600e3).toISOString().slice(0, 10);
const so = (v: unknown, n: number) => String(v ?? '').replace(/\D/g, '').slice(0, n);
const r2 = (v: number) => Math.round(v * 100) / 100;
// valor que a cobrança tem de ter: no Pix, com o desconto do Pix
const devido = (o: { total: number; pix_discount?: number }, billingType?: string) =>
  r2(Number(o.total) - (billingType === 'PIX' ? Number(o.pix_discount || 0) : 0));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.check) { const b = KEY ? await base() : ''; return json({ online: !!KEY, conectado: CONECTADO, teste: b === SBX, parcelas: MAX_PARCELAS, sem_juros: SEM_JUROS, juros: JUROS * 100 }); }
    if (!KEY) return json({ error: 'asaas_sem_chave' }, 400);

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: who } = await admin.auth.getUser(jwt);
    const user = who?.user; if (!user) return json({ error: 'entre_na_conta' }, 401);

    const { data: o } = await admin.from('orders')
      .select('id, number, total, pix_discount, status, created_at, customer_name, customer_phone, customer_document, shipping_address, asaas_payment_id, order_items(name, qty)')
      .eq('id', String(body.order_id || '')).eq('user_id', user.id).maybeSingle();
    if (!o) return json({ error: 'pedido_nao_encontrado' }, 404);

    // a tela de pagamento pergunta de tempos em tempos: consulta o Asaas e, se já pagou, marca o pedido como pago
    if (body.consultar) {
      if (['pago', 'separado', 'entregue'].includes(o.status)) return json({ ok: true, pago: true });
      if (o.status !== 'pendente' || !o.asaas_payment_id) return json({ ok: true, pago: false });
      const c = await asaas(`/payments/${encodeURIComponent(o.asaas_payment_id)}`);
      if (!c.ok) return json({ ok: true, pago: false });
      const p = c.data;
      const t = await totais(p);
      const deve = devido(o, p.billingType);
      const pago = PAGO.includes(p.status) && t.valor + 0.01 >= deve;
      const upd: Record<string, unknown> = { asaas_status: p.status };
      if (pago) Object.assign(upd, { status: 'pago', paid_at: new Date().toISOString(), ...liquidoUpd(deve, p, t), ...(TYPE[p.billingType] ? { payment: TYPE[p.billingType] } : {}) });
      await admin.from('orders').update(upd).eq('id', o.id).eq('status', 'pendente');
      return json({ ok: true, pago, status: p.status });
    }

    if (o.status !== 'pendente') return json({ error: 'pedido_nao_pendente', status: o.status }, 400);
    const expira = new Date(new Date(o.created_at).getTime() + HOURS * 3600e3);
    if (expira < new Date(Date.now() + 10 * 60e3)) return json({ error: 'pedido_expirado' }, 400);

    const cartao = body.metodo === 'cartao';
    const billingType = cartao ? 'CREDIT_CARD' : 'PIX';
    // o Asaas não aceita cobrança abaixo de R$ 5 (o gatilho orders_pix_minimo já limita o desconto do Pix a esse piso)
    if (devido(o, billingType) < 5) return json({ error: 'valor_minimo' }, 400);
    const antiga = o.asaas_payment_id ? await asaas(`/payments/${encodeURIComponent(o.asaas_payment_id)}`) : null;
    if (antiga?.ok && PAGO.includes(antiga.data.status)) return json({ ok: true, status: antiga.data.status, pago: true });

    // Pix já gerado e ainda aberto (com o valor certo): devolve o mesmo QR Code (evita cobrança em dobro)
    if (!cartao && antiga?.ok && !antiga.data.deleted && antiga.data.status === 'PENDING' && antiga.data.billingType === 'PIX'
        && Math.abs(Number(antiga.data.value) - devido(o, 'PIX')) < 0.01) {
      const qr = await asaas(`/payments/${antiga.data.id}/pixQrCode`);
      if (qr.ok && qr.data.payload) return json({ ok: true, status: 'PENDING', pix: { img: qr.data.encodedImage, code: qr.data.payload, expira: qr.data.expirationDate } });
    }

    // cliente do Asaas (CPF obrigatório para cobrar)
    const cpf = so(body.cpf || o.customer_document, 11);
    if (!cpfValido(cpf)) return json({ error: 'cpf_invalido' }, 400);
    const { data: prof } = await admin.from('profiles').select('asaas_customer_id, full_name, phone').eq('id', user.id).maybeSingle();
    const phone = so(o.customer_phone || prof?.phone, 13).replace(/^55(?=\d{10,11}$)/, '');
    let customer = prof?.asaas_customer_id || '';
    if (customer) {
      const c = await asaas(`/customers/${encodeURIComponent(customer)}`);
      if (!c.ok || c.data.deleted || String(c.data.cpfCnpj || '') !== cpf) customer = '';
    }
    if (!customer) customer = (await asaas(`/customers?cpfCnpj=${cpf}&limit=1`)).data?.data?.[0]?.id || '';
    if (!customer) {
      const c = await asaas('/customers', { method: 'POST', body: JSON.stringify({
        name: String(o.customer_name || prof?.full_name || user.email).slice(0, 100), cpfCnpj: cpf, email: user.email,
        mobilePhone: phone || undefined, externalReference: user.id, notificationDisabled: true,
      }) });
      if (!c.ok || !c.data.id) { console.error('asaas cliente', c.status, JSON.stringify(c.data).slice(0, 400)); return json({ error: 'asaas_falhou', msg: erroAsaas(c.data) }, 502); }
      customer = c.data.id;
    }
    if (customer !== prof?.asaas_customer_id) await admin.from('profiles').update({ asaas_customer_id: customer }).eq('id', user.id);

    const total = devido(o, billingType);
    // Pix aberto com outro valor (pedido de antes do desconto do Pix): sai do ar antes do novo
    if (!cartao && antiga?.ok && !antiga.data.deleted && antiga.data.status === 'PENDING' && antiga.data.billingType === 'PIX') await asaas(`/payments/${antiga.data.id}`, { method: 'DELETE' });
    const cobranca: Record<string, unknown> = {
      customer, billingType, dueDate: amanha(), externalReference: o.id,
      description: `Pedido #${o.number} · VS Imports: ${o.order_items.map((i: { name: string; qty: number }) => `${i.qty}x ${i.name}`).join(', ')}`.slice(0, 500),
    };

    let pl = { parcela: total, total, juros: false }, nParc = 1;
    if (cartao) {
      const k = body.cartao || {};
      const numero = so(k.numero, 19), mes = so(k.mes, 2).padStart(2, '0'), ano = so(k.ano, 4), cvv = so(k.cvv, 4);
      const nome = String(k.nome || '').trim().slice(0, 100);
      if (!nome || numero.length < 13 || !+mes || +mes > 12 || ano.length < 2 || cvv.length < 3) return json({ error: 'cartao_incompleto' }, 400);
      const addr = (o.shipping_address || {}) as Record<string, unknown>;
      const cep = so(body.cep || addr.cep, 8), nEnd = String(body.numero_end || addr.number || '').trim().slice(0, 10);
      if (cep.length !== 8 || !nEnd) return json({ error: 'endereco_titular' }, 400);
      const parcelas = Math.min(MAX_PARCELAS, Math.max(1, Math.floor(Number(body.parcelas) || 1)));
      pl = plano(total, parcelas);
      if (parcelas > 1 && pl.parcela < PARCELA_MIN) return json({ error: 'parcela_minima' }, 400);
      // sem juros: o Asaas divide o total; com juros: manda o valor exato de cada parcela (total = parcela × n)
      if (parcelas === 1) cobranca.value = total;
      else if (pl.juros) Object.assign(cobranca, { installmentCount: parcelas, installmentValue: pl.parcela });
      else Object.assign(cobranca, { installmentCount: parcelas, totalValue: total });
      nParc = parcelas;
      cobranca.creditCard = { holderName: nome, number: numero, expiryMonth: mes, expiryYear: ano.length === 2 ? '20' + ano : ano, ccv: cvv };
      cobranca.creditCardHolderInfo = { name: nome, email: user.email, cpfCnpj: cpf, postalCode: cep, addressNumber: nEnd, mobilePhone: phone || undefined, phone: phone || undefined };
      cobranca.remoteIp = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || undefined;
      // um Pix aberto do mesmo pedido sai do ar antes de cobrar no cartão
      if (antiga?.ok && !antiga.data.deleted && antiga.data.status === 'PENDING') await asaas(`/payments/${antiga.data.id}`, { method: 'DELETE' });
    } else {
      cobranca.value = total;
    }

    const r = await asaas('/payments', { method: 'POST', body: JSON.stringify(cobranca) });
    if (!r.ok || !r.data.id) {
      // recusa do cartão ou dado inválido: devolve a explicação do Asaas (nunca o que foi digitado)
      console.error('asaas cobrança', billingType, r.status, erroAsaas(r.data));
      return json({ error: cartao ? 'cartao_recusado' : 'asaas_falhou', msg: erroAsaas(r.data) }, 402);
    }
    const p = r.data;
    const upd: Record<string, unknown> = { asaas_payment_id: p.id, asaas_installment_id: p.installment || null, asaas_status: p.status, asaas_invoice_url: p.invoiceUrl || null };
    if (cartao && PAGO.includes(p.status)) Object.assign(upd, { status: 'pago', payment: 'credito', paid_at: new Date().toISOString(), ...liquidoUpd(total, p, await totais(p)) });
    // parcelado com juros: anota no pedido quanto o cliente pagou no total (o pedido segue com o valor das peças)
    if (cartao && pl.juros) {
      const { data: cur } = await admin.from('orders').select('notes').eq('id', o.id).maybeSingle();
      upd.notes = [cur?.notes, `Cartão ${nParc}x de R$ ${pl.parcela.toFixed(2).replace('.', ',')} com juros (cliente pagou R$ ${pl.total.toFixed(2).replace('.', ',')})`].filter(Boolean).join(' · ');
    }
    await admin.from('orders').update(upd).eq('id', o.id).eq('status', 'pendente');

    if (cartao) return json({ ok: true, status: p.status, pago: PAGO.includes(p.status) });
    const qr = await asaas(`/payments/${p.id}/pixQrCode`);
    if (!qr.ok || !qr.data.payload) { console.error('asaas pix', qr.status, erroAsaas(qr.data)); return json({ error: 'asaas_falhou', msg: erroAsaas(qr.data) }, 502); }
    return json({ ok: true, status: p.status, pix: { img: qr.data.encodedImage, code: qr.data.payload, expira: qr.data.expirationDate } });
  } catch (e) {
    console.error(e);
    return json({ error: 'falha_pagamento' }, 500);
  }
});
