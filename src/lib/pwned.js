// Senha vazada? Consulta a base pública do HaveIBeenPwned sem enviar a senha:
// só os 5 primeiros caracteres do hash SHA-1 saem do navegador (k-anonimato) e a
// comparação do resto é feita aqui. Se o serviço não responder, não bloqueia o cadastro.
export async function senhaVazada(senha) {
  try {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(senha));
    const hash = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) return false;
    const resto = hash.slice(5);
    return (await r.text()).split('\n').some((l) => { const [suf, n] = l.trim().split(':'); return suf === resto && +n > 0; });
  } catch {
    return false;
  }
}

export const SENHA_MIN = 8;
export const MSG_VAZADA = 'Essa senha já apareceu em vazamentos de dados na internet e é fácil de ser descoberta. Escolha outra.';
