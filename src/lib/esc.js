// Escapa texto antes de entrar em HTML (innerHTML / atributos): nome, cor e tamanho vindos do banco nunca viram código.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
