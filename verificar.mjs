import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

function exigir(condicao, motivo) {
  if (!condicao) throw new Error(motivo);
}

const numeros = [1, 2, 3, 4];
const positivo = valor => Number.isFinite(valor) && valor > 0;
const formatar = (valor, casas) => valor.toLocaleString('pt-BR', { maximumFractionDigits: casas });

function instanteUTC(valor, campo) {
  const instante = typeof valor === 'string' ? Date.parse(valor) : NaN;
  exigir(Number.isFinite(instante) && new Date(instante).toISOString() === valor.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z'), 'Data UTC inválida em ' + campo);
  return instante;
}

function verificar(arquivo, pastaOriginal) {
  const registro = JSON.parse(readFileSync(arquivo, 'utf8'));
  const { sessao, modo, arquivos } = registro;
  exigir(registro.schema === 'uqbitz-registro-episodio@1' && /^episodio-[a-zA-Z0-9]+$/.test(sessao), 'Registro ou sessão desconhecidos.');
  exigir(['ensaio', 'medicao'].includes(modo), 'Modo desconhecido.');
  const raiz = pastaOriginal ? realpathSync(pastaOriginal) : null;
  const consultados = new Set();

  function ler(nome, obrigatorio = true) {
    if (!Object.hasOwn(arquivos, nome)) {
      exigir(!obrigatorio, 'Falta o registro ' + nome);
      return null;
    }
    consultados.add(nome);
    const item = arquivos[nome];
    exigir(item?.dados && /^[a-f0-9]{64}$/.test(item.sha256_original), 'Entrada inválida em ' + nome);
    if (raiz) {
      // O nome vem de uma lista fechada. Recuse também links simbólicos.
      const caminho = join(raiz, nome);
      exigir(realpathSync(caminho) === caminho && statSync(caminho).isFile(), 'Original inválido em ' + nome);
      const bytes = readFileSync(caminho);
      exigir(createHash('sha256').update(bytes).digest('hex') === item.sha256_original, 'SHA-256 divergente em ' + nome);
      exigir(isDeepStrictEqual(JSON.parse(bytes), item.dados), 'Conteúdo exportado divergente do original em ' + nome);
    }
    return item.dados;
  }

  const plano = ler('plano.json');
  const episodio = ler('episodio.json');
  exigir(plano.schema === 'uqbitz-episodio@1' && episodio.schema === plano.schema &&
    episodio.sessao === sessao && episodio.modo === modo && plano.modo === modo &&
    plano.inicio === episodio.inicio && ['concluido', 'erro'].includes(episodio.fase), 'Plano e episódio incompatíveis.');
  const abertura = instanteUTC(episodio.inicio, 'episodio.inicio'), encerramento = instanteUTC(episodio.fim, 'episodio.fim');
  exigir(encerramento >= abertura, 'Janela do episódio invertida.');
  function horaDaCaptura(valor, nome) {
    const instante = instanteUTC(valor, nome);
    exigir(instante >= abertura && instante <= encerramento, 'Horário fora da janela do episódio em ' + nome);
    return instante;
  }
  exigir(plano.visita === 'primeira' && plano.serie === '/' && plano.pausa_ms === 2000, 'Protocolo de visita ou pausa diferente.');
  const alvos = plano.alvos;
  const ids = alvos.map(a => a.provedor);
  exigir(ids.length === 4 && new Set(ids).size === 4 && ids.every(id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/i.test(id)), 'Esperados quatro IDs de participantes distintos.');
  exigir(episodio.alvos.length === 4 && alvos.every((a, i) => {
    const e = episodio.alvos[i];
    return e?.provedor === a.provedor && e.nome === a.nome && (e.plano === undefined || e.plano === a.plano);
  }), 'Os participantes e sua ordem divergem do plano.');
  exigir(modo === 'ensaio' || ids.includes('uqbitz'), 'Participante UQBITZ ausente no piloto.');
  exigir(plano.ordem_das_rodadas.length === 4 && numeros.every((numero, i) =>
    isDeepStrictEqual(plano.ordem_das_rodadas[i], [...ids.slice(i), ...ids.slice(0, i)])), 'A ordem planejada das visitas diverge da rotação.');
  exigir(episodio.rodadas.length === episodio.rodada && episodio.rodada <= 4 &&
    episodio.rodadas.every((r, i) => r.numero === i + 1 && Object.keys(r.tempos).every(id => ids.includes(id))), 'Rodadas agregadas inválidas.');
  exigir(Object.keys(episodio.visual).every(id => ids.includes(id)), 'Participante desconhecido na tomada paralela.');

  const tempos = new Map(ids.map(id => [id, []]));
  const origens = new Map();
  for (const alvo of alvos) {
    const url = new URL(alvo.origem);
    exigir([url.origin, url.origin + '/'].includes(alvo.origem), 'Origem inválida no plano.');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (modo === 'ensaio') exigir(local && ['http:', 'https:'].includes(url.protocol) && plano.ponto === 'local', 'Ensaio fora de loopback.');
    else exigir(url.protocol === 'https:' && !url.port && url.hostname.endsWith('.uqbitz.dev') && plano.ponto === 'sao-paulo', 'Origem ou ponto incompatíveis com o piloto.');
    origens.set(alvo.provedor, url.origin + '/');
  }
  if (modo === 'medicao') exigir(new Set(origens.values()).size === 4 && /^[a-f0-9]{64}$/i.test(plano.artefato_sha256), 'O piloto exige quatro origens distintas e o hash do pacote WordPress.');
  const lacunas = [];
  const versoes = new Set();
  let semVersao = 0;
  function conferirChromium(versao, nome) {
    if (versao == null) {
      semVersao++;
      return;
    }
    exigir(typeof versao === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(versao), 'Versão de Chromium inválida em ' + nome);
    versoes.add(versao);
    exigir(versoes.size === 1, 'Versões de Chromium divergentes em ' + nome);
  }
  let fimAnterior = null, leituras = 0, falhas = 0;
  for (const numero of numeros) {
    const rodada = episodio.rodadas[numero - 1];
    for (const id of plano.ordem_das_rodadas[numero - 1]) {
      const nome = 'rodada-' + numero + '/' + id + '.json';
      const consta = rodada && Object.hasOwn(rodada.tempos, id);
      const leitura = ler(nome, Boolean(consta));
      if (!leitura) {
        lacunas.push(nome + ' ausente');
        continue;
      }
      exigir(leitura.provedor === id && leitura.url === origens.get(id), 'Participante ou URL divergente em ' + nome);
      const inicio = horaDaCaptura(leitura.inicio, nome + '/inicio');
      exigir(fimAnterior === null || inicio - fimAnterior >= plano.pausa_ms, 'Ordem ou pausa incompatível em ' + nome);
      if (leitura.fim != null) {
        const fim = horaDaCaptura(leitura.fim, nome + '/fim');
        exigir(fim >= inicio, 'Leitura com janela invertida em ' + nome);
        fimAnterior = fim;
        if (leitura.erro == null) conferirChromium(leitura.chromium, nome);
      }
      if (!consta) {
        exigir(episodio.fase === 'erro', 'Leitura fora do agregado em ' + nome);
        lacunas.push(nome + (leitura.fim == null ? ' interrompida' : ' encerrada sem confirmação no agregado'));
        continue;
      }
      exigir(leitura.fim != null, 'Leitura agregada sem encerramento em ' + nome);
      leituras++;
      const ms = leitura.dados?.fully_loaded_ms ?? null;
      exigir(ms === rodada.tempos[id], 'Tempo individual diverge do agregado em ' + nome);
      if (leitura.erro != null) falhas++;
      if (leitura.erro != null || !positivo(ms)) {
        lacunas.push(nome + (leitura.erro != null ? ' com falha' : ' sem tempo válido'));
      } else {
        tempos.get(id).push(ms);
      }
    }
  }

  for (const alvo of alvos) {
    const id = alvo.provedor;
    const consta = Object.hasOwn(episodio.visual, id);
    const ms = episodio.visual[id];
    const nome = 'visual-' + sessao + '/' + id + '/manifest.json';
    const manifesto = ler(nome, consta && ms !== null);
    if (manifesto) {
      exigir(manifesto.schema === 'uqbitz-visual@1' && manifesto.provedor === id &&
        manifesto.origem === 'playwright' && manifesto.plano === alvo.plano && manifesto.modo === modo &&
        manifesto.artefato_sha256 === plano.artefato_sha256, 'Manifesto incompatível em ' + nome);
      if (manifesto.inicio != null || manifesto.estado === 'concluido') horaDaCaptura(manifesto.inicio, nome + '/inicio');
      if (manifesto.estado === 'concluido') conferirChromium(manifesto.navegador, nome);
    }
    if (consta && ms !== null) {
      exigir(manifesto?.estado === 'concluido' && manifesto.eventos.ultimo === ms && Number.isFinite(ms) && ms >= 0, 'Total visual divergente em ' + nome);
      if (ms === 0) lacunas.push('Tomada paralela ' + id + ' sem tempo válido');
    } else {
      if (consta) falhas++;
      lacunas.push('Tomada paralela ' + id + (consta ? ' com falha' : ' ausente'));
      if (manifesto?.estado === 'concluido') lacunas.push(nome + ' encerrado sem confirmação no agregado');
    }
  }
  exigir(leituras === episodio.leituras && Number.isInteger(episodio.falhas), 'Contagem de leituras ou falhas inválida.');
  const slotsSemConfirmacao = 16 - leituras + 4 - Object.keys(episodio.visual).length;
  const tolerancia = episodio.fase === 'erro' ? slotsSemConfirmacao : 0;
  exigir(episodio.falhas >= falhas && episodio.falhas <= falhas + tolerancia, 'Contagem de falhas divergente do agregado.');
  if (episodio.falhas > falhas) lacunas.push((episodio.falhas - falhas) + ' falha(s) só no contador do episódio interrompido');
  exigir(Object.keys(arquivos).length === consultados.size, 'O registro contém arquivos fora da lista prevista.');

  const base = modo === 'ensaio' ? ids[0] : 'uqbitz';
  const medianas = new Map();
  for (const [id, valores] of tempos) {
    const ordenados = [...valores].sort((a, b) => a - b);
    if (ordenados.length === 4) medianas.set(id, (ordenados[1] + ordenados[2]) / 2);
  }
  console.log(sessao, modo === 'ensaio' ? '· ensaio local' : '· piloto pontual', '· fase', episodio.fase);
  console.log(leituras + '/16 visitas sequenciais registradas · ' + episodio.falhas + ' falha(s) registrada(s).');
  console.log('Chromium', [...versoes][0] ?? 'sem versão registrada', '· registros concluídos sem versão:', semVersao);
  console.log('As quatro tomadas paralelas ficam fora das medianas. Percentual positivo indica menos tempo para ' + base + ' em relação à linha.');
  for (const { provedor: id, nome } of alvos) {
    const mediana = medianas.get(id), valorBase = medianas.get(base);
    let diferenca = 'sem comparação';
    if (id === base) diferenca = 'referência';
    else if (valorBase !== undefined && mediana !== undefined) diferenca = formatar(100 * (mediana - valorBase) / mediana, 1) + '%';
    console.log(nome, '|', tempos.get(id).length + '/4 válidas', '| mediana', mediana === undefined ? 'indisponível' : formatar(mediana, 3) + ' ms', '|', diferenca);
  }
  for (const falta of lacunas) console.log('Lacuna:', falta);
  console.log(raiz ? consultados.size + ' arquivos JSON conferidos com os originais por conteúdo e SHA-256.' : 'Recálculo feito com o JSON exportado. Para conferir os hashes, informe a pasta original.');
  return lacunas.length || episodio.fase === 'erro' ? 2 : 0;
}

try {
  exigir(process.argv.length === 3 || process.argv.length === 4, 'Uso: node verificar.mjs <registro-exportado.json> [pasta-original-da-sessao]');
  process.exitCode = verificar(process.argv[2], process.argv[3]);
} catch (erro) {
  console.error('Falha na conferência:', erro.message);
  process.exitCode = 1;
}
