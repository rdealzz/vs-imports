// Tema claro/escuro aplicado antes da primeira pintura (sem piscar o escuro).
// Arquivo externo e síncrono porque a CSP do site não permite script inline.
(function () {
  var t = 'dark';
  try { t = localStorage.getItem('vs-theme') === 'light' ? 'light' : 'dark'; } catch (e) {}
  document.documentElement.dataset.theme = t;
})();
