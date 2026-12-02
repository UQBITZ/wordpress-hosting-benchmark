import { expect, test } from 'bun:test';
import { htmlResultadoEpisodio, type DadosResultadoEpisodio } from './episodio-resultado';

function medicao(): DadosResultadoEpisodio {
  return {
    modo: 'medicao',
    alvos: [
      { provedor:'b', nome:'Concorrente B' }, { provedor:'uqbitz', nome:'UQBITZ' },
      { provedor:'c', nome:'Concorrente C' }, { provedor:'d', nome:'Concorrente D' },
    ],
    visual: { b:45123, uqbitz:25876, c:31041, d:9433 },
    rodadas: [1600, 1200, 2400, 2000].map((ms, i) => ({
      numero:i + 1, tempos:{ b:ms / 0.8, uqbitz:ms, c:ms / 1.25, d:ms },
    })),
    inicio:'2026-12-02T00:20:45Z', fim:'2026-12-02T00:22:08Z',
  };
}

test('calcula a mediana dos quatro acessos sequenciais e mantém a tomada visual separada', () => {
  const dados = medicao();
  dados.sonda = 'Mac SP <fibra>';
  const html = htmlResultadoEpisodio(dados);
  expect(html).toContain('Mac SP &lt;fibra&gt;');
  expect(html).toContain('45,123 s');
  expect(html).toContain('<td class="mediana">1,800 s</td>');
  expect(html).toContain('<td class="mediana">2,250 s</td>');
  expect(html).toContain('20% menos tempo');
  expect(html).toContain('25% mais tempo');
  expect(html).toContain('Tempos iguais');
  expect(html.match(/4\/4 pares válidos/g)).toHaveLength(3);
  expect(html).toContain('01/12/2026, 21:20:45');
  expect(html.indexOf('Concorrente B</th>')).toBeLessThan(html.indexOf('UQBITZ</th>'));
  expect(htmlResultadoEpisodio({...dados, rodadas:dados.rodadas.toReversed()})).toBe(html);
});

test('retém lacunas e contagens por dupla sem usar a tomada, outra linha ou uma amostra zero como reposição', () => {
  const dados = medicao();
  dados.rodadas[1]!.tempos.b = null;
  dados.rodadas[2]!.tempos.c = 0;
  dados.rodadas[0]!.tempos.d = NaN;
  let html = htmlResultadoEpisodio(dados);
  expect(html.match(/3\/4 pares válidos/g)).toHaveLength(3);
  expect(html).not.toMatch(/\d% (?:mais|menos) tempo/);
  expect(html.match(/<td class="mediana">—<\/td>/g)).toHaveLength(3);
  delete dados.rodadas[0]!.tempos.uqbitz;
  html = htmlResultadoEpisodio(dados);
  expect(html.match(/2\/4 pares válidos/g)).toHaveLength(2);
  expect(html.match(/3\/4 pares válidos/g)).toHaveLength(1);
  expect(html.match(/<td class="mediana">—<\/td>/g)).toHaveLength(4);
});

test('identifica a base fictícia do ensaio e escapa os nomes onde são apresentados', () => {
  const dados = medicao();
  dados.modo = 'ensaio';
  dados.alvos[0]!.nome = 'Navegador A <teste>';
  const html = htmlResultadoEpisodio(dados);
  expect(html).toContain('sem valor comercial');
  expect(html).toContain('Navegador A &lt;teste&gt; representa uma base fictícia');
  expect(html).not.toContain('<teste>');
  dados.rodadas.push(dados.rodadas[0]!);
  expect(() => htmlResultadoEpisodio(dados)).toThrow('quatro rodadas');
});
