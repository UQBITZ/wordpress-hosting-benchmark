import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser } from 'playwright';
import { medir } from './visita-repetida';

const servidor = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    switch (new URL(req.url).pathname) {
      case '/':
        return new Response('<script>addEventListener("load", () => setTimeout(() => fetch("/tardio").then(r => r.text()), 1000))</script>', { headers: { 'content-type': 'text/html' } });
      case '/tardio':
        await Bun.sleep(1800);
        return new Response('concluído');
      default:
        return new Response('ausente', { status: 404 });
    }
  },
});
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => {
  try { await browser?.close(); } finally { await servidor.stop(true); }
});

test('o recurso tardio reinicia a janela e a espera de dois segundos fica fora da duração', async () => {
  const page = await browser.newPage();
  try {
    const inicio = performance.now();
    const leitura = await medir(page, String(servidor.url));
    const decorrido = performance.now() - inicio;
    const fimDoRecurso = await page.evaluate(() => performance.getEntriesByName(location.origin + '/tardio').at(-1)?.toJSON().responseEnd);
    expect(fimDoRecurso).toBeGreaterThanOrEqual(2700);
    expect(leitura.fully_loaded_ms).toBeCloseTo(fimDoRecurso, 0);
    expect(decorrido - leitura.fully_loaded_ms).toBeGreaterThanOrEqual(1950);
  } finally { await page.close(); }
}, 20_000);

test('uma página 404 interrompe a leitura', async () => {
  const page = await browser.newPage();
  try {
    await expect(medir(page, new URL('/ausente', servidor.url).href)).rejects.toThrow('HTTP 404');
  } finally { await page.close(); }
});
