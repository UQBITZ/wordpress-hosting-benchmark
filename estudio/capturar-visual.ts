/** Captura separada do benchmark oficial. Cada instante é do compositor do Chromium. */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { medir } from '../medicao/visita-repetida';
import type { lerConfig } from './servidor';

type Config = ReturnType<typeof lerConfig>;
export type ContextoVisual = Pick<Config, 'modo' | 'tipo' | 'serie' | 'ponto' | 'artefato_sha256'> & { plano: string };
interface Opcoes {
  provedor: string;
  url: string;
  pasta: string;
  contexto: ContextoVisual;
  navegador?: Browser;
  aguardarInicio?: () => Promise<void>;
  em?: string;
}
type Estado = 'capturando' | 'concluido' | 'erro';
interface Eventos { fcp: number | null; dcl: number | null; load: number | null; ultimo: number | null }
interface Recurso { nome: string; tipo: string; inicio: number; fim: number; bytes_corpo_codificado?: number }

async function esperarBarreira(aguardar: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      aguardar(),
      new Promise<never>((_, rejeitar) => {
        timer = setTimeout(() => rejeitar(new Error('Outra câmera da rodada não ficou pronta.')), 30_000);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

export async function capturarAlvo(op: Opcoes) {
  const { provedor, contexto } = op;
  const url = new URL(op.url);
  const horario = op.em === undefined ? null : Date.parse(op.em);
  if (op.em !== undefined && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(op.em) ||
      horario === null || !Number.isFinite(horario) || new Date(horario).toISOString() !== op.em.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z'))) {
    throw new Error('Use um instante UTC completo em --em, por exemplo 2026-12-08T18:00:00Z.');
  }
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(provedor) || url.username || url.password || url.search || url.hash ||
      url.pathname !== contexto.serie) throw new Error('Identificação ou página incompatível com a sessão.');
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (contexto.modo === 'ensaio' ? !local || !['http:', 'https:'].includes(url.protocol)
    : contexto.modo !== 'medicao' || url.protocol !== 'https:' || url.port || !url.hostname.endsWith('.uqbitz.dev')) {
    throw new Error('Esta origem não pertence ao laboratório selecionado.');
  }
  mkdirSync(op.pasta, { recursive: true });
  const destino = join(op.pasta, provedor);
  mkdirSync(destino); // Reserva exclusiva da câmera. Nova navegação usa outra pasta de rodada.
  const dirFrames = join(destino, 'frames');
  mkdirSync(dirFrames);
  const viewport = { width: 1366, height: 768 };
  const quadros: { epocaMs: number; arquivo: string }[] = [];
  let inicioMs: number | null = null;
  let eventos: Eventos = { fcp:null, dcl:null, load:null, ultimo:null };
  let recursos: Recurso[] = [];
  let totalRecursos = 0;
  let versao: string | null = null;
  let erroDeGravacao = false;
  let ativa = true;
  let atualizacao: ReturnType<typeof setTimeout> | undefined;
  function publicar(estado: Estado) {
    const zero = inicioMs;
    const frames = zero === null ? [] : quadros.filter(q => q.epocaMs >= zero)
      .map(q => ({ ms: Math.round((q.epocaMs - zero) * 10) / 10, arquivo: q.arquivo }));
    const manifesto = {
      schema:'uqbitz-visual@1', provedor, origem:'playwright', estado,
      modo:contexto.modo, plano:contexto.plano, tipo:contexto.tipo, serie:contexto.serie,
      ponto:contexto.ponto, artefato_sha256:contexto.artefato_sha256, navegador:versao, viewport,
      programado_para:horario === null ? null : new Date(horario).toISOString(),
      inicio:zero === null ? null : new Date(zero).toISOString(), frames, eventos, recursos, total_recursos:totalRecursos,
    };
    const tmp = join(destino, 'manifest.tmp');
    writeFileSync(tmp, JSON.stringify(manifesto));
    renameSync(tmp, join(destino, 'manifest.json'));
    return manifesto;
  }
  let browser: Browser | undefined;
  let sessao: Awaited<ReturnType<Browser['newContext']>> | undefined;
  try {
    browser = op.navegador ?? await chromium.launch();
    versao = browser.version();
    sessao = await browser.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: false });
    await sessao.addInitScript(() => performance.setResourceTimingBufferSize(2000));
    const page = await sessao.newPage();
    const cdp = await sessao.newCDPSession(page);
    let disparada = false;
    function agendarPublicacao() {
      if (inicioMs === null || atualizacao !== undefined) return;
      atualizacao = setTimeout(() => {
        atualizacao = undefined;
        if (!ativa) return;
        try { publicar('capturando'); } catch { erroDeGravacao = true; }
      }, 60);
    }
    // Leia o relógio e os marcos do documento que a sonda está mostrando.
    function atualizarMarcos() {
      if (!disparada || page.url() !== url.href) return;
      void page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        return { zero: performance.timeOrigin, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
          dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd };
      }).then(m => {
        if (!ativa) return;
        inicioMs = m.zero;
        eventos = { fcp: m.fcp ?? eventos.fcp, dcl: m.dcl || eventos.dcl, load: m.load || eventos.load, ultimo: null };
        agendarPublicacao();
      }).catch(() => { /* O resultado final confirma o documento e recupera o relógio. */ });
    }
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) atualizarMarcos(); });
    page.on('domcontentloaded', atualizarMarcos);
    page.on('load', atualizarMarcos);
    cdp.on('Page.screencastFrame', frame => {
      // A confirmação mantém o compositor livre mesmo quando um frame não tem timestamp.
      void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
      const timestamp = frame.metadata.timestamp;
      if (!ativa || !disparada || erroDeGravacao || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return;
      const epocaMs = timestamp * 1000;
      if (epocaMs <= (quadros.at(-1)?.epocaMs ?? 0)) return;
      const arquivo = String(quadros.length + 1).padStart(6, '0') + '.jpg';
      try {
        writeFileSync(join(dirFrames, arquivo), Buffer.from(frame.data, 'base64'), {flag:'wx'});
        quadros.push({ epocaMs, arquivo });
        agendarPublicacao();
      } catch { erroDeGravacao = true; }
    });
    await cdp.send('Page.startScreencast', { format:'jpeg', quality:78, maxWidth:880, maxHeight:496, everyNthFrame:1 });
    publicar('capturando');
    if (op.aguardarInicio) await esperarBarreira(op.aguardarInicio);
    if (horario !== null) {
      const espera = horario - Date.now();
      if (espera <= 0) throw new Error('A preparação perdeu o instante de início. Escolha outra janela para todos os participantes.');
      await Bun.sleep(new Date(horario));
    }
    disparada = true;
    const m = await medir(page, url.href);
    const detalhes = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const entradas = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter(e => e.responseEnd > 0).sort((a,b) => a.startTime - b.startTime);
      const itens: Recurso[] = [{ nome:'Documento HTML', tipo:'documento', inicio:0, fim:nav.responseEnd }];
      for (const e of entradas) {
        // Nomes de arquivos públicos apenas. Não expor host, caminho, query ou fragmento.
        const caminho = URL.canParse(e.name) ? new URL(e.name).pathname : '';
        const base = caminho.split('/').at(-1) ?? '';
        const nome = /^[a-z0-9][a-z0-9_.-]{0,79}\.[a-z0-9]{1,8}$/i.test(base) ? base : 'Recurso';
        const recurso: Recurso = { nome, tipo:e.initiatorType, inicio:e.startTime, fim:e.responseEnd };
        const tipoConteudo = (e as PerformanceResourceTiming & { contentType?: string }).contentType;
        const imagem = tipoConteudo?.startsWith('image/') || e.initiatorType === 'img' || e.initiatorType === 'image' ||
          /\.(?:avif|bmp|gif|ico|jpe?g|png|svgz?|tiff?|webp)$/i.test(base);
        if (imagem && e.encodedBodySize > 0) recurso.bytes_corpo_codificado = e.encodedBodySize;
        itens.push(recurso);
      }
      return { inicio:performance.timeOrigin, itens, total:1 + entradas.length };
    });
    await cdp.send('Page.stopScreencast');
    ativa = false;
    inicioMs = detalhes.inicio;
    if (erroDeGravacao || !quadros.some(q => q.epocaMs >= detalhes.inicio)) throw new Error('Não foi possível gravar quadros temporizados desta navegação.');
    eventos = { fcp:m.fcp_ms, dcl:m.dom_content_loaded_ms, load:m.load_ms, ultimo:m.fully_loaded_ms };
    recursos = detalhes.itens;
    totalRecursos = detalhes.total;
    return publicar('concluido');
  } catch (e) {
    ativa = false;
    publicar('erro');
    throw e;
  } finally {
    clearTimeout(atualizacao);
    await sessao?.close().catch(() => {});
    if (!op.navegador) await browser?.close().catch(() => {});
  }
}

/** Solta os contextos juntos depois que todos os gravadores estão prontos. */
export async function capturarGrupo(config: Config, origens: ReadonlyMap<string,string>, pasta: string) {
  const navegador = await chromium.launch();
  const barreira = Promise.withResolvers<void>();
  void barreira.promise.catch(() => {});
  let prontos = 0;
  const aguardarInicio = () => {
    if (++prontos === config.alvos.length) barreira.resolve();
    return barreira.promise;
  };
  const limite = setTimeout(() => barreira.reject(new Error('Tempo excedido ao preparar as janelas da rodada.')), 30000);
  try {
    return await Promise.allSettled(config.alvos.map(async alvo => {
      try {
        const { modo, tipo, serie, ponto, artefato_sha256 } = config;
        return await capturarAlvo({ provedor:alvo.provedor, url:new URL(serie, origens.get(alvo.provedor)).href,
          pasta, navegador, aguardarInicio, contexto:{ modo, plano:alvo.plano, tipo, serie, ponto, artefato_sha256 } });
      } catch (erro) {
        barreira.reject(erro);
        throw erro;
      }
    }));
  } finally {
    clearTimeout(limite);
    await navegador.close();
  }
}
