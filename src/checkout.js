// Página única de finalização: conta, entrega (endereço salvo), pagamento e
// resumo. O pedido é criado no banco (place_order), que confere preço,
// promoção, estoque, o cupom (PRIMEIRACOMPRA: só na primeira compra) e o desconto do Pix, e baixa o estoque na hora.
import { STORE, brl, img } from './data/products.js';
import { loadCatalog } from './data/catalog.js';
import { supabase, hasSupabase, friendly } from './lib/supabase.js';
import { initAuth, auth, openAuth } from './ui/auth.js';
import { bag } from './ui/bag.js';
import { listAddresses, formHTML, bindForm, addressLine } from './ui/addresses.js';
import { renderFooter } from './ui/footer.js';
import { initHeader } from './ui/header.js';
import { freeBarHTML } from './lib/shipping.js';
import { orderPdf, pdfName, downloadBlob, uploadPdf, waOrderLink } from './lib/orderPdf.js';
import { initTheme } from './ui/theme.js';
initTheme();

// Asaas (checkout transparente): liga sozinho quando a chave estiver salva no servidor (pagamento-criar { check }).
// O cliente paga sem sair do site: Pix com QR Code na tela ou cartão de crédito digitado no nosso cartão.
let PAY_ONLINE = false, MAX_PARC = 12, SEM_JUROS = 3, JUROS = 2.99, payCpf = '';
const RETURN_ID = new URLSearchParams(location.search).get('pedido');

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let curTotal = 0;
let catalog = [], coupon = null, pixPct = 0, addresses = [], addrId = null, ship = null, shipKey = '', shipOpts = [], quoteId = null;
const find = (id) => catalog.find((p) => p.id === id);
const delivery = () => document.querySelector('[name=delivery]:checked').value;
const pay = () => document.querySelector('[name=pay]:checked').value;
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
// desconto do Pix: sobre as peças já com o cupom (o frete não entra); igual ao banco (place_order).
// O Asaas não aceita Pix abaixo de R$ 5: o desconto para onde o total chega a R$ 5 (gatilho orders_pix_minimo).
const PIX_MIN = 5;
const pixOff = (sub, disc, ship = 0) => Math.min(r2((sub - disc) * pixPct / 100), Math.max(0, r2(sub - disc + ship - PIX_MIN)));
// valor do Pix de um pedido já criado: o total guarda o preço do cartão
const pixTotal = (o) => r2(+o.total - (o.pix_paid ? 0 : +o.pix_discount || 0));
const pctTxt = (v) => String(+v).replace('.', ',') + '%';

function step(n) { document.querySelectorAll('.co-steps li').forEach((li) => li.classList.toggle('on', +li.dataset.step <= n)); }

function renderConta() {
  const box = $('#conta');
  if (!auth.user) {
    box.innerHTML = `<p>Entre ou crie sua conta para finalizar. Na primeira compra, use o cupom <b>PRIMEIRACOMPRA</b> e ganhe 5% de desconto.</p>
      <div class="row"><button class="pill solid" type="button" data-co-login="criar">Criar conta</button><button class="pill" type="button" data-co-login="entrar">Já tenho conta</button></div>`;
  } else {
    const p = auth.profile || {};
    box.innerHTML = `<div class="who"><b>${esc(p.full_name || auth.user.email)}</b><span>${esc(auth.user.email)}${p.phone ? ' · ' + esc(p.phone) : ''}</span></div>
      ${p.phone ? '' : '<p class="co-warn">Sua conta não tem WhatsApp cadastrado: cadastre em Minha conta para usar o cupom de primeira compra.</p>'}`;
  }
}

async function renderAddr() {
  const box = $('#addr');
  box.hidden = delivery() !== 'entrega';
  if (box.hidden) return;
  if (!auth.user) { box.innerHTML = '<p class="small">Entre na sua conta para escolher o endereço.</p>'; return; }
  box.innerHTML = '<p class="small">Carregando seus endereços…</p>';
  try { addresses = await listAddresses(); } catch (err) { box.innerHTML = `<p class="co-warn">${friendly(err)}</p>`; return; }
  if (!addresses.some((a) => a.id === addrId)) addrId = addresses[0]?.id ?? null;
  const showForm = (a = {}) => {
    box.innerHTML = `<h3>${a.id ? 'Editar endereço' : 'Novo endereço de entrega'}</h3>${formHTML(a)}`;
    bindForm(box.querySelector('form'), { id: a.id || null, onSaved: (s) => { addrId = s.id; renderAddr(); refresh(); }, onCancel: () => renderAddr() });
    box.querySelector('input').focus();
  };
  if (!addresses.length) { showForm({ recipient: auth.profile?.full_name || '', is_default: true }); return; }
  box.innerHTML = `<ul class="addr-pick">${addresses.map((a) => `<li><label class="opt"><input type="radio" name="addr" value="${a.id}"${a.id === addrId ? ' checked' : ''}>
      <span><b>${esc(a.label)}${a.is_default ? ' <em class="tag">Principal</em>' : ''}</b><small>${esc(a.recipient)}<br>${addressLine(a)}</small></span></label>
      <button class="link" type="button" data-edit="${a.id}">Editar</button></li>`).join('')}</ul>
    <button class="link add" type="button" data-new-addr>+ Adicionar outro endereço</button>`;
  box.querySelectorAll('[name=addr]').forEach((r) => r.addEventListener('change', () => { addrId = +r.value; refresh(); }));
  box.querySelector('[data-new-addr]').onclick = () => showForm({ recipient: auth.profile?.full_name || '' });
  box.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => showForm(addresses.find((a) => a.id === +b.dataset.edit))));
}

function renderPay() {
  const pickup = delivery() === 'retirada';
  const naLoja = document.querySelector('[data-only-pickup]');
  naLoja.hidden = !pickup;
  if (!pickup && pay() === 'Na loja') document.querySelector('[name=pay][value=Pix]').checked = true;
  const card = pay() === 'Cartão', online = PAY_ONLINE && pay() !== 'Na loja';
  const slot = $('#card-slot');
  if (slot.dataset.mode !== String(PAY_ONLINE)) { slot.dataset.mode = String(PAY_ONLINE); slot.innerHTML = cardHTML(PAY_ONLINE); bindCard(slot); }
  slot.hidden = !card;
  slot.querySelector('.cf-addr')?.toggleAttribute('hidden', delivery() === 'entrega');
  // CPF de quem paga: na entrega o da transportadora serve para o Pix; no cartão é o do titular
  document.querySelector('[name=pay][value=Cartão] + span small').textContent = PAY_ONLINE ? parcLabel() : 'Em até 3x sem juros';
  document.querySelector('[name=pay][value=Pix] + span small').innerHTML = pixPct > 0 ? `Aprovação na hora · <b class="gold-t">${pctTxt(pixPct)} OFF</b>` : 'Aprovação na hora';
  $('#pcpf-f').hidden = !online || (!card && delivery() === 'entrega');
  $('#pcpf-f span').textContent = card ? 'CPF do titular do cartão' : 'CPF de quem paga';
  $('#pay-note').innerHTML = online ? (card ? 'O pagamento é aprovado na hora e seus dados de cartão vão criptografados direto para o Asaas.'
      : 'Ao confirmar, o QR Code do Pix aparece aqui mesmo: é só pagar no app do banco.')
    : pay() === 'Na loja' ? 'Separamos suas peças e você paga quando vier buscar.'
    : `Ao confirmar, suas peças ficam <b>reservadas por 48 horas</b> e enviamos o ${pay() === 'Pix' ? 'Pix' : 'link de pagamento seguro do cartão'} pelo WhatsApp.`;
  document.querySelector('.trust-t').lastChild.textContent = PAY_ONLINE ? 'Pagamento protegido pelo Asaas' : 'Compra segura';
}

function renderSummary() {
  const list = bag.items.filter((i) => find(i.id));
  $('#items').innerHTML = list.length ? list.map((i) => {
    const p = find(i.id);
    const pic = p.thumbs?.[0] || p.photos?.[0] || img(p.id, i.ci ? 'card-' + i.ci : 'card');
    return `<li><span class="ph"><img src="${pic}" alt="" width="64" height="64"><i>${i.qty}</i></span>
      <span class="nm"><b>${esc(p.name)}</b><small>${esc([i.color, i.size].filter(Boolean).join(' · '))}</small></span>
      <span class="pr">${p.compareAt ? `<s>${brl(p.compareAt * i.qty)}</s>` : ''}${brl(p.finalPrice * i.qty)}</span></li>`;
  }).join('') : `<li class="empty">Sua sacola está vazia. <a href="produtos.html">Ver o catálogo</a></li>`;
  const sub = list.reduce((s, i) => s + find(i.id).finalPrice * i.qty, 0);
  const disc = coupon ? r2(sub * coupon.percent / 100) : 0;
  const isPix = pay() === 'Pix';
  // frete oficial vem do banco pelo CEP do endereço escolhido
  const a = delivery() === 'entrega' ? addresses.find((x) => x.id === addrId) : null;
  const key = a ? `${a.cep}|${sub}|${list.map((i) => `${i.id}:${i.qty}`).join(',')}` : '';
  $('#ship-pick').hidden = !a;
  if (a && shipKey !== key) {
    shipKey = key; ship = null; shipOpts = []; quoteId = null; $('#ship-opts').innerHTML = '<li class="small">Calculando o frete…</li>';
    // cotação no servidor (SuperFrete ou tabela da loja); o pedido usa o id da cotação
    supabase.functions.invoke('frete-cotar', { body: { cep: a.cep, items: list.map((i) => ({ id: i.id, qty: i.qty })) } }).then(({ data, error }) => {
      if (shipKey !== key) return;
      if (error || !data?.options?.length) { ship = { price: 0, days: null, err: true }; $('#ship-opts').innerHTML = '<li class="co-warn">Não deu para calcular o frete agora: combinamos pelo WhatsApp.</li>'; renderSummary(); return; }
      shipOpts = data.options; quoteId = shipOpts[0].id;
      $('#ship-opts').innerHTML = shipOpts.map((o, k) => `<li><label class="opt"><input type="radio" name="shipopt" value="${o.id}"${k ? '' : ' checked'}>
        <span><b>${esc(o.name)}${o.company && o.source === 'superfrete' ? ` <small>· ${esc(o.company)}</small>` : ''}</b><small>${o.days ? `até ${o.days} dias úteis` : 'prazo combinado no WhatsApp'}</small></span>
        <strong class="sp">${o.price ? brl(o.price) : '<em class="free">grátis</em>'}</strong></label></li>`).join('');
      ship = { price: shipOpts[0].price, days: shipOpts[0].days ? `até ${shipOpts[0].days} dias úteis` : '', free: data.free };
      renderSummary(); refresh();
    });
  }
  const shipVal = a && ship ? +ship.price : 0;
  const pix = isPix && list.length ? pixOff(sub, disc, shipVal) : 0;
  const shipTxt = delivery() !== 'entrega' ? 'grátis' : !a ? 'informe o endereço' : !ship ? 'calculando…' : ship.err ? 'a combinar' : ship.free || !shipVal ? '<b class="free">grátis</b>' : brl(shipVal);
  freeBarHTML(list.length ? sub : 0).then((h) => { $('#free').innerHTML = delivery() === 'entrega' ? h : ''; });
  $('#tot').innerHTML = `<div><dt>Subtotal</dt><dd>${brl(sub)}</dd></div>
    ${coupon ? `<div class="gold"><dt>Cupom ${esc(coupon.code)} (−${pctTxt(coupon.percent)})</dt><dd>−${brl(disc)}</dd></div>` : ''}
    ${pix ? `<div class="gold"><dt>Pagando no Pix (−${pctTxt(pixPct)})</dt><dd>−${brl(pix)}</dd></div>` : ''}
    <div><dt>${delivery() === 'entrega' ? `Frete${a && ship?.days ? ` <small>· ${esc(ship.days)}</small>` : ''}` : 'Retirada na loja'}</dt><dd>${shipTxt}</dd></div>
    <div class="t"><dt>Total${isPix && pix ? ' no Pix' : ''}</dt><dd>${brl(r2(sub - disc - pix + shipVal))}</dd></div>
    ${!isPix && pixPct > 0 && list.length ? `<div class="hint"><dt>No Pix sai ${brl(r2(sub - disc - pixOff(sub, disc, shipVal) + shipVal))} (${pctTxt(pixPct)} OFF)</dt><dd></dd></div>` : ''}`;
  renderCoupon(list.length > 0);
  curTotal = r2(sub - disc + shipVal);
  setParcelas($('#card-slot'), curTotal, refresh);
  return list;
}

// cupom: confere no banco (coupon_check) só para mostrar; quem vale é o place_order
function renderCoupon(show) {
  const box = $('#cupom'); if (!box) return;
  box.hidden = !show;
  const key = !auth.user ? 'anon' : coupon ? 'on:' + coupon.code : 'off';
  if (box.dataset.k === key) return;
  box.dataset.k = key;
  if (!auth.user) { box.innerHTML = '<p class="cp-hint">Tem cupom? <button class="link" type="button" data-co-login="criar">Entre ou crie sua conta</button> para usar. Primeira compra: <b>PRIMEIRACOMPRA</b>.</p>'; return; }
  if (coupon) {
    box.innerHTML = `<p class="cp-on"><span>Cupom <b>${esc(coupon.code)}</b> aplicado</span><button class="link" type="button" id="cp-off">Remover</button></p>`;
    $('#cp-off').onclick = () => { coupon = null; refresh(); };
    return;
  }
  box.innerHTML = `<form class="cp-form" id="cp-form" novalidate><label class="lf"><input id="cp-code" maxlength="30" placeholder=" " autocomplete="off" autocapitalize="characters" spellcheck="false"><span>Cupom de desconto</span></label>
    <button class="pill" type="submit">Aplicar</button></form><p class="cp-msg" id="cp-msg" role="status" aria-live="polite"></p>`;
  $('#cp-form').onsubmit = async (e) => {
    e.preventDefault();
    const code = $('#cp-code').value.trim(), m = $('#cp-msg'), btn = e.target.querySelector('button');
    if (!code) { m.textContent = 'Digite o código do cupom.'; $('#cp-code').focus(); return; }
    btn.disabled = true; m.textContent = 'Conferindo o cupom…';
    const { data, error } = await supabase.rpc('coupon_check', { p_code: code });
    btn.disabled = false;
    const c = Array.isArray(data) ? data[0] : data;
    if (error || !c) { m.textContent = error ? friendly(error) : 'Cupom inválido ou expirado.'; return; }
    coupon = { code: c.code, percent: +c.percent }; refresh();
  };
}

function refresh() {
  renderPay();
  const list = renderSummary();
  const go = $('#go');
  const needAddr = delivery() === 'entrega' && !addrId;
  go.disabled = !list.length || (auth.user && needAddr);
  go.textContent = !auth.user ? 'Entrar para finalizar' : needAddr ? 'Cadastre o endereço de entrega' : !PAY_ONLINE || pay() === 'Na loja' ? 'Confirmar pedido' : pay() === 'Pix' ? 'Confirmar e gerar o Pix' : `Pagar ${brl(totalEscolhido($('#card-slot'), curTotal))}`;
  step(!auth.user ? 1 : needAddr ? 2 : 3);
}

document.addEventListener('change', (e) => {
  if (e.target.name !== 'shipopt') return;
  const o = shipOpts.find((x) => x.id === e.target.value); if (!o) return;
  quoteId = o.id; ship = { price: o.price, days: o.days ? `até ${o.days} dias úteis` : '', free: !o.price }; refresh();
});
const cpfDigits = () => $('#cpf').value.replace(/\D/g, '');
function cpfOk(c) {
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +c[9] && dv(10) === +c[10];
}
const cpfFmt = (v) => String(v || '').replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
document.addEventListener('input', (e) => { if (['cpf', 'pcpf', 'ps-cpf', 'pix-cpf'].includes(e.target.id)) e.target.value = cpfFmt(e.target.value); });

async function submit() {
  const msg = $('#msg'), go = $('#go');
  if (!hasSupabase) { msg.textContent = 'Finalização indisponível no momento.'; return; }
  if (!auth.user) { openAuth('criar', { reason: 'Crie sua conta para finalizar. Na primeira compra, use o cupom <b>PRIMEIRACOMPRA</b> e ganhe 5% de desconto.' }); return; }
  const items = bag.items.filter((i) => find(i.id));
  const del = delivery();
  if (del === 'entrega' && !cpfOk(cpfDigits())) { msg.textContent = 'Digite um CPF válido de quem vai receber (a transportadora exige).'; $('#cpf').focus(); return; }
  const online = PAY_ONLINE && pay() !== 'Na loja', isCard = pay() === 'Cartão';
  let cardData = null;
  if (online) {
    const cpf = !$('#pcpf-f').hidden ? $('#pcpf').value.replace(/\D/g, '') : cpfDigits();
    if (!cpfOk(cpf)) { msg.textContent = isCard ? 'Digite um CPF válido do titular do cartão.' : 'Digite um CPF válido de quem vai pagar.'; ($('#pcpf-f').hidden ? $('#cpf') : $('#pcpf')).focus(); return; }
    payCpf = cpf;
    if (isCard) { cardData = readCard($('#card-slot'), del === 'entrega'); if (cardData.err) { msg.textContent = cardData.err; cardData.el?.focus(); return; } }
  }
  go.disabled = true; msg.textContent = 'Reservando suas peças…';
  const notes = [`Pagamento: ${pay()}`, $('#notes').value.trim()].filter(Boolean).join(' · ');
  const { data: o, error } = await supabase.rpc('place_order', {
    items: items.map((i) => ({ id: i.id, qty: i.qty, color: i.color, size: i.size })),
    p_delivery: del, p_notes: notes, p_address_id: del === 'entrega' ? addrId : null,
    p_quote_id: del === 'entrega' ? quoteId : null, p_document: del === 'entrega' ? cpfDigits() : null,
    p_coupon: coupon?.code || null, p_payment: { Pix: 'pix', Cartão: 'credito' }[pay()] || null,
  });
  if (error) {
    // cupom recusado na hora de fechar (já usado, sem WhatsApp...): tira o cupom e mostra o total certo
    if (/cupom_/.test(error.message || '')) coupon = null;
    msg.textContent = friendly(error); go.disabled = false; catalog = await loadCatalog({ fresh: true }); refresh(); return; }
  // pagamento online (Asaas, sem sair do site): Pix com QR Code na tela ou cartão aprovado na hora
  if (online) {
    bag.clear();
    history.replaceState(null, '', `?pedido=${o.id}`); // recarregar a página volta para o pagamento deste pedido
    if (!isCard) { payScreen(o, { metodo: 'pix' }); return; }
    msg.textContent = 'Aprovando o pagamento no cartão…';
    const r = await callPay({ order_id: o.id, metodo: 'cartao', cpf: payCpf, ...cardData });
    if (r.pago) { showPaid(o); return; }
    // recusado: o pedido continua reservado e o cliente tenta de novo ou paga no Pix; em análise: aguarda
    payScreen(o, { metodo: 'cartao', msg: r.ok ? '' : payErr(r) });
    if (r.ok) payMsg('Pagamento em análise pelo Asaas. Assim que for aprovado, esta tela muda sozinha.', 'info');
    return;
  }
  const a = del === 'entrega' ? addresses.find((x) => x.id === addrId) : null;
  const lines = items.map((i) => `• ${i.qty}x ${find(i.id)?.name} (${[i.color, i.size].filter(Boolean).join(', ')})`);
  const text = [`Olá, VS Imports! Fiz o pedido #${o.number} pelo site:`, ...lines,
    `Total: ${brl(+o.total)}${+o.discount ? ` (com ${brl(+o.discount)} de desconto${o.coupon_code ? `, cupom ${o.coupon_code}` : ''})` : ''}`,
    pay() === 'Pix' && +o.pix_discount ? `No Pix: ${brl(pixTotal(o))}` : null, `Pagamento: ${pay()}`,
    a ? `Entrega: ${a.street}, ${a.number}${a.complement ? ' ' + a.complement : ''} - ${a.district}, ${a.city}/${a.state}, CEP ${a.cep}` : 'Vou retirar na loja.'].filter(Boolean).join('\n');
  const pdfItems = items.map((i) => { const p = find(i.id); return { name: p.name, color: i.color, size: i.size, qty: i.qty, unit_price: p.finalPrice, photo: p.photos?.[0] || new URL(img(p.id, i.ci ? 'card-' + i.ci : 'card'), location.href).href }; });
  const pdf = orderPdf(o, pdfItems); // gera em segundo plano
  const link = pdf.then((b) => uploadPdf(supabase, b, o)); // e já guarda para o link do WhatsApp
  bag.clear();
  step(4);
  $('#co').hidden = true;
  const done = $('#done'); done.hidden = false;
  done.innerHTML = `<img src="${import.meta.env.BASE_URL}brand/vs-logo.svg" alt="" width="120" height="120">
    <p class="eyebrow">Pedido confirmado</p><h1>Pedido #${o.number}</h1>
    <p>Total <b>${brl(+o.total)}</b>${pay() === 'Pix' && +o.pix_discount ? ` (no Pix: <b>${brl(pixTotal(o))}</b>)` : ''}${+o.discount ? `, você economizou ${brl(+o.discount)}` : ''}. Suas peças estão reservadas por 48 horas.</p>
    <p>${del === 'entrega' ? `${+o.shipping ? `Frete ${brl(+o.shipping)} já incluído no total.` : 'Frete grátis!'} Envie o pedido abaixo para combinarmos o pagamento.` : 'Envie a mensagem abaixo e combine o horário da retirada.'}</p>
    <div class="done-act">
      <a class="pill solid lg" id="pdf-wa" href="https://wa.me/${STORE.whatsapp}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener" aria-disabled="true"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm4.5 12.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.4.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z"/></svg><span>Preparando o PDF…</span></a>
      <button class="link" type="button" id="pdf-dl">Baixar o PDF do pedido</button>
    </div>
    <p class="small" id="pdf-msg" role="status" aria-live="polite"></p>
    <p class="small">Acompanhe em <b>Minha conta → Meus pedidos</b>. <a href="${STORE.vipGroup}" target="_blank" rel="noopener">Entre no grupo VIP</a> e receba as próximas ofertas antes de todo mundo.</p>`;
  document.body.classList.add('co-finished');
  const pm = $('#pdf-msg'), wa = $('#pdf-wa');
  link.then((url) => { wa.href = waOrderLink(o, url); wa.querySelector('span').textContent = 'Enviar pedido + PDF no WhatsApp'; })
    .catch(() => { wa.querySelector('span').textContent = 'Enviar pedido no WhatsApp'; }) // sem PDF: vai a mensagem com os itens
    .finally(() => wa.removeAttribute('aria-disabled'));
  wa.addEventListener('click', (e) => { if (wa.hasAttribute('aria-disabled')) { e.preventDefault(); pm.textContent = 'Só um instante, o PDF está ficando pronto…'; } });
  $('#pdf-dl').onclick = async () => { try { downloadBlob(await pdf, pdfName(o)); } catch { pm.textContent = 'Não foi possível gerar o PDF.'; } };
  scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- cartão (nosso cartão preto, que acompanha o que o cliente digita) ----------
const BRANDS = [[/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/, 'ELO'], [/^(606282|3841)/, 'HIPERCARD'],
  [/^3[47]/, 'AMEX'], [/^4/, 'VISA'], [/^(5[1-5]|2[2-7])/, 'MASTERCARD']];
const brandOf = (n) => (BRANDS.find(([re]) => re.test(n)) || [, ''])[1];
const luhn = (n) => { let s = 0; for (let i = 0; i < n.length; i++) { let d = +n[n.length - 1 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } s += d; } return n.length >= 13 && s % 10 === 0; };
function cardHTML(fields) {
  return `<div class="black-card" aria-hidden="true">
      <div class="bc-top"><img src="/brand/vs-icon.svg" alt="" width="38" height="38"><span class="bc-brand"></span><span class="chip"></span></div>
      <div class="bc-num">••••  ••••  ••••  ••••</div>
      <div class="bc-foot"><span class="bc-name">NOME NO CARTÃO</span><span class="bc-exp">MM/AA</span></div>
    </div>${fields ? `<div class="card-form">
      <label class="lf cf-wide"><input name="cc-number" inputmode="numeric" autocomplete="cc-number" maxlength="23" placeholder=" "><span>Número do cartão</span></label>
      <label class="lf cf-wide"><input name="cc-name" autocomplete="cc-name" maxlength="60" placeholder=" " autocapitalize="characters"><span>Nome impresso no cartão</span></label>
      <label class="lf"><input name="cc-exp" inputmode="numeric" autocomplete="cc-exp" maxlength="5" placeholder=" "><span>Validade (MM/AA)</span></label>
      <label class="lf"><input name="cc-cvv" inputmode="numeric" autocomplete="cc-csc" maxlength="4" placeholder=" "><span>CVV</span></label>
      <label class="lf sel cf-wide"><select name="cc-parc"></select><span>Parcelas</span></label>
      <div class="cf-addr cf-wide">
        <label class="lf"><input name="cc-cep" inputmode="numeric" maxlength="9" placeholder=" " autocomplete="postal-code"><span>CEP do titular</span></label>
        <label class="lf"><input name="cc-numend" maxlength="10" placeholder=" "><span>Nº do endereço</span></label>
      </div>
    </div>` : ''}`;
}
function bindCard(root) {
  const f = (n) => root.querySelector(`[name=${n}]`);
  if (!f('cc-number')) return;
  const paint = () => {
    const n = f('cc-number').value.replace(/\D/g, '');
    root.querySelector('.bc-num').textContent = (n + '•'.repeat(Math.max(0, 16 - n.length))).replace(/(.{4})(?=.)/g, '$1  ');
    root.querySelector('.bc-brand').textContent = brandOf(n);
    root.querySelector('.bc-name').textContent = f('cc-name').value.trim().toUpperCase() || 'NOME NO CARTÃO';
    root.querySelector('.bc-exp').textContent = f('cc-exp').value || 'MM/AA';
  };
  f('cc-number').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 '); paint(); });
  f('cc-name').addEventListener('input', paint);
  f('cc-exp').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4).replace(/^(\d{2})(\d)/, '$1/$2'); paint(); });
  f('cc-cvv').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });
  f('cc-cep').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2'); });
}
// parcelas: até SEM_JUROS sem juros; acima, com juros de JUROS% ao mês (tabela Price), igual ao servidor.
// O valor cobrado é sempre calculado no servidor; aqui é só para mostrar.
function plano(total, n) {
  const i = JUROS / 100;
  if (n <= SEM_JUROS || !i) return { parcela: Math.round((total / n) * 100) / 100, total, juros: false };
  const parcela = Math.ceil(((total * i) / (1 - Math.pow(1 + i, -n))) * 100) / 100;
  return { parcela, total: Math.round(parcela * n * 100) / 100, juros: true };
}
const parcLabel = () => SEM_JUROS >= MAX_PARC ? `Em até ${MAX_PARC}x sem juros` : `Até ${MAX_PARC}x · ${SEM_JUROS}x sem juros`;
// total que o cliente vai pagar com a parcela escolhida (para o botão "Pagar R$ …")
function totalEscolhido(root, total) { const n = +root?.querySelector('[name=cc-parc]')?.value || 1; return plano(total, n).total; }
function setParcelas(root, total, onChange) {
  const sel = root?.querySelector('[name=cc-parc]'); if (!sel || !total) return;
  const cur = +sel.value || 1;
  sel.innerHTML = Array.from({ length: MAX_PARC }, (_, k) => k + 1).map((n) => [n, plano(total, n)]).filter(([n, p]) => n === 1 || p.parcela >= 5)
    .map(([n, p]) => `<option value="${n}"${n === cur ? ' selected' : ''}>${n === 1 ? `À vista · ${brl(total)}`
      : p.juros ? `${n}x de ${brl(p.parcela)} · total ${brl(p.total)}` : `${n}x de ${brl(p.parcela)} sem juros`}</option>`).join('');
  if (onChange) sel.onchange = onChange;
}
function readCard(root, temEndereco) {
  const f = (n) => root.querySelector(`[name=${n}]`);
  const numero = f('cc-number').value.replace(/\D/g, ''), nome = f('cc-name').value.trim();
  const [mes, ano] = f('cc-exp').value.split('/'), cvv = f('cc-cvv').value;
  if (!luhn(numero)) return { err: 'Confira o número do cartão.', el: f('cc-number') };
  if (nome.length < 3) return { err: 'Digite o nome como está impresso no cartão.', el: f('cc-name') };
  const fim = new Date(2000 + +ano, +mes, 1);
  if (!(+mes >= 1 && +mes <= 12) || !ano || ano.length !== 2 || fim <= new Date()) return { err: 'Confira a validade do cartão (MM/AA).', el: f('cc-exp') };
  if (cvv.length < 3) return { err: 'Digite o código de segurança (CVV).', el: f('cc-cvv') };
  const out = { cartao: { nome, numero, mes, ano, cvv }, parcelas: +f('cc-parc').value || 1 };
  if (!temEndereco) {
    out.cep = f('cc-cep').value.replace(/\D/g, ''); out.numero_end = f('cc-numend').value.trim();
    if (out.cep.length !== 8) return { err: 'Digite o CEP do titular do cartão.', el: f('cc-cep') };
    if (!out.numero_end) return { err: 'Digite o número do endereço do titular.', el: f('cc-numend') };
  }
  return out;
}

// ---------- chamada ao servidor (Edge Function pagamento-criar) ----------
const PAY_ERR = {
  cpf_invalido: 'Confira o CPF.', parcela_minima: 'Escolha menos parcelas (o mínimo é R$ 5 por parcela).', cartao_incompleto: 'Confira os dados do cartão.', endereco_titular: 'Informe o CEP e o número do endereço do titular do cartão.',
  pedido_expirado: 'A reserva deste pedido acabou. Fale com a gente no WhatsApp.', pedido_nao_pendente: 'Este pedido já foi pago ou encerrado.', entre_na_conta: 'Entre na sua conta para pagar.',
  valor_minimo: 'O pagamento online começa em R$ 5. Para valores menores, fale com a gente no WhatsApp.',
};
async function callPay(body) {
  const { data, error } = await supabase.functions.invoke('pagamento-criar', { body });
  if (!error) return data || {};
  let d = {}; try { d = await error.context.json(); } catch { /* sem corpo */ }
  return { error: d.error || 'falha', msg: d.msg };
}
const payErr = (r) => r.error === 'cartao_recusado' ? `Cartão não aprovado${r.msg ? ` (${r.msg})` : ''}. Confira os dados, tente outro cartão ou pague no Pix.`
  : PAY_ERR[r.error] || r.msg || 'Não foi possível processar o pagamento agora. Tente de novo ou fale com a gente no WhatsApp.';
const waLink = (o) => `https://wa.me/${STORE.whatsapp}?text=${encodeURIComponent(`Olá, VS Imports! Sobre o pedido #${o.number}.`)}`;

// ---------- tela de pagamento do pedido (logo depois de reservar, ou ao voltar em ?pedido=<id>) ----------
const ICON = {
  pix: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2.6c.6 0 1.2.2 1.6.7l3 3h-.9c-.8 0-1.5.3-2.1.9L12 8.8l-1.6-1.6c-.6-.6-1.3-.9-2.1-.9h-.9l3-3c.4-.5 1-.7 1.6-.7ZM5.4 7.7h2.9c.4 0 .7.1 1 .4l2.1 2.1c.3.3.8.3 1.1 0l2.1-2.1c.3-.3.6-.4 1-.4h2.9l2.2 2.2c.9.9.9 2.3 0 3.2l-2.2 2.2h-2.9c-.4 0-.7-.1-1-.4l-2.1-2.1a.8.8 0 0 0-1.1 0l-2.1 2.1c-.3.3-.6.4-1 .4H5.4l-2.2-2.2a2.3 2.3 0 0 1 0-3.2Zm2 10h.9c.8 0 1.5-.3 2.1-.9l1.6-1.6 1.6 1.6c.6.6 1.3.9 2.1.9h.9l-3 3a2.3 2.3 0 0 1-3.2 0Z"/></svg>',
  card: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M2.5 9.5h19M6 15h4" stroke="currentColor" stroke-width="1.6"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
// mensagem da tela de pagamento: erro (alerta) ou informação
const payMsg = (t, kind = 'err') => { const m = $('#ps-msg'); if (!m) return; m.textContent = t || ''; m.dataset.kind = kind; };
const reservaAte = (o) => o.created_at ? new Date(new Date(o.created_at).getTime() + 48 * 3600e3).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às') : '';

let payToken = 0;
function payScreen(o, opt = {}) {
  const token = ++payToken;
  $('#co').hidden = true; step(4); document.body.classList.add('co-finished');
  const done = $('#done'); done.hidden = false; done.classList.add('pay-mode');
  if (!payCpf && o.customer_document) payCpf = o.customer_document;
  const tab = opt.metodo === 'cartao' ? 'cartao' : 'pix', ate = reservaAte(o);
  const vPix = pixTotal(o), temPix = vPix < +o.total;
  const totalTab = (t) => t === 'pix' ? vPix : +o.total;
  done.innerHTML = `<div class="pay-panel">
    <header class="pay-head">
      <div><p class="eyebrow">Pedido #${o.number}</p><h1>Pagamento</h1></div>
      <div class="pay-total"><small id="ps-tlab">${tab === 'pix' && temPix ? 'Total no Pix' : 'Total'}</small><strong id="ps-tot">${brl(totalTab(tab))}</strong></div>
    </header>
    <p class="pay-res">${ICON.lock}<span>Peças reservadas para você${ate ? ` até <b>${ate}</b>` : ' por 48 horas'}.</span></p>
    <div class="pay-tabs" role="tablist" aria-label="Forma de pagamento">
      <button type="button" role="tab" data-tab="pix" aria-selected="${tab === 'pix'}">${ICON.pix}<span>Pix</span><em>${temPix ? `${brl(vPix)} · com desconto` : 'aprovação na hora'}</em></button>
      <button type="button" role="tab" data-tab="cartao" aria-selected="${tab === 'cartao'}">${ICON.card}<span>Cartão de crédito</span><em>${parcLabel()}</em></button></div>
    <div class="pay-pane" data-pane="pix"${tab === 'pix' ? '' : ' hidden'}><div class="pix-box" id="pix-box"></div></div>
    <div class="pay-pane" data-pane="cartao"${tab === 'cartao' ? '' : ' hidden'}>
      ${cardHTML(true)}
      <label class="lf ps-cpf"><input id="ps-cpf" inputmode="numeric" maxlength="14" placeholder=" " value="${esc(cpfFmt(payCpf))}"><span>CPF do titular do cartão</span></label>
      <button class="pill solid lg block pay-btn" type="button" id="ps-pay">${ICON.lock}<span>Pagar ${brl(+o.total)}</span></button></div>
    <p class="pay-msg" id="ps-msg" role="status" aria-live="polite"></p>
    <footer class="pay-foot"><p class="pf-sec">${ICON.lock}<span>Pagamento processado pelo <b>Asaas</b>, instituição autorizada pelo Banco Central.</span></p>
      <a href="${waLink(o)}" target="_blank" rel="noopener">Dúvidas? Fale com a gente no WhatsApp</a></footer>
  </div>`;
  if (opt.msg) payMsg(opt.msg);
  const pane = done.querySelector('[data-pane=cartao]');
  const btnTxt = () => { $('#ps-pay span').textContent = `Pagar ${brl(totalEscolhido(pane, +o.total))}`; };
  bindCard(pane); setParcelas(pane, +o.total, btnTxt);
  pane.querySelector('.cf-addr').hidden = o.delivery === 'entrega';
  const pixGen = () => genPix(o, token);
  done.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => {
    done.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === b));
    done.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== b.dataset.tab));
    payMsg('');
    $('#ps-tot').textContent = brl(totalTab(b.dataset.tab));
    $('#ps-tlab').textContent = b.dataset.tab === 'pix' && temPix ? 'Total no Pix' : 'Total';
    if (b.dataset.tab === 'cartao' && !$('#ps-cpf').value && payCpf) $('#ps-cpf').value = cpfFmt(payCpf);
    if (b.dataset.tab === 'pix' && !$('#pix-box').dataset.ok) pixGen();
  }));
  $('#ps-pay').onclick = async (e) => {
    const btn = e.currentTarget, cpf = $('#ps-cpf').value.replace(/\D/g, '');
    if (!cpfOk(cpf)) { payMsg('Digite um CPF válido do titular do cartão.'); $('#ps-cpf').focus(); return; }
    const c = readCard(pane, o.delivery === 'entrega'); if (c.err) { payMsg(c.err); c.el?.focus(); return; }
    payCpf = cpf; btn.disabled = true; btn.classList.add('busy'); payMsg('Aprovando o pagamento no cartão…', 'info');
    const r = await callPay({ order_id: o.id, metodo: 'cartao', cpf, ...c });
    if (r.pago) { showPaid(o); return; }
    btn.disabled = false; btn.classList.remove('busy');
    pane.querySelector('[name=cc-cvv]').value = '';
    if (r.ok) payMsg('Pagamento em análise pelo Asaas. Assim que for aprovado, esta tela muda sozinha.', 'info');
    else payMsg(payErr(r));
  };
  if (tab === 'pix') pixGen();
  watchPaid(o, token);
  scrollTo({ top: 0, behavior: 'smooth' });
}
async function genPix(o, token) {
  const box = $('#pix-box');
  if (!cpfOk(payCpf)) {
    box.innerHTML = `<p class="pix-lead">Para gerar o Pix, informe o CPF de quem vai pagar.</p>
      <label class="lf"><input id="pix-cpf" inputmode="numeric" maxlength="14" placeholder=" "><span>CPF de quem paga</span></label>
      <button class="pill solid lg block" type="button" id="pix-go">${ICON.pix}<span>Gerar o Pix</span></button>`;
    $('#pix-go').onclick = () => { const c = $('#pix-cpf').value.replace(/\D/g, ''); if (!cpfOk(c)) { payMsg('Digite um CPF válido.'); $('#pix-cpf').focus(); return; } payCpf = c; payMsg(''); genPix(o, token); };
    return;
  }
  box.innerHTML = '<div class="pix-load"><span class="spin"></span>Gerando o Pix…</div>';
  const r = await callPay({ order_id: o.id, metodo: 'pix', cpf: payCpf });
  if (token !== payToken) return;
  if (r.pago) { showPaid(o); return; }
  if (!r.pix) { box.innerHTML = `<button class="pill lg block" type="button" id="pix-again">Tentar de novo</button>`; payMsg(payErr(r)); $('#pix-again').onclick = () => { payMsg(''); genPix(o, token); }; return; }
  box.dataset.ok = '1';
  box.innerHTML = `<div class="pix-grid">
      <div class="pix-qr-wrap"><img class="pix-qr" src="data:image/png;base64,${r.pix.img}" alt="QR Code do Pix" width="200" height="200"></div>
      <ol class="pix-steps">
        <li><span><b>Abra o app do seu banco</b> e escolha pagar com Pix.</span></li>
        <li class="pix-desk"><span><b>Aponte a câmera</b> para o QR Code ao lado.</span></li>
        <li class="pix-mob"><span><b>Toque em copiar</b> e cole em “Pix copia e cola”.</span></li>
        <li><span><b>Pronto:</b> a confirmação aparece aqui sozinha.</span></li>
      </ol>
    </div>
    <div class="pix-copy-row"><input class="pix-code" readonly value="${esc(r.pix.code)}" aria-label="Código Pix copia e cola">
      <button class="pill solid" type="button" id="pix-copy">${ICON.copy}<span>Copiar código</span></button></div>
    <p class="pix-wait"><span class="dot"></span>Aguardando o pagamento</p>`;
  $('#pix-copy').onclick = async (e) => {
    const btn = e.currentTarget;
    try { await navigator.clipboard.writeText(r.pix.code); } catch { const f = box.querySelector('.pix-code'); f.select(); document.execCommand('copy'); }
    btn.classList.add('ok'); btn.querySelector('span').textContent = 'Código copiado!';
    setTimeout(() => { btn.classList.remove('ok'); btn.querySelector('span').textContent = 'Copiar código'; }, 2500);
  };
}
// o aviso do Asaas (webhook) marca o pedido como pago no banco: confere a cada 4 s (por até 30 min)
function watchPaid(o, token, n = 0) {
  if (token !== payToken || n > 450) return;
  setTimeout(async () => {
    if (token !== payToken) return;
    const { data } = await supabase.from('orders').select('status').eq('id', o.id).maybeSingle();
    let pago = data && ['pago', 'separado', 'entregue'].includes(data.status);
    // a cada 3 voltas (~12 s) confere direto no Asaas: funciona mesmo se o aviso (webhook) atrasar ou não chegar
    if (!pago && n % 3 === 2) pago = !!(await callPay({ order_id: o.id, consultar: true })).pago;
    if (token !== payToken) return;
    if (pago) showPaid(o); else watchPaid(o, token, n + 1);
  }, 4000);
}
function showPaid(o) {
  payToken++;
  $('#co').hidden = true; step(4); document.body.classList.add('co-finished');
  const done = $('#done'); done.hidden = false; done.classList.add('pay-mode');
  done.innerHTML = `<div class="pay-panel pay-ok">
    <span class="ok-badge">${ICON.check}</span>
    <p class="eyebrow">Pedido #${o.number} · <span id="ok-tot">${brl(+o.total)}</span></p><h1>Pagamento aprovado!</h1>
    <p>Recebemos seu pagamento. Já estamos separando suas peças.</p>
    <ul class="ok-next">
      <li><b>Acompanhe</b> em Minha conta → Meus pedidos.</li>
      <li>${o.delivery === 'entrega' ? '<b>Rastreio:</b> o código aparece lá quando a etiqueta for gerada.' : '<b>Retirada:</b> avisamos no WhatsApp quando estiver pronto.'}</li>
    </ul>
    <div class="done-act"><a class="pill lg block" href="${waLink(o)}" target="_blank" rel="noopener">Falar no WhatsApp</a>
      <a class="link" href="${STORE.vipGroup}" target="_blank" rel="noopener">Entrar no grupo VIP de ofertas</a></div>
  </div>`;
  // pago no Pix: o banco já tirou o desconto do total; mostra o valor que foi pago
  supabase.from('orders').select('total').eq('id', o.id).maybeSingle().then(({ data }) => { if (data && $('#ok-tot')) $('#ok-tot').textContent = brl(+data.total); });
  scrollTo({ top: 0, behavior: 'smooth' });
}

// volta para um pedido: checkout.html?pedido=<id> (link de "Pagar agora" em Meus pedidos)
async function showReturn() {
  $('#co').hidden = true; step(4); document.body.classList.add('co-finished');
  const done = $('#done'); done.hidden = false;
  if (!auth.user) { done.innerHTML = '<h1>Entre na sua conta</h1><p>Entre para ver a situação do seu pedido.</p><button class="pill solid lg" type="button" data-co-login="entrar">Entrar</button>'; return; }
  const { data: o } = await supabase.from('orders').select('id, number, total, shipping, pix_discount, pix_paid, status, delivery, customer_document, created_at').eq('id', RETURN_ID).maybeSingle();
  if (!o) { done.innerHTML = '<h1>Pedido não encontrado</h1><p><a href="./">Voltar para a loja</a></p>'; return; }
  await payReady;
  if (['pago', 'separado', 'entregue'].includes(o.status)) { showPaid(o); return; }
  // voltou depois de pagar: confere no Asaas antes de mostrar a tela de pagamento de novo
  if (o.status === 'pendente' && PAY_ONLINE && (await callPay({ order_id: o.id, consultar: true })).pago) { showPaid(o); return; }
  if (o.status === 'cancelado' || !PAY_ONLINE) {
    done.innerHTML = `<p class="eyebrow">Pedido #${o.number} · ${brl(+o.total)}</p>
      <h1>${o.status === 'cancelado' ? 'Pedido expirado' : 'Pedido reservado'}</h1>
      <p>${o.status === 'cancelado' ? 'A reserva de 48 horas acabou e as peças voltaram para a loja.' : 'Combine o pagamento com a gente pelo WhatsApp.'}</p>
      <div class="done-act"><a class="pill solid lg" href="${waLink(o)}" target="_blank" rel="noopener">Falar no WhatsApp</a></div>`;
    return;
  }
  payScreen(o, { metodo: 'pix' });
}

async function onAuth() {
  if (RETURN_ID) { showReturn(); return; }
  if (!auth.user) coupon = null;
  renderConta(); await renderAddr(); refresh();
}

document.addEventListener('change', (e) => {
  if (e.target.name === 'delivery') { renderAddr().then(refresh); refresh(); }
  if (e.target.name === 'pay') refresh();
});
document.addEventListener('click', (e) => {
  const l = e.target.closest('[data-co-login]'); if (l) openAuth(l.dataset.coLogin);
});
$('#go').addEventListener('click', submit);

renderFooter(undefined, { home: './' });
initHeader();
const payReady = hasSupabase ? supabase.functions.invoke('pagamento-criar', { body: { check: true } })
  .then(({ data }) => { PAY_ONLINE = !!data?.online && data?.conectado !== false; MAX_PARC = data?.parcelas || 12; SEM_JUROS = data?.sem_juros ?? 3; JUROS = data?.juros ?? 2.99; refresh(); }).catch(() => {}) : Promise.resolve();
if (hasSupabase) supabase.rpc('pix_discount_pct').then(({ data }) => { pixPct = +data || 0; refresh(); });
catalog = await loadCatalog();
refresh();
initAuth().then(() => auth.on(() => onAuth()));
