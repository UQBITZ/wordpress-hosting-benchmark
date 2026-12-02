import type { lerConfig } from './servidor';

type Config = ReturnType<typeof lerConfig>;

export function lerOrigens(config: Config, entrada: unknown) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) throw new Error('Informe um objeto JSON com as origens dos provedores.');
  const valores = Object.entries(entrada);
  const origens = new Map<string, string>();
  const esperados = new Set(config.alvos.map(a => a.provedor));
  for (const [id, valor] of valores) {
    if (!esperados.has(id) || typeof valor !== 'string' || !URL.canParse(valor)) throw new Error('O mapa de origens diverge dos alvos da sessão.');
    const u = new URL(valor);
    // Comparar a representação fornecida impede a normalização silenciosa de
    // caminhos, query vazia, segmentos "..", porta inválida e credencial vazia.
    if (valor !== u.origin && valor !== u.origin + '/') throw new Error('Cada URL deve ser apenas a origem, sem caminho, credencial ou parâmetros.');
    if (config.modo === 'ensaio') {
      if (!['http:', 'https:'].includes(u.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Error('O ensaio só aceita origens de loopback.');
    } else {
      if (u.protocol !== 'https:' || u.port || !u.hostname.endsWith('.uqbitz.dev')) throw new Error('Informe um subdomínio HTTPS autorizado de uqbitz.dev.');
    }
    origens.set(id, u.origin);
  }
  if (origens.size !== esperados.size) throw new Error('Falta uma origem no mapa de provedores.');
  if (config.modo === 'medicao' && new Set(origens.values()).size !== origens.size) throw new Error('Cada provedor precisa de uma origem distinta.');
  return origens;
}
