import type { Page, Request as Requisicao } from 'playwright';

const TIMEOUT = 120_000;

export async function medir(page: Page, url: string) {
  const limite = performance.now() + TIMEOUT;
  const emVoo = new Set<Requisicao>();
  let mudou = () => {};
  let encerrada = false;
  let janela: ReturnType<typeof setTimeout> | undefined;
  let prazo: ReturnType<typeof setTimeout> | undefined;
  const iniciou = (req: Requisicao) => { emVoo.add(req); mudou(); };
  const terminou = (req: Requisicao) => { if (emVoo.delete(req)) mudou(); };
  const encerrou = () => { encerrada = true; mudou(); };
  // Há pedidos que começam antes do load e só terminam durante a observação.
  page.on('request', iniciou);
  page.on('requestfinished', terminou);
  page.on('requestfailed', terminou);
  page.on('close', encerrou);
  page.on('crash', encerrou);
  try {
    const resposta = await page.goto(url, { waitUntil: 'load', timeout: TIMEOUT });
    if (resposta?.status() !== 200 || new URL(page.url()).href !== new URL(url).href) {
      throw new Error(`A página esperada não carregou no endereço definido (HTTP ${resposta?.status() ?? 'ausente'}).`);
    }
    // A primeira janela começa após o load. Cada pedido posterior reinicia a contagem.
    await new Promise<void>((resolve, reject) => {
      mudou = () => {
        clearTimeout(janela);
        if (encerrada) reject(new Error('A página encerrou durante a medição.'));
        else if (emVoo.size === 0) janela = setTimeout(resolve, 2000);
      };
      prazo = setTimeout(() => reject(new Error('A página não atingiu dois segundos sem tráfego no prazo.')), Math.max(0, limite - performance.now()));
      mudou();
    });
  } finally {
    clearTimeout(janela);
    clearTimeout(prazo);
    page.off('request', iniciou);
    page.off('requestfinished', terminou);
    page.off('requestfailed', terminou);
    page.off('close', encerrou);
    page.off('crash', encerrou);
  }
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    const recursos = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    const lcp = (window as unknown as { __lcp?: number }).__lcp;
    return {
      ttfb_ms: nav.responseStart - nav.startTime,
      fcp_ms: fcp ? fcp.startTime : null,
      lcp_ms: lcp ?? null,
      dom_content_loaded_ms: nav.domContentLoadedEventEnd - nav.startTime,
      load_ms: nav.loadEventEnd - nav.startTime,
      fully_loaded_ms: Math.max(nav.loadEventEnd, nav.responseEnd, ...recursos.map((r) => r.responseEnd)) - nav.startTime,
      bytes_transferidos: nav.transferSize + recursos.reduce((s, r) => s + r.transferSize, 0),
      requisicoes: 1 + recursos.length,
      recursos_do_cache: recursos.filter((r) => r.transferSize === 0 && r.decodedBodySize > 0).length,
    };
  });
}
