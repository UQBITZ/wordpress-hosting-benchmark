import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import type { lerConfig } from './servidor';

type Config = ReturnType<typeof lerConfig>;
export interface OpcoesVisuais { pasta?: string }
const frameSeguro = /^\d{1,8}\.jpg$/;
const semCache = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const ms = (valor: unknown): valor is number => typeof valor === 'number' && Number.isFinite(valor) && valor >= 0;
const objeto = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
function arquivoInterno(base: string, caminho: string) {
  if (!lstatSync(caminho).isFile() || !realpathSync(caminho).startsWith(realpathSync(base) + sep)) throw new Error('Arquivo fora da sessão.');
  return caminho;
}

export function rotasVisuais(config: Config, op: OpcoesVisuais) {
  const pasta = op.pasta && resolve(op.pasta);
  const sessao = pasta ? basename(pasta) : 'sem-captura';
  function linha(alvo: Config['alvos'][number]) {
    const base = { provedor: alvo.provedor, nome: alvo.nome };
    const caminho = pasta && join(pasta, alvo.provedor, 'manifest.json');
    if (!pasta || !caminho || !existsSync(caminho)) return { ...base, estado: 'aguardando' };
    try {
      const m = objeto(JSON.parse(readFileSync(arquivoInterno(pasta, caminho), 'utf8')));
      if (m.schema !== 'uqbitz-visual@1' || m.provedor !== alvo.provedor || m.plano !== alvo.plano || m.tipo !== config.tipo ||
          m.serie !== config.serie || m.ponto !== config.ponto || m.artefato_sha256 !== config.artefato_sha256) throw Error();
      if (m.origem !== 'playwright' || m.modo !== config.modo) throw Error();
      if (m.estado === 'erro') return { ...base, estado: 'erro', detalhe: 'O instrumento não completou a captura.' };
      if (m.estado !== 'concluido' && m.estado !== 'capturando') throw Error();
      if (m.inicio !== null && (typeof m.inicio !== 'string' || !Number.isFinite(Date.parse(m.inicio)))) throw Error();
      if (!Array.isArray(m.frames)) throw Error();
      const frames = m.frames.map(f => {
        const { ms: tempo, arquivo } = objeto(f);
        if (!ms(tempo) || typeof arquivo !== 'string' || !frameSeguro.test(arquivo)) throw Error();
        return { ms: tempo, arquivo };
      });
      if ((m.estado === 'concluido' && !frames.length) || frames.some((f,i) => i > 0 && f.ms < frames[i-1]!.ms)) throw Error();
      const marcos = objeto(m.eventos), eventos: Record<string,number|null> = {};
      for (const k of ['fcp','dcl','load','ultimo']) eventos[k] = ms(marcos[k]) ? marcos[k] as number : null;
      const recursos = (Array.isArray(m.recursos) ? m.recursos : []).flatMap(item => {
        const r = objeto(item);
        if (!ms(r.inicio) || !ms(r.fim) || r.fim < r.inicio || typeof r.nome !== 'string' || typeof r.tipo !== 'string') return [];
        const bytes = r.bytes_corpo_codificado;
        return [{ nome: r.nome.slice(0,90), tipo:r.tipo.slice(0,25), inicio:r.inicio, fim:r.fim,
          ...(m.origem === 'playwright' && typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes > 0
            ? { bytes_corpo_codificado:bytes } : {}) }];
      });
      const manifest = { schema:m.schema, origem:m.origem, inicio:m.inicio, frames, eventos, recursos,
        recursos_total: Number(m.recursos_total ?? m.total_recursos) || recursos.length };
      return { ...base, estado: m.estado === 'concluido' ? 'pronto' : 'capturando', manifest };
    } catch {
      return { ...base, estado: 'erro', detalhe: 'Arquivo visual incompleto ou incompatível com a rodada.' };
    }
  }

  return (req: Request, url: URL): Response => {
    const caminho = url.pathname;
    if (caminho === '/visual/capturar') return new Response(null,{status:405});
    if (req.method !== 'GET') return new Response(null, { status:405 });
    if (caminho === '/visual' || caminho === '/visual/') return new Response(Bun.file(join(import.meta.dir,'visual.html')), { headers:semCache });
    if (caminho === '/visual/estado') {
      return Response.json({ titulo:config.titulo, modo:config.modo, permiteCaptura:false, sessao, ocupada:false, linhas:config.alvos.map(linha) }, { headers:semCache });
    }
    const [,area,frame,id,nome,...resto] = caminho.split('/');
    const alvo = config.alvos.find(a => a.provedor === id);
    if (pasta && area === 'visual' && frame === 'frame' && !resto.length && alvo && nome && frameSeguro.test(nome)) {
      if (url.searchParams.has('v') && url.searchParams.get('v') !== sessao) return new Response(null,{status:410});
      const leitura = linha(alvo);
      if ('manifest' in leitura && leitura.manifest.frames.some(f => f.arquivo === nome)) {
        try {
          const a = arquivoInterno(pasta,join(pasta,alvo.provedor,'frames',nome));
          return new Response(Bun.file(a),{ headers:{ ...semCache, 'content-type':'image/jpeg' } });
        } catch { /* O transporte pode ainda estar espelhando o JPEG. */ }
      }
    }
    return new Response(null,{status:404});
  };
}
