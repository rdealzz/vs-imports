// Home da VS Imports no formato de loja virtual: avisos, cabeçalho com busca,
// carrossel, vantagens, categorias, prateleiras com COMPRAR e endereço.
// O catálogo completo fica em produtos.html (a home não lista tudo).
import { CATEGORIES, STORE, brl, img } from './data/products.js';
import { initBag } from './ui/bag.js';
import { initAuth } from './ui/auth.js';
import { loadCatalog, LOCAL_CATALOG } from './data/catalog.js';
import { shopCardHTML } from './ui/shopcard.js';
import { renderFooter } from './ui/footer.js';
import { mountShopHead } from './ui/shophead.js';
import { reduceMotion } from './three/perf.js';
import { hasSupabase } from './lib/supabase.js';
import { freeMin as freeMinValue } from './lib/shipping.js';
import { lockScroll, initShelves, initCardBuy, updateArrows } from './ui/shopkit.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wa = (t = 'Olá, VS Imports! Vim pelo site.') => `https://wa.me/${STORE.whatsapp}?text=${encodeURIComponent(t)}`;
const catUrl = (id) => `produtos.html?cat=${encodeURIComponent(id)}`;

// link antigo (./?cat=camisetas#catalogo): leva para a página de produtos
{ const q = new URLSearchParams(location.search); if (q.get('cat') || location.hash === '#catalogo') location.replace(`produtos.html${q.get('cat') ? `?cat=${encodeURIComponent(q.get('cat'))}${q.get('sub') ? '&sub=' + encodeURIComponent(q.get('sub')) : ''}` : ''}`); }

const bagUI = initBag({ onOpen: () => lockScroll(true), onClose: () => lockScroll(false) });
let catalog = LOCAL_CATALOG;
const head = mountShopHead({ home: true, getCatalog: () => catalog });
initShelves();
initCardBuy({ getCatalog: () => catalog, bagUI });
$('#duo-vip').href = STORE.vipGroup;
$('#ig-link').href = STORE.instagramUrl;
$('#ig-t').textContent = '@' + STORE.instagram;

/* ---------------- carrossel de banners ---------------- */
{
  const wrap = $('#slides'), slides = $$('.slide', wrap), dots = $('#slider-dots');
  let i = 0, timer = 0;
  dots.innerHTML = slides.map((_, k) => `<button type="button" role="tab" aria-label="Banner ${k + 1}" aria-selected="${!k}"></button>`).join('');
  const go = (k) => {
    i = (k + slides.length) % slides.length;
    wrap.style.transform = `translateX(${-i * 100}%)`;
    if (matchMedia('(max-width: 760px)').matches) wrap.style.height = slides[i].offsetHeight + 'px'; else wrap.style.height = '';
    slides.forEach((s, n) => { s.classList.toggle('on', n === i); s.inert = n !== i; });
    $$('button', dots).forEach((b, n) => b.setAttribute('aria-selected', String(n === i)));
  };
  // só roda quando o banner está na tela e a aba está aberta: rolar a página não disputa quadro com o carrossel
  let onScreen = true;
  const auto = () => { clearInterval(timer); if (!reduceMotion && onScreen && !document.hidden) timer = setInterval(() => go(i + 1), 6000); };
  $$('[data-sl]').forEach((b) => b.addEventListener('click', () => { go(i + +b.dataset.sl); auto(); }));
  dots.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { go($$('button', dots).indexOf(b)); auto(); } });
  // deslizar no celular
  let x0 = null;
  wrap.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; clearInterval(timer); }, { passive: true });
  wrap.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1)); x0 = null; auto(); });
  $('#slider').addEventListener('pointerenter', () => clearInterval(timer));
  $('#slider').addEventListener('pointerleave', auto);
  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    $('#slider').classList.toggle('fora', !onScreen);
    auto();
  }).observe($('#slider'));
  document.addEventListener('visibilitychange', auto);
  go(0); auto();
  // no celular a barra de endereço some/volta ao rolar e dispara resize: só recalcula se a largura mudou
  let lastW = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; go(i); } });
  $('.cover-img')?.addEventListener('load', () => go(i));
}

/* ---------------- capa: slides vivos com as peças reais ---------------- */
function renderHeroLive(list) {
  const real = list.filter((p) => p.photos?.length && p.available);
  if (!real.length) return;
  const pick = (cats, n) => { const out = []; for (const c of cats) { const p = real.find((x) => x.cat === c && !out.includes(x)); if (p) out.push(p); } for (const p of real) { if (out.length >= n) break; if (!out.includes(p)) out.push(p); } return out.slice(0, n); };
  // frete grátis: leque de peças com preço
  const fan = pick(['calcados', 'camisetas', 'bones', 'bermudas', 'polos'], 5);
  $('#ship-fan').innerHTML = fan.map((p, i) => `<figure class="fan-card f${i}" style="--i:${i}"><img src="${p.thumbs[0]}" alt="" loading="lazy" width="480" height="600"><figcaption><span>${esc(p.name)}</span><b>${brl(p.finalPrice)}</b></figcaption></figure>`).join('');
  // 5% OFF: parede de fotos em colunas que deslizam
  const cols = $$('#first-wall .fw-col');
  const pics = real.slice(0, 32);
  cols.forEach((c, k) => { const mine = pics.filter((_, i) => i % cols.length === k); c.innerHTML = [...mine, ...mine].map((p) => `<img src="${p.thumbs[0]}" alt="" loading="lazy" width="400" height="500">`).join(''); });
  // grupo VIP: conversa com peças reais
  const promos = real.filter((p) => p.compareAt).slice(0, 3);
  const news = real.filter((p) => !p.compareAt).slice(0, 5 - promos.length);
  $('#vip-chat').innerHTML = [
    ...promos.map((p) => `<div class="msg"><img src="${p.thumbs[0]}" alt="" loading="lazy" width="200" height="200"><p><b>🔥 Promoção relâmpago</b>${esc(p.name)}<br><s>${brl(p.compareAt)}</s> <strong>${brl(p.finalPrice)}</strong></p><time>agora</time></div>`),
    ...news.map((p) => `<div class="msg"><img src="${p.thumbs[0]}" alt="" loading="lazy" width="200" height="200"><p><b>✨ Chegou reposição</b>${esc(p.name)} · <strong>${brl(p.finalPrice)}</strong></p><time>hoje</time></div>`),
  ].join('');
}
// leque do frete grátis segue o mouse (só com mouse e sem "reduzir movimento")
if (!reduceMotion && matchMedia('(hover: hover)').matches) {
  const st = $('#ship-stage');
  st?.closest('.slide').addEventListener('pointermove', (e) => {
    const r = st.getBoundingClientRect();
    st.style.setProperty('--rx', ((e.clientY - r.top) / r.height - 0.5) * -10 + 'deg');
    st.style.setProperty('--ry', ((e.clientX - r.left) / r.width - 0.5) * 14 + 'deg');
  });
}
freeMinValue().then((v) => $$('[data-free-min]').forEach((b) => (b.textContent = brl(v))));

// animações param quando a seção sai da tela (menos trabalho para o celular)
{
  const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('offscreen', !e.isIntersecting)), { rootMargin: '100px 0px' });
  ['#slider', '.duo2', '.cbanners', '.story'].forEach((s) => { const el = $(s); if (el) io.observe(el); });
}

/* ---------------- categorias (cartões com foto) e lista da faixa da marca ---------------- */
function renderCats(list) {
  const cats = CATEGORIES.filter((c) => list.some((x) => x.cat === c.id));
  const count = (c) => list.filter((x) => x.cat === c.id).length;
  const pic = (c) => {
    const p = list.find((x) => x.cat === c.id && x.photos?.length && x.available) || list.find((x) => x.cat === c.id && x.photos?.length) || list.find((x) => x.cat === c.id);
    return p ? (p.thumbs?.[0] || p.photos?.[0] || img(p.id, 'card-sm')) : '/brand/vs-icon.svg';
  };
  $('#cats').innerHTML = cats.map((c) => `<li><a href="${catUrl(c.id)}"><span class="cg-ph"><img src="${pic(c)}" alt="" loading="lazy" width="480" height="600"></span><span class="cg-name"><b>${c.name}</b><small>${count(c)} ${count(c) === 1 ? 'peça' : 'peças'}</small></span></a></li>`).join('')
    + `<li class="cg-all"><a href="produtos.html"><span class="cg-ph"><img src="/brand/vs-icon.svg" alt="" width="80" height="80"></span><span class="cg-name"><b>Ver tudo</b><small>${list.length} peças</small></span></a></li>`;
  $('#bl-cats').innerHTML = cats.map((c) => `<li><a href="${catUrl(c.id)}"><b>${c.name}</b><span>${count(c)}</span></a></li>`).join('');
}

/* ---------------- prateleiras (carrossel horizontal, 12 peças cada) ---------------- */
function fillShelves(list) {
  const featured = list.filter((p) => p.featured), rest = list.filter((p) => !p.featured);
  // vitrines da home só com peças disponíveis (esgotadas ficam na página de produtos)
  const avail = (a) => { const ok = a.filter((p) => p.available); return ok.length ? ok : a; };
  const shelves = {
    mais: avail([...featured, ...rest]).slice(0, 12),
    novos: avail(list.slice().reverse()).slice(0, 12),
  };
  for (const [k, items] of Object.entries(shelves)) {
    const ul = $(`[data-shelf="${k}"]`); if (!ul) continue;
    ul.innerHTML = items.map(shopCardHTML).join('');
    ul.closest('.shelf').hidden = !items.length;
    updateArrows(ul);
  }
}

function renderAll(list) {
  catalog = list;
  renderCats(list);
  renderHeroLive(list);
  fillShelves(list);
  head.refresh(list);
}
// com banco: mostra esqueletos até o catálogo real chegar (sem piscar peças de demonstração)
if (hasSupabase) { const sk = '<li class="pcard sk"><div class="pc-ph"></div><div class="pc-body"><i></i><i></i></div></li>'.repeat(6); $$('[data-shelf]').forEach((u) => (u.innerHTML = sk)); $('#cats').innerHTML = '<li class="cg-sk"><span class="cg-ph"></span></li>'.repeat(6); } else renderAll(LOCAL_CATALOG);
// catálogo vivo do banco: preços, promoções, fotos, esgotados e peças novas
loadCatalog().then(renderAll);
initAuth();

/* ---------------- endereço + mapa ---------------- */
const place = STORE.address ? `${STORE.address}, ${STORE.city}` : STORE.city;
const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
$('#visit-info').innerHTML = [
  ['Endereço', STORE.address ? `${STORE.address}<br>${STORE.city}` : `${STORE.city}<br><span class="soon">Endereço exato em breve</span>`],
  ['Horário', STORE.hours],
  ['Atendimento', `<a href="${wa()}" target="_blank" rel="noopener">WhatsApp</a> · <a href="${STORE.instagramUrl}" target="_blank" rel="noopener">@${STORE.instagram}</a> · <a href="${STORE.tiktokUrl}" target="_blank" rel="noopener">TikTok</a> · <a href="${STORE.vipGroup}" target="_blank" rel="noopener">Grupo VIP</a>`],
  ['Retirada', 'Compre aqui e retire na loja no mesmo dia.'],
].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
new IntersectionObserver(([e], io) => {
  if (!e.isIntersecting) return; io.disconnect();
  $('#map iframe').src = `https://maps.google.com/maps?q=${encodeURIComponent(place)}&z=${STORE.address ? 17 : 14}&output=embed`;
}, { rootMargin: '60% 0px' }).observe($('#map'));
$('#map-cap').innerHTML = `<span>${STORE.address ? 'Como chegar' : 'Região da loja'}</span><a class="pill sm" href="${mapUrl}" target="_blank" rel="noopener">Abrir no Google Maps</a>`;

renderFooter();
