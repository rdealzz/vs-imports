// Deixa as fotos das peças leves. Chamada pelo banco (public.fotos_otimizar, via pg_net), uma foto por vez:
//   header x-fotos-token + { path }
// - cria a miniatura <nome>-sm.jpg (480 px de largura) para cards, sacola e busca;
// - JPEG pesado (foto do iPhone em 2000 px) ganha uma versão de 1600 px no lugar dela na peça.
//   O arquivo original continua no Storage (nada é apagado).
// Grava product_images.thumb_path (e o path novo, quando troca).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { decode } from 'npm:imagescript@4.3.0';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const igual = (a: string, b: string) => {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0 && a.length > 0;
};
const THUMB = 480, GRANDE = 1600, PESADO = 350 * 1024;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: t } = await admin.rpc('fotos_token');
  if (!igual(req.headers.get('x-fotos-token') || '', String(t || ''))) return json({ error: 'acesso_negado' }, 403);
  const body = await req.json().catch(() => ({}));
  const path = String(body.path || '');
  if (!/^[a-z0-9-]{1,80}\/[\w.-]{1,120}\.(jpe?g|webp|png)$/i.test(path)) return json({ error: 'caminho_invalido' }, 400);
  const { data: row } = await admin.from('product_images').select('path, thumb_path').eq('path', path).maybeSingle();
  if (!row) return json({ error: 'foto_nao_cadastrada' }, 404);
  if (row.thumb_path) return json({ ok: true, ja_tinha: true });
  try {
    const { data: file, error } = await admin.storage.from('produtos').download(path);
    if (error || !file) throw new Error('download: ' + (error?.message || 'vazio'));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const base = path.replace(/\.[^.]+$/, '');
    const up = async (p: string, b: Uint8Array) => {
      const { error: e } = await admin.storage.from('produtos').upload(p, b, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: true });
      if (e) throw new Error('upload: ' + e.message);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const im: any = await decode(bytes);
    const w = im.width, h = im.height, lado = Math.max(w, h);
    let novo: string | null = null;
    if (/\.jpe?g$/i.test(path) && (bytes.length > PESADO || lado > GRANDE)) {
      const k = Math.min(1, GRANDE / lado);
      const g = im.clone().resize(Math.round(w * k), Math.round(h * k));
      const out: Uint8Array = await g.encodeJPEG({ quality: 80 });
      if (out.length < bytes.length * 0.85) { novo = `${base}-1600.jpg`; await up(novo, out); }
    }
    const sm = im.resize(THUMB, Math.round(h * THUMB / w));
    const thumbBytes: Uint8Array = await sm.encodeJPEG({ quality: 76 });
    const thumb = `${base}-sm.jpg`;
    await up(thumb, thumbBytes);
    const { error: ue } = await admin.from('product_images').update({ thumb_path: thumb, ...(novo ? { path: novo } : {}) }).eq('path', path);
    if (ue) throw new Error('banco: ' + ue.message);
    return json({ ok: true, de_kb: Math.round(bytes.length / 1024), thumb_kb: Math.round(thumbBytes.length / 1024), trocou: !!novo });
  } catch (e) {
    console.error('foto-miniatura', path, e);
    return json({ error: 'falha', msg: String((e as Error).message || e).slice(0, 200) }, 500);
  }
});
