// Login, cadastro e "minha conta" (Supabase Auth), compartilhado pelas páginas.
import { supabase, hasSupabase, friendly } from '../lib/supabase.js';
import { brl } from '../data/products.js';
import { openAddressBook } from './addresses.js';
import { esc } from '../lib/esc.js';
import { senhaVazada, MSG_VAZADA } from '../lib/pwned.js';

let user = null, profile = null;
// senha nova (cadastro e troca): 8+ caracteres, com maiúscula, minúscula e número (mesma regra do Supabase Auth)
const PW_RULE = 'A senha precisa ter pelo menos 8 caracteres, com letra maiúscula, minúscula e número.';
const strongPassword = (pw) => pw.length >= 8 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw);
const subs = new Set();
export const auth = {
  get user() { return user; }, get profile() { return profile; },
  get isStaff() { return ['vendedor', 'dono', 'dev'].includes(profile?.role); },
  get isOwner() { return ['dono', 'dev'].includes(profile?.role); },
  get isDev() { return profile?.role === 'dev'; },
  on(fn) { subs.add(fn); fn(user, profile); },
};
const emit = () => subs.forEach((f) => f(user, profile));

async function loadProfile() {
  if (!user) { profile = null; return; }
  const { data } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  profile = data;
}

// olho para mostrar/ocultar a senha
const EYE = `<button type="button" class="eye" data-eye aria-label="Mostrar senha" aria-pressed="false">
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path class="o" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle class="o" cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path class="x" d="M3 3l18 18" stroke="currentColor" stroke-width="1.6"/></svg></button>`;

// ícones dos campos (traço fino, herdam a cor do campo)
const ICO = {
  mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><path d="M12 14.5v2.5"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c1.2-3.8 4-5.6 7.5-5.6s6.3 1.8 7.5 5.6"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M6.6 3.5h2.6l1.4 4.2-2 1.4a12 12 0 0 0 6.3 6.3l1.4-2 4.2 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2Z"/></svg>',
};
const ic = (k) => `<i class="lf-ico" aria-hidden="true">${ICO[k]}</i>`;
const B = import.meta.env.BASE_URL;

const MODAL = `
<div class="auth" id="auth" hidden>
  <div class="auth-panel lux" role="dialog" aria-modal="true" aria-labelledby="auth-t">
    <aside class="auth-art" aria-hidden="true">
      <div class="auth-photos"><img src="${B}img/banners/banner-camisetas.webp" alt="" loading="lazy" width="1080" height="1920"><img src="${B}img/banners/banner-bermudas.webp" alt="" loading="lazy" width="1080" height="1920"><img src="${B}img/banners/banner-jaquetas.webp" alt="" loading="lazy" width="1080" height="1920"></div>
      <div class="auth-art-in">
        <img src="${B}brand/vs-logo.svg" alt="" width="96" height="96">
        <p class="auth-quote">A loja que veste<br><em>os artistas.</em></p>
        <ul class="auth-perks">
          <li><b>5% off</b> na 1ª compra com o cupom PRIMEIRACOMPRA</li>
          <li><b>Pedidos</b> acompanhados em tempo real</li>
          <li><b>Lançamentos</b> antes de todo mundo</li>
          <li><b>Retirada</b> no mesmo dia na loja</li>
        </ul>
      </div>
    </aside>
    <div class="auth-body">
      <button class="auth-x" type="button" data-auth-close aria-label="Fechar">×</button>
      <p class="eyebrow">Minha conta</p>
      <h2 id="auth-t">Entrar</h2>
      <p class="auth-sub" id="auth-sub">Na primeira compra, use o cupom <b>PRIMEIRACOMPRA</b> e ganhe 5% de desconto.</p>
      <div class="auth-tabs" role="tablist">
        <button role="tab" data-tab="entrar" aria-selected="true">Entrar</button>
        <button role="tab" data-tab="criar" aria-selected="false">Criar conta</button>
      </div>
      <form class="auth-form" id="auth-form" novalidate>
        <div class="lf-row" data-only="criar">
          <label class="lf">${ic('user')}<input name="name" autocomplete="name" maxlength="120" placeholder=" "><span>Nome completo</span></label>
          <label class="lf">${ic('phone')}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="20" placeholder=" " aria-describedby="phone-hint"><span>WhatsApp</span></label>
        </div>
        <label class="lf">${ic('mail')}<input name="email" type="email" autocomplete="email" required placeholder=" "><span>E-mail</span></label>
        <div class="lf-row pw-row">
          <label class="lf pw" data-only="entrar criar">${ic('lock')}<input name="password" type="password" autocomplete="current-password" minlength="6" required placeholder=" "><span>Senha</span>${EYE}</label>
          <label class="lf pw" data-only="criar">${ic('lock')}<input name="password2" type="password" autocomplete="new-password" minlength="8" placeholder=" "><span>Repetir senha</span>${EYE}</label>
        </div>
        <p class="small" data-only="criar" id="phone-hint">WhatsApp com DDD. Senha com pelo menos 8 caracteres, com letra maiúscula, minúscula e número.</p>
        <div class="auth-row" data-only="entrar"><span></span><button class="link" type="button" data-tab="recuperar">Esqueci minha senha</button></div>
        <label class="check" data-only="criar"><input name="optin" type="checkbox" checked> Quero receber os lançamentos e ofertas</label>
        <p class="auth-msg" id="auth-msg" role="status" aria-live="polite"></p>
        <button class="pill solid block lg" type="submit" id="auth-go">Entrar</button>
        <button class="link" type="button" data-tab="entrar" data-only="recuperar">Voltar para entrar</button>
        <p class="auth-legal" data-only="criar">Ao criar a conta você concorda com os <a href="${import.meta.env.BASE_URL}politicas.html#termos">termos</a> e a <a href="${import.meta.env.BASE_URL}politicas.html#privacidade">política de privacidade</a>.</p>
      </form>
      <p class="auth-safe"><i aria-hidden="true"></i>Seus dados ficam protegidos e nunca são compartilhados.</p>
    </div>
  </div>
</div>
<div class="auth" id="orders-modal" hidden>
  <div class="auth-panel wide" role="dialog" aria-modal="true" aria-labelledby="ord-t">
    <button class="round auth-x" type="button" data-orders-close aria-label="Fechar">×</button>
    <h2 id="ord-t">Meus pedidos</h2>
    <ul class="my-orders" id="my-orders"></ul>
  </div>
</div>`;

let mode = 'entrar', after = null;
function setMode(m) {
  mode = m;
  const el = document.getElementById('auth');
  el.querySelectorAll('[data-tab][role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === m)));
  el.querySelectorAll('[data-only]').forEach((n) => { n.hidden = !n.dataset.only.split(' ').includes(m); });
  el.querySelector('.auth-tabs').hidden = m === 'recuperar';
  el.querySelector('#auth-t').textContent = { entrar: 'Entrar', criar: 'Criar conta', recuperar: 'Recuperar senha' }[m];
  el.querySelector('#auth-go').textContent = { entrar: 'Entrar', criar: 'Criar conta', recuperar: 'Enviar link' }[m];
  el.querySelector('[name=password]').autocomplete = m === 'criar' ? 'new-password' : 'current-password';
  el.querySelector('#auth-msg').textContent = '';
  el.querySelector('#auth-sub').innerHTML = {
    entrar: 'Bem-vindo de volta. Entre para acompanhar seus pedidos.',
    criar: 'Crie sua conta e use o cupom <b>PRIMEIRACOMPRA</b>: 5% de desconto na primeira compra.',
    recuperar: 'Digite seu e-mail e enviamos um link para criar uma nova senha.',
  }[m];
}
export function openAuth(m = 'entrar', { reason, then } = {}) {
  if (!hasSupabase) { alert('Login indisponível no momento.'); return; }
  const el = document.getElementById('auth');
  setMode(m); after = then || null;
  if (reason) el.querySelector('#auth-sub').innerHTML = reason;
  document.dispatchEvent(new CustomEvent('vs-cover', { detail: true })); // a capa para antes de a janela aparecer
  el.hidden = false;
  el.querySelector('input:not([hidden])')?.focus();
}
const closeAuth = () => { document.getElementById('auth').hidden = true; document.dispatchEvent(new CustomEvent('vs-cover', { detail: false })); };

// reenviar o e-mail de confirmação do cadastro
let resendTo = '';
const RESEND_BTN = '<button class="link" type="button" data-resend>Reenviar o e-mail de confirmação</button>';
document.addEventListener('click', async (e) => {
  const b = e.target.closest('#auth-msg [data-resend]'); if (!b || !resendTo) return;
  b.disabled = true;
  const { error } = await supabase.auth.resend({ type: 'signup', email: resendTo, options: { emailRedirectTo: location.origin + location.pathname } });
  document.getElementById('auth-msg').innerHTML = error ? esc(friendly(error))
    : `Reenviamos para <b>${esc(resendTo)}</b>. Veja a caixa de entrada e o spam. Se não chegar em alguns minutos, confira se o e-mail está certo.`;
});

async function submit(e) {
  e.preventDefault();
  const f = e.target, msg = document.getElementById('auth-msg'), go = document.getElementById('auth-go');
  const email = f.email.value.trim(), password = f.password.value;
  if (!/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = 'Digite um e-mail válido.'; f.email.focus(); return; }
  // entrar: aceita as senhas antigas (6+); criar: regra forte
  if (mode === 'entrar' && password.length < 6) { msg.textContent = 'A senha precisa ter pelo menos 6 caracteres.'; f.password.focus(); return; }
  if (mode === 'criar' && !strongPassword(password)) { msg.textContent = PW_RULE; f.password.focus(); return; }
  if (mode === 'criar' && f.name.value.trim().length < 2) { msg.textContent = 'Digite seu nome.'; f.name.focus(); return; }
  if (mode === 'criar' && f.password2.value !== password) { msg.textContent = 'As senhas não conferem.'; f.password2.focus(); return; }
  const phone = f.phone.value.replace(/\D/g, '').replace(/^55(\d{10,11})$/, '$1');
  if (mode === 'criar' && (phone.length < 10 || phone.length > 11)) { msg.textContent = 'Digite seu WhatsApp com DDD (ex.: 41 98514-8006).'; f.phone.focus(); return; }
  go.disabled = true; msg.textContent = 'Aguarde…';
  try {
    if (mode === 'entrar') {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      // conta criada mas e-mail ainda não confirmado: oferece reenviar o link
      if (error && /Email not confirmed/i.test(error.message)) { resendTo = email; msg.innerHTML = `Falta confirmar seu e-mail. Abra o link que enviamos para <b>${esc(email)}</b> (veja também o spam ou lixo eletrônico). ${RESEND_BTN}`; return; }
      if (error) throw error;
      closeAuth(); after?.();
    } else if (mode === 'criar') {
      // uma conta por pessoa: o banco confere e-mail (inclusive variações) e WhatsApp antes
      const { data: ok, error: ce } = await supabase.rpc('check_signup', { p_email: email, p_phone: phone });
      if (ce) throw ce;
      if (ok !== 'ok') throw new Error(ok);
      if (await senhaVazada(password)) { msg.textContent = MSG_VAZADA; f.password.focus(); return; }
      const { data, error } = await supabase.auth.signUp({ email, password, options: {
        emailRedirectTo: location.origin + location.pathname,
        data: { full_name: f.name.value.trim(), phone },
      } });
      if (error) throw error;
      if (data.session) {
        if (f.optin.checked) await supabase.from('profiles').update({ marketing_opt_in: true }).eq('id', data.user.id);
        closeAuth(); after?.();
      } else {
        // Por segurança o Supabase responde igual quando o e-mail já tem conta, mas aí não manda e-mail.
        resendTo = email;
        msg.innerHTML = `Enviamos um link de confirmação para <b>${esc(email)}</b>. Pode levar alguns minutos: veja também o spam ou lixo eletrônico.<br>Se você <b>já tem conta</b> com esse e-mail, o link não é enviado: é só entrar com sua senha ou usar “Esqueci minha senha”. ${RESEND_BTN}`;
      }
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '?nova-senha=1' });
      if (error) throw error;
      msg.textContent = 'Se o e-mail estiver cadastrado, você vai receber o link em instantes.';
    }
  } catch (err) { msg.textContent = friendly(err); }
  finally { go.disabled = false; }
}

// código de rastreio: link direto quando for dos Correios (formato AA123456789BR)
function trackHTML(code) {
  const c = String(code).replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
  return /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(c)
    ? `<p class="trk">Rastreio: <a href="https://rastreamento.correios.com.br/app/index.php?objetos=${c}" target="_blank" rel="noopener"><b>${c}</b></a></p>`
    : `<p class="trk">Rastreio: <b>${c}</b></p>`;
}

async function showOrders() {
  const m = document.getElementById('orders-modal'), ul = document.getElementById('my-orders');
  document.dispatchEvent(new CustomEvent('vs-cover', { detail: true })); m.hidden = false; ul.innerHTML = '<li class="muted">Carregando…</li>';
  const { data, error } = await supabase.from('orders').select('id, number, created_at, status, total, discount, channel, tracking_code, order_items(name, color, size, qty)').order('created_at', { ascending: false }).limit(30);
  if (error) { ul.innerHTML = `<li class="muted">${esc(friendly(error))}</li>`; return; }
  ul.innerHTML = data.length ? data.map((o) => `<li><div><b>Pedido #${o.number}</b><span class="st st-${o.status}">${o.status}</span></div>
    <small>${new Date(o.created_at).toLocaleString('pt-BR')}</small>
    <p>${o.order_items.map((i) => esc(`${i.qty}x ${i.name}${i.color ? ' ' + i.color : ''}${i.size ? ' ' + i.size : ''}`)).join(', ')}</p>
    <b>${brl(+o.total)}</b>${+o.discount ? ` <small>(economizou ${brl(+o.discount)})</small>` : ''}
    ${o.tracking_code ? trackHTML(o.tracking_code) : ''}
    ${o.status === 'pendente' && o.channel === 'site' ? `<p><a class="pill sm solid" href="checkout.html?pedido=${o.id}">Pagar agora</a></p>` : ''}</li>`).join('') : '<li class="muted">Você ainda não fez pedidos.</li>';
}

function renderAccount() {
  document.querySelectorAll('.acct').forEach((n) => n.remove());
  document.querySelectorAll('.site-head .bag-btn').forEach((bag) => {
    const wrap = document.createElement('div'); wrap.className = 'acct';
    if (!user) wrap.innerHTML = '<button class="acct-btn" type="button" data-login>Entrar</button>';
    else {
      const first = (profile?.full_name || user.email).split(/[ @]/)[0];
      wrap.innerHTML = `<button class="acct-btn" type="button" aria-haspopup="true" aria-expanded="false">Olá, ${esc(first)}</button>
        <div class="acct-menu" hidden>
          <button type="button" data-my-orders>Meus pedidos</button>
          <button type="button" data-my-addr>Meus endereços</button>
          ${auth.isStaff ? `<a href="${import.meta.env.BASE_URL}admin.html">Painel da loja</a>` : ''}
          <button type="button" data-logout>Sair</button>
        </div>`;
      const btn = wrap.querySelector('.acct-btn'), menu = wrap.querySelector('.acct-menu');
      btn.addEventListener('click', () => { menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); });
      const shut = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
      document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) shut(); });
      // rolou a página: o menu fecha sozinho
      addEventListener('scroll', () => { if (!menu.hidden) shut(); }, { passive: true });
      addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) shut(); });
      menu.addEventListener('click', (e) => { if (e.target.closest('button, a')) shut(); });
    }
    bag.before(wrap);
  });
}

export async function initAuth() {
  document.body.insertAdjacentHTML('beforeend', MODAL);
  const el = document.getElementById('auth');
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.closest('[data-auth-close]')) closeAuth();
    const t = e.target.closest('[data-tab]'); if (t) { e.preventDefault(); setMode(t.dataset.tab); }
    const eye = e.target.closest('[data-eye]');
    if (eye) { e.preventDefault(); const i = eye.closest('label').querySelector('input'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; eye.setAttribute('aria-pressed', String(show)); eye.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha'); }
  });
  el.querySelector('#auth-form').addEventListener('submit', submit);
  const om = document.getElementById('orders-modal');
  const closeOrders = () => { om.hidden = true; document.dispatchEvent(new CustomEvent('vs-cover', { detail: false })); };
  om.addEventListener('click', (e) => { if (e.target === om || e.target.closest('[data-orders-close]')) closeOrders(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!document.getElementById('auth').hidden) closeAuth(); if (!om.hidden) closeOrders(); } });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-login]')) openAuth('entrar');
    if (e.target.closest('[data-logout]')) { await supabase.auth.signOut(); }
    if (e.target.closest('[data-my-orders]')) showOrders();
    if (e.target.closest('[data-my-addr]')) openAddressBook();
  });
  if (!hasSupabase) { renderAccount(); return; }
  const { data } = await supabase.auth.getSession();
  user = data.session?.user || null; await loadProfile(); renderAccount(); emit();
  supabase.auth.onAuthStateChange(async (ev, session) => {
    user = session?.user || null;
    setTimeout(async () => { await loadProfile(); renderAccount(); emit(); }, 0); // fora do callback (recomendação do supabase-js)
    if (ev === 'PASSWORD_RECOVERY') {
      // nova senha: regra forte e não pode ter vazado; repete até a pessoa acertar ou desistir
      let aviso = PW_RULE;
      for (let pw = prompt(`Digite a nova senha.\n${aviso}`); pw; pw = prompt(`${aviso}\nDigite a nova senha:`)) {
        if (!strongPassword(pw)) { aviso = PW_RULE; continue; }
        if (await senhaVazada(pw)) { aviso = MSG_VAZADA; continue; }
        const { error } = await supabase.auth.updateUser({ password: pw }); alert(error ? friendly(error) : 'Senha alterada!');
        break;
      }
    }
  });
}
