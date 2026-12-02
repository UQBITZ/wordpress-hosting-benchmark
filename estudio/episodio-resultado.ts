import { resumo } from '../medicao/registro';

export interface DadosResultadoEpisodio {
  modo: 'ensaio' | 'medicao';
  alvos: { provedor: string; nome: string; plano?: string }[];
  sonda?: string;
  visual: Record<string, number | null>;
  rodadas: { numero: number; tempos: Record<string, number | null> }[];
  inicio?: string | null;
  fim?: string | null;
}

const indices = [1, 2, 3, 4];
const decimal = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const porcento = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const horaSP = new Intl.DateTimeFormat('pt-BR', { timeZone:'America/Sao_Paulo', dateStyle:'short', timeStyle:'medium' });
const valido = (ms: unknown): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms > 0;
const segundos = (ms: number | null) => ms === null ? '—' : decimal.format(ms / 1000) + ' s';

function horario(valor: string | null | undefined) {
  const ms = valor ? Date.parse(valor) : NaN;
  return Number.isFinite(ms) ? horaSP.format(ms) : '';
}

function diferenca(sujeitoMs: number, outroMs: number) {
  if (sujeitoMs === outroMs) return 'Tempos iguais';
  const delta = 100 * ((outroMs - sujeitoMs) / outroMs);
  const magnitude = Math.abs(delta);
  const valor = magnitude < 0.1 ? '&lt; 0,1' : porcento.format(magnitude);
  return valor + (delta > 0 ? '% menos tempo' : '% mais tempo');
}

export function htmlResultadoEpisodio(dados: DadosResultadoEpisodio) {
  const ids = dados.alvos.map(alvo => alvo.provedor);
  const porRodada = new Map(dados.rodadas.map(r => [r.numero, r.tempos]));
  if (new Set(ids).size !== ids.length || porRodada.size !== dados.rodadas.length ||
      dados.rodadas.some(r => !indices.includes(r.numero))) throw new Error('Confira os participantes e os números das quatro rodadas.');
  const sujeito = dados.modo === 'ensaio' ? dados.alvos[0] : dados.alvos.find(a => a.provedor === 'uqbitz');
  const resultados = dados.alvos.map(alvo => {
    const medicoes = indices.map(i => {
      const tempos = porRodada.get(i);
      const ms = tempos && Object.hasOwn(tempos,alvo.provedor) ? tempos[alvo.provedor] : null;
      return valido(ms) ? ms : null;
    });
    const valores = medicoes.filter(valido);
    return { ...alvo, medicoes, mediana: valores.length === indices.length ? resumo(valores).mediana : null };
  });
  const principal = resultados.find(r => r.provedor === sujeito?.provedor);
  const nomeSujeito = sujeito ? Bun.escapeHTML(sujeito.nome) : 'UQBITZ';
  const cards = dados.alvos.map(alvo => {
    const ms = dados.visual[alvo.provedor];
    return '<div><dt>' + Bun.escapeHTML(alvo.nome) + '</dt><dd>' + segundos(valido(ms) ? ms : null) + '</dd></div>';
  }).join('');
  const linhas = resultados.map(r => {
    let comparacao = '—';
    if (principal && r.provedor === principal.provedor) comparacao = 'Participante base';
    else if (principal) {
      const pares = r.medicoes.filter((v,i) => valido(v) && valido(principal.medicoes[i])).length;
      const frase = principal.mediana === null || r.mediana === null ? '—' : diferenca(principal.mediana, r.mediana);
      comparacao = '<strong>' + frase + '</strong><small>' + pares + '/4 pares válidos</small>';
    }
    const plano = dados.modo === 'medicao' && r.plano ? '<small>' + Bun.escapeHTML(r.plano) + '</small>' : '';
    return '<tr><th scope="row">' + Bun.escapeHTML(r.nome) + plano + '</th>' +
      r.medicoes.map(ms => '<td>' + segundos(ms) + '</td>').join('') +
      '<td class="mediana">' + segundos(r.mediana) + '</td><td class="comparacao">' + comparacao + '</td></tr>';
  }).join('');
  const inicio = horario(dados.inicio), fim = horario(dados.fim);
  const janela = inicio ? '<p>Horário de São Paulo · ' + inicio + (fim ? ' a ' + fim : '') + '</p>' : '';
  const ensaio = dados.modo === 'ensaio';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Tempo de carregamento · Rodada e mediana</title><style>
*{box-sizing:border-box}body{margin:0;background:#2d394e;color:#dbe2eb;font:16px/1.4 Inter,system-ui,sans-serif}
main{max-width:1450px;margin:auto;padding:clamp(14px,2vw,32px)}header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #53637a;padding-bottom:10px}
header strong{letter-spacing:.03em}header span{color:#d9c29b;text-align:right;font-size:.9rem}
h1{font-size:clamp(1.9rem,3vw,3rem);letter-spacing:-.05em;line-height:1.08;margin:.4em 0 .2em}h2{font-size:1.12rem;margin:1em 0 .4em}
p{margin:.3em 0;color:#b8c5d5}.cartoes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:10px;margin:0}
.cartoes div{background:#354257;border:1px solid #53637a;border-radius:8px;padding:8px 12px}.cartoes dt{font-size:.9rem}.cartoes dd{font-size:clamp(1.4rem,2.1vw,2rem);font-weight:700;margin:0}
.tabela{overflow-x:auto}table{width:100%;border-collapse:collapse;text-align:left;font-variant-numeric:tabular-nums}
td,th{padding:8px 10px;border-bottom:1px solid #53637a}thead{background:#3c4a61}tbody th{background:#354257}td{white-space:nowrap}
.cartoes dd,td.mediana{color:#a8d5b5}td.mediana{font-weight:750;font-size:1.23rem}small{display:block;color:#b8c5d5;font-size:.78rem}
footer{margin-top:12px;font-size:.87rem}footer strong{color:#dbe2eb}@media(max-width:700px){td,th{padding:7px 8px}th{font-size:.86rem}.cartoes{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style></head><body><main><header><strong>UQBITZ</strong><span>${ensaio ? 'Ensaio local · mesmo WordPress · sem valor comercial' : 'Piloto de hospedagem · São Paulo'}</span></header>
<h1>Tempo total de carregamento</h1><p>Home WordPress · Chromium · Primeira visita${!ensaio && dados.sonda ? ' · ' + Bun.escapeHTML(dados.sonda) : ''}</p>${janela}
<section><h2>Tomada simultânea</h2><dl class="cartoes">${cards}</dl></section>
<section><h2>Quatro rodadas sequenciais</h2><div class="tabela" tabindex="0" role="region" aria-label="Tempos por rodada e por hospedagem"><table><thead><tr><th scope="col">Participante</th>${indices.map(i => '<th scope="col">Rodada ' + i + '</th>').join('')}<th scope="col">Mediana</th><th scope="col">Tempo de ${nomeSujeito}<small>em relação a cada participante</small></th></tr></thead><tbody>${linhas}</tbody></table></div></section>
<footer><p>A mediana usa apenas as quatro visitas sequenciais de cada participante. Ordenamos os quatro tempos e calculamos a média dos dois centrais. O traço indica que falta uma medição válida.</p>
<p>Diferença percentual = (mediana do participante da linha − mediana de ${nomeSujeito}) ÷ mediana do participante da linha × 100. Cada percentual exige quatro pares válidos.${ensaio ? ' Neste ensaio, ' + nomeSujeito + ' representa uma base fictícia para o cálculo.' : ''}</p></footer></main></body></html>`;
}
