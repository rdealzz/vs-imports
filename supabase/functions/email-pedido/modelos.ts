// Modelos dos e-mails de pedido (mesmo visual dos e-mails da conta: banner, ouro, Georgia).
// Só funções puras: dá para gerar a prévia no Node (node --experimental-strip-types).

export type Item = { name: string; color?: string | null; size?: string | null; qty: number; unit_price: number };
export type Endereco = { recipient?: string; street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; cep?: string };
export type Pedido = {
  number: number | string; customer_name?: string | null; items: Item[];
  subtotal: number; discount: number; shipping: number; total: number; coupon_code?: string | null;
  payment?: string | null; installments?: number | null;
  delivery: string; shipping_address?: Endereco | null; shipping_service_name?: string | null; shipping_days?: number | null;
  tracking_code?: string | null;
  channel?: string | null; vendedor?: string | null;
};
export type Tipo = 'pago' | 'enviado' | 'retirada' | 'entregue';
export type Loja = { site: string; whatsapp: string; horario: string; local: string };
export type Email = { subject: string; html: string; text: string };

export const LOJA_PADRAO: Loja = {
  site: 'https://www.vsimpoorts.com.br',
  whatsapp: '554185148006',
  horario: 'Seg a sáb, 10h às 20h',
  local: 'Capão Raso, Curitiba/PR',
};

const BANNER = 'https://lmwosmsnpsguqymbuanv.supabase.co/storage/v1/object/public/produtos/email/banner.jpg';
const INK = '#16130F', SOFT = '#5E5A54', GOLD = '#AB8546', CREAM = '#F4F1EB', LINE = '#E4DED3', MUTED = '#8D877E';
const SANS = 'Arial,Helvetica,sans-serif', SERIF = "Georgia,'Times New Roman',serif";

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const brl = (v: number) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const primeiroNome = (n?: string | null) => String(n || '').trim().split(/\s+/)[0] || '';
const ola = (p: Pedido) => { const n = primeiroNome(p.customer_name); return n ? `Oi, ${esc(n)}!` : 'Oi!'; };
const foneBR = (w: string) => { const d = w.replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : w; };
const waLink = (l: Loja, msg: string) => `https://wa.me/${l.whatsapp}?text=${encodeURIComponent(msg)}`;
export const codigoRastreio = (c?: string | null) => String(c || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40).toUpperCase();
export const linkRastreio = (c?: string | null) => `https://rastreio.superfrete.com/#/tracking/${encodeURIComponent(codigoRastreio(c))}`;

const pagamento = (p: Pedido) => {
  const n = Number(p.installments) || 1;
  if (p.payment === 'pix') return 'Pix';
  if (p.payment === 'credito') return n > 1 ? `cartão de crédito em ${n}x` : 'cartão de crédito à vista';
  if (p.payment === 'debito') return 'cartão de débito';
  if (p.payment === 'dinheiro') return 'dinheiro';
  return '';
};
const enderecoHTML = (a?: Endereco | null) => {
  if (!a) return '';
  const l1 = [a.street, a.number].filter(Boolean).join(', ') + (a.complement ? ` · ${a.complement}` : '');
  const l2 = [a.district, [a.city, a.state].filter(Boolean).join('/')].filter(Boolean).join(' · ');
  return [a.recipient, l1, l2, a.cep ? `CEP ${String(a.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2')}` : ''].filter(Boolean).map(esc).join('<br>');
};

// tabela das peças + totais
function resumo(p: Pedido) {
  const linhas = p.items.map((i) => {
    const det = [i.color, i.size && `Tam. ${i.size}`].filter(Boolean).map(esc).join(' · ');
    return `<tr>
      <td style="padding:12px 0;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:14px;line-height:1.45;color:${INK};">
        ${esc(i.name)}${det ? `<br><span style="font-size:12px;color:${MUTED};">${det}</span>` : ''}</td>
      <td align="center" style="padding:12px 8px;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:14px;color:${SOFT};white-space:nowrap;">${Number(i.qty)}x</td>
      <td align="right" style="padding:12px 0;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:14px;color:${INK};white-space:nowrap;">${brl(Number(i.unit_price) * Number(i.qty))}</td>
    </tr>`;
  }).join('');
  const linha = (rot: string, val: string, forte = false) => `<tr>
    <td colspan="2" style="padding:5px 0;font-family:${SANS};font-size:${forte ? 16 : 14}px;color:${forte ? INK : SOFT};${forte ? 'font-weight:bold;' : ''}">${rot}</td>
    <td align="right" style="padding:5px 0;font-family:${SANS};font-size:${forte ? 16 : 14}px;color:${INK};white-space:nowrap;${forte ? 'font-weight:bold;' : ''}">${val}</td></tr>`;
  const pg = pagamento(p);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td colspan="3" style="padding:0 0 6px;font-family:${SANS};font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${GOLD};font-weight:bold;">Pedido nº ${esc(p.number)}</td></tr>
    ${linhas}
    <tr><td colspan="3" style="height:8px;line-height:8px;font-size:0;">&nbsp;</td></tr>
    ${linha('Subtotal', brl(p.subtotal))}
    ${Number(p.discount) > 0 ? linha(`Desconto${p.coupon_code ? ` (${esc(p.coupon_code)})` : ''}`, '− ' + brl(p.discount)) : ''}
    ${p.delivery === 'entrega' ? linha(`Frete${p.shipping_service_name ? ` (${esc(p.shipping_service_name)})` : ''}`, Number(p.shipping) > 0 ? brl(p.shipping) : 'Grátis') : linha('Retirada na loja', 'Grátis')}
    ${linha('Total', brl(p.total), true)}
    ${pg ? `<tr><td colspan="3" style="padding:2px 0 0;font-family:${SANS};font-size:12px;color:${MUTED};">Pago com ${esc(pg)}</td></tr>` : ''}
  </table>`;
}

const caixa = (rotulo: string, corpo: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};border-radius:8px;">
  <tr><td style="padding:16px 18px;font-family:${SANS};font-size:14px;line-height:1.6;color:${INK};">
    <span style="display:block;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${GOLD};font-weight:bold;margin-bottom:4px;">${rotulo}</span>${corpo}</td></tr></table>`;

type Partes = { preheader: string; title: string; intro: string; destaque?: string; botao?: { texto: string; url: string }; corpo?: string; depois?: string };
function layout(l: Loja, x: Partes) {
  const fone = foneBR(l.whatsapp);
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only">
<title>${esc(x.title)}</title></head>
<body style="margin:0;padding:0;background:${CREAM};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(x.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};">
<tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:14px;overflow:hidden;">
    <tr><td style="background:#120F0B;line-height:0;">
      <img src="${BANNER}" width="600" alt="VS Imports" style="display:block;width:100%;max-width:600px;height:auto;border:0;">
    </td></tr>
    <tr><td style="height:3px;background:${GOLD};line-height:3px;font-size:0;">&nbsp;</td></tr>
    <tr><td style="padding:40px 44px 8px;font-family:${SERIF};color:${INK};">
      <h1 style="margin:0 0 16px;font-weight:normal;font-size:30px;line-height:1.15;">${esc(x.title)}</h1>
      <p style="margin:0;font-family:${SANS};font-size:16px;line-height:1.6;color:${SOFT};">${x.intro}</p>
    </td></tr>
    ${x.destaque ? `<tr><td style="padding:24px 44px 0;">${x.destaque}</td></tr>` : ''}
    ${x.botao ? `<tr><td align="left" style="padding:24px 44px 4px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="background:${INK};border-radius:4px;">
          <a href="${esc(x.botao.url)}" style="display:inline-block;padding:16px 30px;font-family:${SANS};font-size:15px;font-weight:bold;color:#F6E7C4;text-decoration:none;letter-spacing:.3px;">${esc(x.botao.texto)}</a>
        </td></tr></table>
    </td></tr>` : ''}
    ${x.corpo ? `<tr><td style="padding:28px 44px 8px;">${x.corpo}</td></tr>` : ''}
    ${x.depois ? `<tr><td style="padding:18px 44px 8px;font-family:${SANS};font-size:14px;line-height:1.6;color:${SOFT};">${x.depois}</td></tr>` : ''}
    <tr><td style="padding:24px 44px 0;"><div style="border-top:1px solid ${LINE};"></div></td></tr>
    <tr><td style="padding:22px 44px 34px;font-family:${SANS};font-size:12px;line-height:1.7;color:${MUTED};">
      Este e-mail é automático. Dúvidas sobre o pedido? Chame a gente no
      <a href="${esc(waLink(l, 'Oi! Tenho uma dúvida sobre o meu pedido.'))}" style="color:${GOLD};text-decoration:none;white-space:nowrap;">WhatsApp ${esc(fone)}</a>.<br><br>
      <span style="font-family:${SERIF};font-style:italic;font-size:15px;color:${INK};">VS Imports</span> · A loja que veste os artistas<br>
      ${esc(l.local)} · <a href="${esc(l.site)}" style="color:${GOLD};text-decoration:none;">visite o site</a>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

// versão em texto puro (melhora a entrega e aparece em leitores simples)
const texto = (linhas: (string | false | null | undefined)[]) => linhas.filter((x) => x !== false && x != null).join('\n');
const textoItens = (p: Pedido) => p.items.map((i) => `- ${i.qty}x ${i.name}${i.color ? ' ' + i.color : ''}${i.size ? ' ' + i.size : ''}: ${brl(i.unit_price * i.qty)}`).join('\n');

export function montar(tipo: Tipo, p: Pedido, l: Loja = LOJA_PADRAO): Email {
  const n = esc(p.number), entrega = p.delivery === 'entrega';
  const meusPedidos = `${l.site.replace(/\/$/, '')}/rastreio.html`;
  const rodapeTxt = `\nDúvidas? WhatsApp ${foneBR(l.whatsapp)} · ${l.site}\nVS Imports · ${l.local}`;

  if (tipo === 'pago') {
    const proximo = entrega
      ? 'Agora vamos separar e embalar suas peças. Assim que o pedido for postado, você recebe o código de rastreio por aqui.'
      : `Agora vamos separar suas peças. Avisamos por aqui assim que estiver tudo pronto para retirar na loja (${esc(l.local)}).`;
    return {
      subject: `Pagamento confirmado · pedido nº ${p.number}`,
      html: layout(l, {
        preheader: `Recebemos o pagamento do pedido nº ${p.number}. Obrigado pela compra!`,
        title: 'Pagamento confirmado',
        intro: `${ola(p)} Recebemos o pagamento do seu pedido <b style="color:${INK};">nº ${n}</b>. Obrigado por comprar na VS Imports! ${proximo}`,
        corpo: resumo(p) + (entrega && p.shipping_address ? `<div style="height:18px;"></div>` + caixa('Entrega em', enderecoHTML(p.shipping_address) + (p.shipping_days ? `<br><span style="color:${MUTED};font-size:13px;">Prazo estimado: até ${Number(p.shipping_days)} dias úteis após a postagem</span>` : '')) : ''),
        botao: { texto: 'Acompanhar meu pedido', url: meusPedidos },
      }),
      text: texto([`${primeiroNome(p.customer_name) ? `Oi, ${primeiroNome(p.customer_name)}!` : 'Oi!'} Recebemos o pagamento do seu pedido nº ${p.number}.`,
        entrega ? 'Assim que for postado, você recebe o código de rastreio por aqui.' : 'Avisamos quando estiver pronto para retirar na loja.',
        '', textoItens(p), `Total: ${brl(p.total)}`, '', `Acompanhe: ${meusPedidos}`, rodapeTxt]),
    };
  }

  if (tipo === 'enviado') {
    const cod = codigoRastreio(p.tracking_code);
    return {
      subject: `Seu pedido nº ${p.number} foi enviado`,
      html: layout(l, {
        preheader: `Código de rastreio: ${cod}`,
        title: 'Seu pedido está a caminho',
        intro: `${ola(p)} Seu pedido <b style="color:${INK};">nº ${n}</b> foi enviado${p.shipping_service_name ? ` por <b style="color:${INK};">${esc(p.shipping_service_name)}</b>` : ''}. Use o código abaixo para acompanhar a entrega.`,
        destaque: caixa('Código de rastreio', `<span style="font-family:'Courier New',monospace;font-size:20px;letter-spacing:1px;font-weight:bold;">${esc(cod)}</span>` +
          (p.shipping_days ? `<br><span style="color:${MUTED};font-size:13px;">Prazo estimado: até ${Number(p.shipping_days)} dias úteis</span>` : '')),
        botao: { texto: 'Rastrear meu pedido', url: linkRastreio(cod) },
        corpo: p.shipping_address ? caixa('Endereço de entrega', enderecoHTML(p.shipping_address)) : '',
        depois: 'A primeira movimentação pode levar até 1 dia útil para aparecer no rastreio. Se algo parecer errado no endereço, fale com a gente no WhatsApp o quanto antes.',
      }),
      text: texto([`Seu pedido nº ${p.number} foi enviado.`, `Código de rastreio: ${cod}`, `Rastrear: ${linkRastreio(cod)}`,
        p.shipping_days ? `Prazo estimado: até ${p.shipping_days} dias úteis` : null, rodapeTxt]),
    };
  }

  if (tipo === 'retirada') {
    return {
      subject: `Seu pedido nº ${p.number} está pronto para retirar`,
      html: layout(l, {
        preheader: 'Suas peças estão separadas esperando por você na loja.',
        title: 'Pronto para retirar',
        intro: `${ola(p)} Suas peças do pedido <b style="color:${INK};">nº ${n}</b> estão separadas e esperando por você na loja.`,
        destaque: caixa('Onde e quando', `VS Imports · ${esc(l.local)}<br>${esc(l.horario)}<br><span style="color:${MUTED};font-size:13px;">Leve um documento com foto ou informe o número do pedido.</span>`),
        botao: { texto: 'Combinar a retirada no WhatsApp', url: waLink(l, `Oi! Quero combinar a retirada do pedido nº ${p.number}.`) },
        corpo: resumo(p),
        depois: 'Se outra pessoa for retirar por você, mande o nome dela no WhatsApp antes.',
      }),
      text: texto([`Seu pedido nº ${p.number} está pronto para retirar na loja.`, `${l.local} · ${l.horario}`,
        'Leve um documento com foto ou informe o número do pedido.', '', textoItens(p), rodapeTxt]),
    };
  }

  // entregue (ou retirado na loja)
  return {
    subject: entrega ? `Pedido nº ${p.number} entregue` : `Obrigado pela compra · pedido nº ${p.number}`,
    html: layout(l, {
      preheader: 'Esperamos que você curta as peças!',
      title: entrega ? 'Seu pedido chegou' : 'Obrigado pela compra',
      intro: `${ola(p)} ${entrega ? `Seu pedido <b style="color:${INK};">nº ${n}</b> foi entregue.` : `Seu pedido <b style="color:${INK};">nº ${n}</b> foi retirado na loja.`} Esperamos que você curta as peças!`,
      destaque: caixa('Trocas', `Não serviu ou não era bem o que você esperava? Você pode trocar em até <b>7 dias</b> ${entrega ? 'após o recebimento' : 'após a compra'}, na loja ou pelo WhatsApp.`),
      botao: { texto: 'Ver os lançamentos', url: l.site },
      depois: `Poste com a peça e marque <a href="https://www.instagram.com/vsimpoorts__" style="color:${GOLD};text-decoration:none;">@vsimpoorts__</a> no Instagram: a gente adora repostar.`,
    }),
    text: texto([entrega ? `Seu pedido nº ${p.number} foi entregue.` : `Obrigado pela compra! Pedido nº ${p.number}.`,
      'Trocas em até 7 dias, na loja ou pelo WhatsApp.', `Novidades: ${l.site}`, rodapeTxt]),
  };
}

// aviso para a loja a cada venda paga (site, balcão, Instagram, WhatsApp)
const ONDE: Record<string, string> = { site: 'no site', loja: 'no balcão', instagram: 'pelo Instagram', whatsapp: 'pelo WhatsApp' };
export function avisoLoja(p: Pedido, l: Loja = LOJA_PADRAO): Email {
  const pg = pagamento(p), site = !p.channel || p.channel === 'site';
  const onde = ONDE[p.channel || 'site'] || 'no site';
  const cliente = p.customer_name ? esc(p.customer_name) : '';
  const intro = site
    ? `<b style="color:${INK};">${cliente || 'Cliente'}</b> pagou o pedido <b style="color:${INK};">nº ${esc(p.number)}</b> pelo site. ${p.delivery === 'entrega' ? 'Gere a etiqueta de envio no painel.' : 'O cliente vai retirar na loja.'}`
    : `${p.vendedor ? `<b style="color:${INK};">${esc(p.vendedor)}</b> registrou` : 'Foi registrada'} uma venda ${onde}: pedido <b style="color:${INK};">nº ${esc(p.number)}</b>${cliente ? ` para <b style="color:${INK};">${cliente}</b>` : ''}.`;
  return {
    subject: `Nova venda ${onde} · pedido nº ${p.number} · ${brl(p.total)}`,
    html: layout(l, {
      preheader: `${p.customer_name || 'Cliente'} · ${brl(p.total)}${pg ? ' · ' + pg : ''}${p.vendedor ? ' · ' + p.vendedor : ''}`,
      title: `Nova venda ${onde}`,
      intro,
      corpo: resumo(p) + (p.delivery === 'entrega' && p.shipping_address ? `<div style="height:18px;"></div>` + caixa('Enviar para', enderecoHTML(p.shipping_address)) : ''),
      botao: { texto: 'Abrir o painel', url: `${l.site.replace(/\/$/, '')}/admin.html#pedidos` },
    }),
    text: texto([`Nova venda ${onde}: pedido nº ${p.number}, ${brl(p.total)}.`, `Cliente: ${p.customer_name || '-'}`, p.vendedor ? `Vendedor: ${p.vendedor}` : null, '', textoItens(p)]),
  };
}
