// Peças comuns da vitrine (home e página de produtos): aviso flutuante,
// setas das prateleiras e tamanho + COMPRAR direto do card.
import { bag } from './bag.js';
import { reduceMotion } from '../three/perf.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastT = 0;
export function toast(html) {
  const t = $('#toast'); if (!t) return;
  t.innerHTML = html; t.hidden = false;
  requestAnimationFrame(() => t.classList.add('on'));
  clearTimeout(toastT); toastT = setTimeout(() => { t.classList.remove('on'); setTimeout(() => (t.hidden = true), 300); }, 2600);
}

export function updateArrows(row) {
  const w = row.closest('.shelf-wrap'); if (!w) return;
  const max = row.scrollWidth - row.clientWidth - 2;
  w.querySelector('.prev')?.toggleAttribute('disabled', row.scrollLeft <= 2);
  w.querySelector('.next')?.toggleAttribute('disabled', row.scrollLeft >= max);
}

export function initShelves() {
  $$('.shelf-wrap').forEach((w) => {
    w.insertAdjacentHTML('beforeend', '<button class="shelf-arrow prev" type="button" aria-label="Anteriores">‹</button><button class="shelf-arrow next" type="button" aria-label="Próximos">›</button>');
    const row = $('.shelf-row', w);
    w.addEventListener('click', (e) => {
      const b = e.target.closest('.shelf-arrow'); if (!b) return;
      row.scrollBy({ left: (b.classList.contains('next') ? 1 : -1) * row.clientWidth * 0.9, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
    row.addEventListener('scroll', () => updateArrows(row), { passive: true });
  });
  addEventListener('resize', () => $$('.shelf-row').forEach(updateArrows));
}

export function initCardBuy({ getCatalog, bagUI }) {
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-bag-open-t]')) { bagUI.open(); return; }
    const sz = e.target.closest('.pcard .sz');
    if (sz) {
      $$('.sz', sz.parentElement).forEach((b) => b.setAttribute('aria-pressed', String(b === sz)));
      sz.closest('.pcard').classList.remove('need-size');
      return;
    }
    const buy = e.target.closest('.pcard [data-buy]');
    if (!buy) return;
    const card = buy.closest('.pcard'), p = getCatalog().find((x) => x.id === card.dataset.id);
    const picked = $('.sz[aria-pressed="true"]', card);
    const sizes = $$('.sz:not([disabled])', card);
    const size = picked?.dataset.size || (sizes.length === 1 ? sizes[0].dataset.size : '');
    if (!size) { card.classList.add('need-size'); toast('Escolha o <b>tamanho</b> antes de comprar.'); return; }
    const r = bag.add(card.dataset.id, 0, size);
    if (!r.ok) { toast(esc(r.msg)); return; }
    toast(`<b>${esc(p?.name || 'Peça')}</b> (${esc(size)}) na sacola. <button type="button" data-bag-open-t>Ver sacola</button>`);
    buy.classList.add('done'); buy.textContent = 'Adicionado ✓';
    setTimeout(() => { buy.classList.remove('done'); buy.textContent = 'Comprar'; }, 1800);
  });
}

// trava a rolagem com sacola/login abertos
export const lockScroll = (on) => { document.documentElement.style.overflow = on ? 'hidden' : ''; };
document.addEventListener('vs-cover', (e) => {
  const open = e.detail || !!document.querySelector('.auth:not([hidden]), .bag:not([hidden])');
  lockScroll(open);
});
