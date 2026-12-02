import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { capturarAlvo, type ContextoVisual } from './capturar-visual';

const contexto: ContextoVisual = { modo:'ensaio', plano:'WP local', tipo:'wordpress', serie:'/', ponto:'local', artefato_sha256:null };

test('publica quadros durante a navegação, preserva os relógios e filtra os campos de rede', async () => {
  const pasta = mkdtempSync(join(tmpdir(), 'uq-visual-teste-'));
  const imagem = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
  const server = Bun.serve({ hostname:'127.0.0.1', port:0, fetch(request) {
    if (new URL(request.url).pathname === '/capa.svg') return new Response(imagem, { headers:{'content-type':'image/svg+xml'} });
    if (new URL(request.url).pathname === '/app.css') return new Response('body {color: navy}', {headers:{'content-type':'text/css'}});
    return new Response('<link rel="stylesheet" href="/app.css?chave=segredo-local"><main>Site de ensaio<img src="/capa.svg"></main>', {headers:{'content-type':'text/html'}});
  } });
  const browser = await chromium.launch();
  try {
    const json = join(pasta, 'local', 'manifest.json');
    const captura = capturarAlvo({ provedor:'local', pasta, url:server.url.href, contexto, navegador:browser });
    // Evite que o matcher assíncrono do executor espere a conclusão antes de observar o manifesto.
    void captura.catch(() => {});
    let viuQuadroAoVivo = false;
    for (let i = 0; i < 250; i++) {
      if (await Bun.file(json).exists()) {
        const m = await Bun.file(json).json();
        if (m.estado === 'capturando' && m.frames.length) { viuQuadroAoVivo = true; break; }
        if (m.estado !== 'capturando') break;
      }
      await Bun.sleep(20);
    }
    const m = await captura;
    expect(m.estado).toBe('concluido');
    expect(viuQuadroAoVivo).toBe(true);
    expect(Date.parse(m.inicio!)).toBeLessThanOrEqual(Date.now());
    expect(m.frames.length).toBeGreaterThan(0);
    expect(m.frames[0]!.ms).toBeGreaterThanOrEqual(0);
    expect(m.frames.map(f => f.ms)).toEqual(m.frames.map(f => f.ms).sort((a,b) => a-b));
    for (const f of m.frames) expect(readFileSync(join(pasta, 'local', 'frames', f.arquivo)).subarray(0, 2)).toEqual(Buffer.from([255,216]));
    expect(m.eventos.ultimo).toBeGreaterThanOrEqual(m.eventos.load!);
    expect(m.recursos.some(r => r.nome === 'app.css' && r.fim >= r.inicio)).toBe(true);
    expect(m.recursos.find(r => r.nome === 'capa.svg')?.bytes_corpo_codificado).toBe(Buffer.byteLength(imagem));
    expect(m.recursos.find(r => r.nome === 'app.css')).not.toHaveProperty('bytes_corpo_codificado');
    expect(readFileSync(json,'utf8')).not.toContain('segredo-local');
  } finally {
    await browser.close();
    await server.stop(true);
    rmSync(pasta, {recursive:true,force:true});
  }
}, 30_000);

test('uma sonda que perde o instante UTC registra falha antes da navegação', async () => {
  const pasta = mkdtempSync(join(tmpdir(), 'uq-visual-horario-'));
  try {
    await expect(capturarAlvo({ provedor:'local', pasta, url:'http://127.0.0.1/', contexto, em:'2020-01-01T00:00:00Z' }))
      .rejects.toThrow('perdeu o instante');
    const m = await Bun.file(join(pasta,'local','manifest.json')).json();
    expect(m).toMatchObject({estado:'erro', inicio:null, frames:[], programado_para:'2020-01-01T00:00:00.000Z'});
  } finally { rmSync(pasta, {recursive:true,force:true}); }
}, 30_000);
