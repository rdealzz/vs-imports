// Visual escuro (padrão da marca) ou claro, escolhido pelo cliente e lembrado no aparelho.
// O tema já vem aplicado pelo /theme-init.js no <head>; aqui ficam os botões de troca.
const KEY = 'vs-theme';
const COLOR = { dark: '#000000', light: '#F7F4EE' };

export const ICON_THEME = `<svg class="ti-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg><svg class="ti-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>`;

export const getTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function sync() {
  const t = getTheme();
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    b.setAttribute('aria-pressed', String(t === 'light'));
    b.setAttribute('aria-label', t === 'light' ? 'Usar visual escuro' : 'Usar visual claro');
    b.title = t === 'light' ? 'Visual escuro' : 'Visual claro';
    const lb = b.querySelector('[data-theme-label]'); if (lb) lb.textContent = t === 'light' ? 'Visual escuro' : 'Visual claro';
  });
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', COLOR[t]));
}

export function setTheme(t) {
  const root = document.documentElement;
  // troca sem animar cada transição da página (evita o "piscar" de cores)
  root.classList.add('theme-switching');
  root.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* modo privado: vale só nesta visita */ }
  sync();
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  document.dispatchEvent(new CustomEvent('vs-theme', { detail: t }));
}

let ready = false;
/** Liga os botões [data-theme-toggle] e põe um no cabeçalho simples (produto, políticas, checkout). */
export function initTheme() {
  if (!document.documentElement.dataset.theme) document.documentElement.dataset.theme = 'dark';
  const btn = `<button class="theme-btn" type="button" data-theme-toggle>${ICON_THEME}</button>`;
  document.querySelectorAll('.site-head:not(.shop-head) .bag-btn').forEach((bag) => {
    if (!bag.parentElement.querySelector('[data-theme-toggle]')) bag.insertAdjacentHTML('beforebegin', btn);
  });
  // checkout: sol/lua ao lado de "Compra segura", na mesma coluna
  document.querySelectorAll('.co-head .co-lock').forEach((lock) => {
    if (lock.parentElement.classList.contains('co-right')) return;
    const w = document.createElement('div'); w.className = 'co-right';
    lock.replaceWith(w); w.insertAdjacentHTML('afterbegin', btn); w.append(lock);
  });
  if (!ready) {
    ready = true;
    document.addEventListener('click', (e) => { if (e.target.closest('[data-theme-toggle]')) setTheme(getTheme() === 'light' ? 'dark' : 'light'); });
    // outra aba trocou o tema
    addEventListener('storage', (e) => { if (e.key === KEY && e.newValue) { document.documentElement.dataset.theme = e.newValue === 'light' ? 'light' : 'dark'; sync(); } });
  }
  sync();
}
