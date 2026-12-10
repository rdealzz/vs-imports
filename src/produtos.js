// Página de produtos: todas as peças por categoria, marca/tipo e ordem,
// carregando de 24 em 24 (a home não lista o catálogo inteiro).
import { CATEGORIES, SUBCATS, STORE } from './data/products.js';
import { initBag } from './ui/bag.js';
import { initAuth } from './ui/auth.js';
import { loadCatalog, LOCAL_CATALOG } from './data/catalog.js';
import { shopCardHTML } from './ui/shopcard.js';
import { renderFooter } from './ui/footer.js';
import { mountShopHead, inSub } from './ui/shophead.js';
import { hasSupabase } from './lib/supabase.js';
import { lockScroll, initCardBuy } from './ui/shopkit.js';
import { reduceMotion } from './three/perf.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE = 24;

const bagUI = initBag({ onOpen: () => lockScroll(true), onClose: () => lockScroll(false) });
let catalog = hasSupabase ? [] : LOCAL_CATALOG;
const q = new URLSearchParams(location.search);
const state = { cat: q.get('cat') || 'todos', sub: q.get('sub') || '', sort: q.get('ordem') || 'relevancia', shown: PAGE };
if (state.cat === 'tenis') state.cat = 'calcados'; // linha antiga
if (state.cat !== 'todos' && !CATEGORIES.some((c) => c.id === state.cat)) { state.cat = 'todos'; state.sub = ''; }
if (![...$('#plp-sort').options].some((o) => o.value === state.sort)) state.sort = 'relevancia';
$('#plp-sort').value = state.sort;

const head = mountShopHead({
  getCatalog: () => catalog,
  onFilter: (cat, sub) => { setFilter(cat, sub); scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' }); },
});
initCardBuy({ getCatalog: () => catalog, bagUI });

const catOf = (id) => CATEGORIES.find((c) => c.id === id);
const subsOf = (id) => (SUBCATS[id] || []).filter((s) => catalog.some((p) => p.cat === id && inSub(p, s)));

function syncUrl() {
  const u = new URLSearchParams();
  if (state.cat !== 'todos') u.set('cat', state.cat);
  if (state.sub) u.set('sub', state.sub);
  if (state.sort !== 'relevancia') u.set('ordem', state.sort);
  history.replaceState(null, '', `produtos.html${u.size ? '?' + u : ''}`);
}

function setFilter(cat, sub = '') {
  state.cat = cat && (cat === 'todos' || catOf(cat)) ? cat : 'todos';
  state.sub = sub; state.shown = PAGE;
  syncUrl(); render();
}

function sorted(list) {
  const avail = (a) => [...a.filter((p) => p.available), ...a.filter((p) => !p.available)];
  switch (state.sort) {
    case 'novos': return avail(list.slice().reverse());
    case 'menor': return avail(list.slice().sort((a, b) => a.finalPrice - b.finalPrice));
    case 'maior': return avail(list.slice().sort((a, b) => b.finalPrice - a.finalPrice));
    case 'promo': return avail([...list.filter((p) => p.compareAt), ...list.filter((p) => !p.compareAt)]);
    default: return avail([...list.filter((p) => p.featured), ...list.filter((p) => !p.featured)]);
  }
}

function render() {
  const cat = catOf(state.cat);
  const sub = (SUBCATS[state.cat] || []).find((s) => s.id === state.sub);
  document.title = `${sub ? sub.name : cat ? cat.name : 'Produtos'} | VS Imports`;
  $('#plp-t').textContent = sub ? sub.name : cat ? cat.name : 'Todos os produtos';
  $('#plp-blurb').textContent = cat ? cat.blurb : 'Linha premium e importada. Escolha a categoria.';
  $('#crumb-cat').innerHTML = cat ? ` <span aria-hidden="true">/</span> <a href="produtos.html?cat=${cat.id}">${esc(cat.name)}</a>` : '';

  // barra de categorias (só as que têm peças)
  const cats = CATEGORIES.filter((c) => catalog.some((p) => p.cat === c.id));
  const n = (id) => catalog.filter((p) => p.cat === id).length;
  $('#plp-cats').innerHTML = [{ id: 'todos', name: 'Todos' }, ...cats].map((c) => `<li><a href="produtos.html${c.id === 'todos' ? '' : '?cat=' + c.id}" data-filter="${c.id}" aria-current="${c.id === state.cat ? 'page' : 'false'}">${c.name}<small>${c.id === 'todos' ? catalog.length : n(c.id)}</small></a></li>`).join('');
  $('#plp-cats [aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'auto' });

  // marcas / tipos da categoria
  const subs = state.cat === 'todos' ? [] : subsOf(state.cat);
  $('#plp-subs').hidden = !subs.length;
  $('#plp-subs').innerHTML = subs.length ? [{ id: '', name: 'Tudo' }, ...subs].map((s) => `<button class="chip" type="button" data-sub="${s.id}" aria-pressed="${s.id === state.sub}">${esc(s.name)}</button>`).join('') : '';

  const list = sorted(catalog.filter((p) => (state.cat === 'todos' || p.cat === state.cat) && (!sub || inSub(p, sub))));
  // disponíveis primeiro; as esgotadas vêm separadas por uma divisória
  const shown = list.slice(0, state.shown);
  const out = list.filter((p) => !p.available).length;
  const cut = shown.findIndex((p) => !p.available);
  const divider = `<li class="plp-divider" aria-hidden="false"><p><b>Esgotados</b><span>Acabaram por enquanto. <a href="https://wa.me/${STORE.whatsapp}?text=${encodeURIComponent('Olá, VS Imports! Quero saber da reposição de uma peça esgotada.')}" target="_blank" rel="noopener">Pergunte da reposição</a></span></p></li>`;
  $('#grid').innerHTML = shown.map((p, i) => (i === cut ? divider : '') + shopCardHTML(p)).join('');
  $('#plp-count').textContent = catalog.length ? `${list.length - out} ${list.length - out === 1 ? 'disponível' : 'disponíveis'}${out ? ` · ${out} ${out === 1 ? 'esgotada' : 'esgotadas'}` : ''}` : '';
  $('#plp-empty').hidden = !!list.length || !catalog.length;
  const more = list.length - state.shown;
  $('#plp-more').hidden = more <= 0;
  $('#plp-more').textContent = `Ver mais peças (${Math.max(more, 0)})`;
}

$('#plp-subs').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) setFilter(state.cat, b.dataset.sub); });
$('#plp-sort').addEventListener('change', (e) => { state.sort = e.target.value; state.shown = PAGE; syncUrl(); render(); });
$('#plp-more').addEventListener('click', () => { state.shown += PAGE; render(); });
$('#plp-wa').href = `https://wa.me/${STORE.whatsapp}?text=${encodeURIComponent('Olá, VS Imports! Vai chegar reposição desta linha?')}`;

// esqueleto até o catálogo chegar
if (hasSupabase) $('#grid').innerHTML = '<li class="pcard sk"><div class="pc-ph"></div><div class="pc-body"><i></i><i></i></div></li>'.repeat(8);
else render();
loadCatalog().then((list) => { catalog = list; render(); head.refresh(list); });
initAuth();
renderFooter();
