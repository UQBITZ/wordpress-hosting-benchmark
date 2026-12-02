import { basename, dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { platform, release } from 'node:os';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { medir } from '../medicao/visita-repetida';
import { capturarGrupo } from './capturar-visual';
import { lerOrigens } from './coletar';
import { htmlResultadoEpisodio, type DadosResultadoEpisodio } from './episodio-resultado';
import { ordemDaRodada, paginaLimpa, salvar } from './piloto';
import { rotasVisuais } from './rodada-visual';
import { lerConfig } from './servidor';

type Config = ReturnType<typeof lerConfig>;
type Fase = 'pronto' | 'tomada' | 'rodadas' | 'concluido' | 'erro';
interface Estado {
  sessao: string; fase: Fase; rodada: number; alvo: string; leituras: number; falhas: number;
}
const pausaMs = 2000;
const quantidadeRodadas = 4;
const semCache = { 'cache-control':'no-store', 'x-content-type-options':'nosniff' };
const utc = () => new Date().toISOString();

function registroDoEpisodio(raiz: string, sessao: string, dados: DadosResultadoEpisodio) {
  const pasta = join(realpathSync(raiz),sessao);
  if (realpathSync(pasta) !== pasta) throw new Error('Pasta de gravação inválida.');
  const arquivos: Record<string,{sha256_original:string; dados:unknown}> = {};
  function incluir(nome: string, obrigatorio: boolean) {
    const caminho = join(pasta,nome);
    if (!obrigatorio && !existsSync(caminho)) return;
    if (realpathSync(caminho) !== caminho || !statSync(caminho).isFile()) throw new Error('Arquivo de gravação inválido.');
    const bruto = readFileSync(caminho);
    arquivos[nome] = {sha256_original:createHash('sha256').update(bruto).digest('hex'), dados:JSON.parse(bruto.toString('utf8'))};
  }
  incluir('plano.json',true);
  incluir('episodio.json',true);
  for (const a of dados.alvos) {
    incluir('visual-'+sessao+'/'+a.provedor+'/manifest.json',dados.visual[a.provedor] != null);
    for (const r of dados.rodadas) incluir('rodada-'+r.numero+'/'+a.provedor+'.json',Object.hasOwn(r.tempos,a.provedor));
  }
  return {schema:'uqbitz-registro-episodio@1',sessao,modo:dados.modo,
    escopo:dados.modo === 'ensaio' ? 'Ensaio local da mesma instalação WordPress.' : 'Piloto pontual das hospedagens a partir da sonda informada.',
    arquivos};
}

function retomarEpisodio(caminho: string, raiz: string, config: Config, origens: Map<string,string>, sonda: string) {
  const sessao = basename(resolve(caminho));
  const pasta = realpathSync(caminho);
  if (!/^episodio-[a-zA-Z0-9]+$/.test(sessao) || pasta !== join(realpathSync(raiz),sessao)) {
    throw new Error('A pasta do episódio precisa estar dentro da pasta de gravações.');
  }
  function ler(nome: string) {
    const arquivo = join(pasta,nome);
    if (realpathSync(arquivo) !== arquivo) throw new Error('Arquivo do episódio fora da pasta.');
    return JSON.parse(readFileSync(arquivo,'utf8'));
  }
  const plano = ler('plano.json'), episodio = ler('episodio.json');
  const alvos = config.alvos.map(({provedor,nome,plano}) => ({provedor,nome,plano}));
  const planoCompativel = plano?.schema === 'uqbitz-episodio@1' && plano.modo === config.modo &&
    plano.ponto === config.ponto && plano.serie === config.serie && plano.artefato_sha256 === config.artefato_sha256 &&
    plano.sonda === sonda && Array.isArray(plano.alvos) && plano.alvos.length === alvos.length &&
    alvos.every((a,i) => {
      const alvo = plano.alvos[i];
      return alvo?.provedor === a.provedor && alvo.nome === a.nome && alvo.plano === a.plano && alvo.origem === origens.get(a.provedor);
    });
  if (!planoCompativel) throw new Error('O plano arquivado diverge da configuração, da sonda ou das origens.');
  const { fase, rodada, leituras, falhas, visual, rodadas, inicio, fim } = episodio;
  if (episodio.schema !== plano.schema || episodio.sessao !== sessao || episodio.modo !== plano.modo ||
      episodio.alvo !== '' || (episodio.sonda !== undefined && episodio.sonda !== plano.sonda) ||
      (fase !== 'concluido' && fase !== 'erro') || inicio !== plano.inicio || !Number.isFinite(Date.parse(inicio)) ||
      !Number.isFinite(Date.parse(fim)) || Date.parse(fim) < Date.parse(inicio) ||
      !Array.isArray(episodio.alvos) || episodio.alvos.length !== alvos.length ||
      !alvos.every((a,i) => a.provedor === episodio.alvos[i]?.provedor && a.nome === episodio.alvos[i].nome &&
        (episodio.alvos[i].plano === undefined || a.plano === episodio.alvos[i].plano))) {
    throw new Error('Escolha um episódio encerrado com os participantes e horários do plano arquivado.');
  }
  const ids = new Set(alvos.map(a => a.provedor));
  function temposValidos(tempos: Record<string,unknown>, completo: boolean) {
    return tempos && typeof tempos === 'object' && !Array.isArray(tempos) &&
      (!completo || Object.keys(tempos).length === ids.size) && Object.entries(tempos).every(([id,ms]) =>
        ids.has(id) && (ms === null || typeof ms === 'number' && Number.isFinite(ms) && ms >= 0));
  }
  const completo = fase === 'concluido';
  if (!temposValidos(visual,completo) || !Array.isArray(rodadas) || rodadas.length !== rodada ||
      rodada > quantidadeRodadas || completo && rodada !== quantidadeRodadas ||
      !rodadas.every((r: DadosResultadoEpisodio['rodadas'][number],i: number) =>
        r?.numero === i+1 && temposValidos(r.tempos,completo || i < rodada-1)) ||
      leituras !== rodadas.reduce((n: number,r: DadosResultadoEpisodio['rodadas'][number]) => n + Object.keys(r.tempos).length,0) ||
      !Number.isInteger(falhas) || falhas < 0 || falhas > leituras + alvos.length) {
    throw new Error('As rodadas e contagens arquivadas estão inconsistentes.');
  }
  const quadros = join(pasta,'visual-'+sessao);
  if (existsSync(quadros) && realpathSync(quadros) !== quadros) throw new Error('Pasta de quadros fora do episódio.');
  for (const id of ids) {
    if (visual[id] == null) continue;
    const manifest = join(quadros,id,'manifest.json');
    if (!existsSync(manifest) || realpathSync(manifest) !== manifest) throw new Error('Gravação visual arquivada incompleta.');
  }
  const estado: Estado = {sessao,fase,rodada,alvo:'',leituras,falhas};
  const dados: DadosResultadoEpisodio = {modo:episodio.modo,sonda:plano.sonda,alvos,visual,rodadas,inicio,fim};
  return {estado,dados,quadros};
}

export function servirEpisodio(config: Config, mapa: unknown, raiz: string, porta: number, sonda: string, retomar?: string) {
  if (config.alvos.length !== 4 || config.tipo !== 'wordpress' || config.serie !== '/' ||
      config.modo === 'medicao' && (config.ponto !== 'sao-paulo' || !config.alvos.some(a => a.provedor === 'uqbitz'))) {
    throw new Error('Escolha uma configuração das quatro homes WordPress do ensaio ou do piloto de São Paulo com UQBITZ.');
  }
  const origens = lerOrigens(config, mapa);
  const novaLeitura = (): DadosResultadoEpisodio => ({
    modo:config.modo === 'ensaio' ? 'ensaio' : 'medicao', sonda,
    alvos:config.alvos.map(({provedor,nome,plano}) => ({provedor,nome,plano})), visual:{}, rodadas:[],
    inicio:null, fim:null,
  });
  const ids = config.alvos.map(a => a.provedor);
  const anterior = retomar ? retomarEpisodio(retomar,raiz,config,origens,sonda) : undefined;
  let dados = anterior?.dados ?? novaLeitura();
  let estado: Estado = anterior?.estado ?? { sessao:randomUUID(), fase:'pronto', rodada:0, alvo:'', leituras:0, falhas:0 };
  let visuais = rotasVisuais(config, {pasta:anterior?.quadros});
  mkdirSync(raiz, { recursive:true });

  async function executar(pasta: string) {
    const quadros = join(pasta, 'visual-' + estado.sessao);
    visuais = rotasVisuais(config, {pasta:quadros});
    const ordens = Array.from({length:quantidadeRodadas}, (_,i) => ordemDaRodada(ids,i));
    function guardar() {
      salvar(join(pasta,'episodio.json'), { schema:'uqbitz-episodio@1', ...estado, ...dados });
    }
    try {
      salvar(join(pasta,'plano.json'), {
        schema:'uqbitz-episodio@1', inicio:dados.inicio, modo:config.modo, ponto:config.ponto, sonda,
        sistema:platform()+' '+release(), viewport:{width:1366,height:768}, artefato_sha256:config.artefato_sha256,
        alvos:config.alvos.map(({provedor,nome,plano}) => ({provedor,nome,plano,origem:origens.get(provedor)})),
        pausa_ms:pausaMs, ordem_das_rodadas:ordens, visita:'primeira', serie:config.serie,
      });
      guardar();
      const tomada = await capturarGrupo(config, origens, quadros);
      tomada.forEach((r,i) => {
        dados.visual[ids[i]!] = r.status === 'fulfilled' ? r.value.eventos.ultimo : null;
        if (r.status === 'rejected') estado.falhas++;
      });
      estado.fase = 'rodadas';
      guardar();
      const browser = await chromium.launch();
      try {
        for (const [i,ordem] of ordens.entries()) {
          estado.rodada = i+1;
          const rodada = { numero:i+1, tempos:{} as Record<string,number|null> };
          dados.rodadas.push(rodada);
          const bloco = join(pasta,'rodada-'+rodada.numero);
          mkdirSync(bloco);
          for (const provedor of ordem) {
            estado.alvo = config.alvos.find(a => a.provedor === provedor)!.nome;
            await Bun.sleep(pausaMs);
            const arquivo = join(bloco,provedor+'.json');
            const url = new URL('/',origens.get(provedor)).href;
            const leitura = { provedor, url, chromium:browser.version(), inicio:utc(), fim:null as string|null,
              dados:null as Awaited<ReturnType<typeof medir>>|null, erro:null as string|null };
            salvar(arquivo,leitura);
            let pagina;
            try {
              pagina = await paginaLimpa(browser);
              leitura.dados = await medir(pagina,url);
            } catch (erro) {
              leitura.erro = erro instanceof Error ? erro.message : 'Falha na visita.';
              estado.falhas++;
            } finally {
              await pagina?.context().close().catch(() => {});
            }
            leitura.fim = utc();
            salvar(arquivo,leitura);
            rodada.tempos[provedor] = leitura.dados?.fully_loaded_ms ?? null;
            estado.leituras++;
            guardar();
          }
        }
      } finally { await browser.close(); }
      estado.fase = 'concluido';
    } catch (erro) {
      estado.fase = 'erro';
      console.error('Episódio interrompido.',erro);
    } finally {
      dados.fim = utc();
      estado.alvo = '';
      guardar();
      writeFileSync(join(pasta,'resumo.html'),htmlResultadoEpisodio(dados));
    }
  }

  return Bun.serve({
    hostname:'127.0.0.1', port:porta, maxRequestBodySize:2048,
    async fetch(req) {
      const url = new URL(req.url);
      if (!['127.0.0.1','localhost'].includes(url.hostname)) return new Response(null,{status:403});
      if (url.pathname === '/episodio/iniciar' && req.method === 'POST') {
        if (req.headers.get('origin') !== url.origin) return new Response(null,{status:403});
        const corpo = await req.json().catch(() => null);
        if (corpo?.sessao !== estado.sessao || estado.fase === 'tomada' || estado.fase === 'rodadas') {
          return new Response(null,{status:409});
        }
        const pasta = mkdtempSync(join(raiz,'episodio-'));
        dados = novaLeitura();
        dados.inicio = utc();
        estado = { sessao:basename(pasta), fase:'tomada', rodada:0, alvo:'', leituras:0, falhas:0 };
        void executar(pasta).catch(e => { estado.fase='erro'; console.error('Falha ao arquivar o episódio.',e); });
        return Response.json(estado,{status:202,headers:semCache});
      }
      if (req.method !== 'GET') return new Response(null,{status:405});
      if (url.pathname === '/') return new Response(Bun.file(join(import.meta.dir,'episodio.html')), {headers:semCache});
      if (url.pathname === '/episodio/estado') return Response.json(estado,{headers:semCache});
      if (url.pathname === '/episodio/registro') {
        if (url.searchParams.get('sessao') !== estado.sessao || !['concluido','erro'].includes(estado.fase)) {
          return new Response('Escolha uma gravação encerrada.',{status:409,headers:semCache});
        }
        try {
          const registro = registroDoEpisodio(raiz,estado.sessao,dados);
          const nome = (dados.modo === 'ensaio' ? 'ensaio-' : 'piloto-') + estado.sessao + '.json';
          return Response.json(registro,{headers:{...semCache,'content-disposition':'attachment; filename="'+nome+'"'}});
        } catch {
          return new Response('O registro da gravação está incompleto ou ilegível.',{status:409,headers:semCache});
        }
      }
      if (url.pathname === '/episodio/resultado') {
        return new Response(htmlResultadoEpisodio(dados),{headers:{...semCache,'content-type':'text/html; charset=utf-8'}});
      }
      if (url.pathname === '/visual' || url.pathname.startsWith('/visual/')) return visuais(req,url);
      return new Response(null,{status:404});
    },
  });
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({options:{
      config:{type:'string',default:join(import.meta.dir,'ensaio.json')}, origens:{type:'string'}, pasta:{type:'string'}, retomar:{type:'string'},
      porta:{type:'string',default:'4392'}, sonda:{type:'string'},
    }});
    const config = lerConfig(await Bun.file(values.config!).json());
    if (config.modo === 'medicao' && (!values.origens || !values.sonda?.trim())) {
      throw new Error('Para a gravação real, informe --origens <mapa.json> e --sonda <máquina, conexão e cidade>.');
    }
    const wpPorta = Number(process.env.WP_LOCAL_PORTA ?? 8088);
    const origens = values.origens ? await Bun.file(values.origens).json() :
      Object.fromEntries(config.alvos.map(a => [a.provedor, 'http://localhost:'+wpPorta]));
    const porta = Number(values.porta);
    if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error('Porta inválida.');
    const raiz = resolve(values.pasta ?? (values.retomar ? dirname(resolve(values.retomar)) : join(import.meta.dir,'../out/episodios')));
    const servidor = servirEpisodio(config,origens,raiz,porta,values.sonda?.trim() ?? 'WordPress de ensaio local',values.retomar);
    console.info('Painel do episódio: '+servidor.url+'\nGravações: '+raiz);
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : 'Não foi possível abrir o estúdio.');
    process.exitCode=1;
  }
}
