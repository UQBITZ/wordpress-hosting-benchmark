import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { servirEpisodio } from './episodio';
import { lerConfig } from './servidor';

const config = lerConfig(await Bun.file(join(import.meta.dir,'ensaio.json')).json());
const origens = Object.fromEntries(config.alvos.map(a => [a.provedor,'http://127.0.0.1:8088']));

test('OBS e operador veem a mesma sessão sem iniciar ao abrir e links antigos não repetem a rodada', async () => {
  const raiz = mkdtempSync(join(tmpdir(),'uq-episodio-'));
  const servidor = servirEpisodio(config,origens,raiz,0,'Ensaio de rotas');
  const url = servidor.url;
  const estado = () => fetch(new URL('/episodio/estado',url)).then(r => r.json());
  const post = (origem: string, sessao: string) => fetch(new URL('/episodio/iniciar',url),{
    method:'POST',headers:{origin:origem,'content-type':'application/json'},body:JSON.stringify({sessao}),
  });
  try {
    expect((await fetch(url)).status).toBe(200);
    expect((await fetch(url)).status).toBe(200);
    const inicial = await estado();
    expect(inicial).toMatchObject({fase:'pronto',leituras:0,falhas:0});
    expect((await fetch(new URL('/episodio/registro?sessao='+inicial.sessao,url))).status).toBe(409);
    const visuais = await (await fetch(new URL('/visual/estado',url))).json();
    expect(visuais.permiteCaptura).toBe(false);
    expect(visuais.linhas.every((l: {estado:string}) => l.estado === 'aguardando')).toBe(true);
    expect((await post('https://outro.example',inicial.sessao)).status).toBe(403);
    expect((await post(url.origin,'sessao-anterior')).status).toBe(409);
    expect((await fetch(new URL('/visual/capturar',url),{method:'POST'})).status).toBe(405);
    expect(await estado()).toEqual(inicial);
    expect(readdirSync(raiz)).toEqual([]);
  } finally {
    await servidor.stop(true);
    rmSync(raiz,{recursive:true,force:true});
  }
});

test('retoma uma gravação encerrada com os dados e quadros originais e valida o arquivo', async () => {
  const raiz = mkdtempSync(join(tmpdir(),'uq-retomar-')), sessao = 'episodio-teste';
  const pasta = join(raiz,sessao), sonda = 'Mac local';
  const inicio = '2026-12-01T11:00:00Z', fim = '2026-12-01T11:02:00Z';
  const tempos = Object.fromEntries(config.alvos.map((a,i) => [a.provedor,1000 + i*100]));
  const alvos = config.alvos.map(({provedor,nome,plano}) => ({provedor,nome,plano,origem:origens[provedor]}));
  const plano = {schema:'uqbitz-episodio@1',modo:'ensaio',ponto:config.ponto,serie:'/',artefato_sha256:null,sonda,inicio,alvos};
  const episodio = {schema:plano.schema,sessao,fase:'concluido',alvo:'',rodada:4,leituras:16,falhas:0,modo:plano.modo,
    alvos:alvos.map(({provedor,nome}) => ({provedor,nome})),visual:tempos,
    rodadas:[1,2,3,4].map(numero => ({numero,tempos})),inicio,fim};
  const abrir = () => servirEpisodio(config,origens,raiz,0,sonda,pasta);
  const guardar = (dados: unknown) => writeFileSync(join(pasta,'episodio.json'),JSON.stringify(dados));
  try {
    mkdirSync(pasta);
    writeFileSync(join(pasta,'plano.json'),JSON.stringify(plano));
    for (const a of alvos) {
      const dir = join(pasta,'visual-'+sessao,a.provedor);
      mkdirSync(join(dir,'frames'),{recursive:true});
      writeFileSync(join(dir,'frames','000001.jpg'),'quadro');
      writeFileSync(join(dir,'manifest.json'),JSON.stringify({schema:'uqbitz-visual@1',origem:'playwright',modo:plano.modo,
        provedor:a.provedor,plano:a.plano,tipo:config.tipo,serie:config.serie,ponto:config.ponto,artefato_sha256:null,
        estado:'concluido',inicio,frames:[{ms:0,arquivo:'000001.jpg'}],eventos:{ultimo:tempos[a.provedor]}}));
    }
    for (const r of episodio.rodadas) {
      const dir = join(pasta,'rodada-'+r.numero);
      mkdirSync(dir);
      for (const a of alvos) writeFileSync(join(dir,a.provedor+'.json'),JSON.stringify({dados:{fully_loaded_ms:tempos[a.provedor]}}));
    }
    guardar({...episodio,fase:'rodadas'});
    expect(abrir).toThrow('encerrado');
    guardar({...episodio,leituras:1});
    expect(abrir).toThrow('contagens');
    guardar(episodio);
    expect(() => servirEpisodio(config,origens,raiz,0,'Outra sonda',pasta)).toThrow('plano arquivado');
    const servidor = abrir();
    try {
      const get = (p: string) => fetch(new URL(p,servidor.url));
      expect(await (await get('/episodio/estado')).json()).toEqual({sessao,fase:'concluido',alvo:'',rodada:4,leituras:16,falhas:0});
      expect(await (await get('/episodio/resultado')).text()).toContain('1,300 s');
      const baixar = () => get('/episodio/registro?sessao='+sessao);
      expect((await get('/episodio/registro?sessao=episodio-anterior')).status).toBe(409);
      writeFileSync(join(pasta,'nao-incluir.txt'),'fora da captura');
      const resposta = await baixar();
      expect(resposta.headers.get('content-disposition')).toBe('attachment; filename="ensaio-'+sessao+'.json"');
      const registro = await resposta.json();
      expect(registro).toMatchObject({schema:'uqbitz-registro-episodio@1',modo:'ensaio',sessao});
      expect(Object.keys(registro.arquivos)).toHaveLength(22);
      expect(registro.arquivos['plano.json'].sha256_original).toBe(createHash('sha256').update(JSON.stringify(plano)).digest('hex'));
      expect(registro.arquivos['episodio.json'].dados.visual).toEqual(tempos);
      expect(registro.arquivos['rodada-3/local.json'].dados.dados.fully_loaded_ms).toBe(1000);
      expect(registro.arquivos['visual-'+sessao+'/local/manifest.json'].dados.origem).toBe('playwright');
      const leitura = join(pasta,'rodada-4/local.json');
      renameSync(leitura,leitura+'.copia');
      expect((await baixar()).status).toBe(409);
      symlinkSync(leitura+'.copia',leitura);
      expect((await baixar()).status).toBe(409);
      const replay = await (await get('/visual/estado')).json();
      expect(replay.linhas.map((l: {estado:string}) => l.estado)).toEqual(Array(4).fill('pronto'));
      expect(await (await get('/visual/frame/local/000001.jpg')).text()).toBe('quadro');
      expect(readdirSync(raiz)).toEqual([sessao]);
    } finally { await servidor.stop(true); }
    guardar({...episodio,fase:'erro',rodada:1,leituras:1,falhas:1,
      rodadas:[{numero:1,tempos:{local:null}}]});
    const parcial = abrir();
    try {
      const estado = await (await fetch(new URL('/episodio/estado',parcial.url))).json();
      expect(estado).toMatchObject({sessao,fase:'erro',rodada:1,leituras:1,falhas:1});
    } finally { await parcial.stop(true); }
  } finally { rmSync(raiz,{recursive:true,force:true}); }
});

test('a janela já aberta pelo OBS segue as fases, atualiza a tabela e recupera o fim ao reabrir', async () => {
  const browser = await chromium.launch();
  const estado = {sessao:'demo',fase:'pronto',leituras:0,falhas:0,alvo:'',rodada:0};
  let cargas = 0, disparos = 0;
  try {
    const pagina = await browser.newPage();
    const html = await Bun.file(join(import.meta.dir,'episodio.html')).text();
    await pagina.route('**/*', rota => {
      const request = rota.request();
      const caminho = new URL(request.url()).pathname;
      if (caminho === '/') return rota.fulfill({contentType:'text/html',body:html});
      if (caminho === '/episodio/estado') return rota.fulfill({json:estado});
      if (caminho === '/episodio/iniciar') disparos++;
      if (caminho === '/episodio/resultado') {
        if (request.isNavigationRequest()) cargas++;
        return rota.fulfill({contentType:'text/html',body:'<main>'+estado.leituras+' visitas</main>'});
      }
      return rota.fulfill({contentType:'text/html',body:'<main>Tomada</main>'});
    });
    await pagina.goto('http://episodio.test/');
    const tela = pagina.frameLocator('#painel').locator('main');
    await tela.getByText('Tomada',{exact:true}).waitFor();
    const ponteiro = pagina.locator('#ponteiro');
    const baixar = pagina.getByRole('button',{name:'Baixar registro',includeHidden:true});
    expect(await baixar.isHidden()).toBe(true);
    expect(await ponteiro.isHidden()).toBe(true);
    await pagina.mouse.move(45,20);
    await ponteiro.waitFor({state:'visible'});
    expect(await ponteiro.boundingBox()).toMatchObject({x:43,y:18});
    await pagina.mouse.move(300,170);
    expect(await ponteiro.boundingBox()).toMatchObject({x:298,y:168});
    expect(await ponteiro.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
    Object.assign(estado,{fase:'tomada',sessao:'rodada-1'});
    await pagina.locator('body[data-fase="tomada"]').waitFor();
    Object.assign(estado,{fase:'rodadas',leituras:1,rodada:1});
    await tela.getByText('1 visitas',{exact:true}).waitFor();
    await pagina.mouse.move(120,200);
    expect(await ponteiro.boundingBox()).toMatchObject({x:118,y:198});
    await pagina.keyboard.press('Tab');
    expect(await ponteiro.isHidden()).toBe(true);
    Object.assign(estado,{leituras:2});
    await tela.getByText('2 visitas',{exact:true}).waitFor();
    expect(cargas).toBe(1);
    Object.assign(estado,{fase:'concluido',leituras:16,rodada:4});
    await tela.getByText('16 visitas',{exact:true}).waitFor();
    expect(await baixar.isVisible()).toBe(true);
    await pagina.reload();
    await tela.getByText('16 visitas',{exact:true}).waitFor();
    expect(disparos).toBe(0);
  } finally { await browser.close(); }
},20_000);
