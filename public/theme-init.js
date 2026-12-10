// Tema aplicado antes da primeira pintura (sem piscar). Toda visita nova começa no
// visual escuro (padrão da marca); a troca para o claro vale só durante a visita.
// Arquivo externo e síncrono porque a CSP do site não permite script inline.
(function () {
  var t = 'dark';
  try {
    localStorage.removeItem('vs-theme'); // escolha antiga, que ficava salva para sempre
    t = sessionStorage.getItem('vs-theme') === 'light' ? 'light' : 'dark';
  } catch (e) {}
  document.documentElement.dataset.theme = t;
})();
