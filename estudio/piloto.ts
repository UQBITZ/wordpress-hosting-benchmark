import { renameSync, writeFileSync } from 'node:fs';
import type { Browser } from 'playwright';

const viewport = { width: 1366, height: 768 };

export function ordemDaRodada(ids: string[], indice: number) {
  const deslocamento = indice % ids.length;
  return [...ids.slice(deslocamento), ...ids.slice(0,deslocamento)];
}

export function salvar(arquivo: string, valor: unknown) {
  writeFileSync(arquivo + '.tmp', JSON.stringify(valor, null, 2) + '\n');
  renameSync(arquivo + '.tmp', arquivo);
}

export async function paginaLimpa(browser: Browser) {
  const contexto = await browser.newContext({ viewport, deviceScaleFactor:1 });
  try {
    await contexto.addInitScript(() => {
      performance.setResourceTimingBufferSize(2000);
      new PerformanceObserver(lista => {
        const entrada = lista.getEntries().at(-1);
        if (entrada) (window as Window & { __lcp?: number }).__lcp = entrada.startTime;
      }).observe({ type:'largest-contentful-paint', buffered:true });
    });
    return await contexto.newPage();
  } catch (erro) {
    await contexto.close().catch(() => {});
    throw erro;
  }
}
