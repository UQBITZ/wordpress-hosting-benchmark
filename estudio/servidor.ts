const sha256 = /^[a-f0-9]{64}$/;
const identificador = /^[a-z0-9][a-z0-9-]*$/i;

function objeto(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};
}
function texto(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}
function tempo(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}
function exigir(ok: unknown, motivo: string): asserts ok {
  if (!ok) throw new Error(motivo);
}
function preco(v: unknown): number | null {
  if (v == null) return null;
  exigir(typeof v === 'number' && Number.isFinite(v) && v >= 0, 'O total em BRL deve ser um número ou null.');
  return v;
}

export function lerConfig(entrada: unknown) {
  const c = objeto(entrada);
  exigir(texto(c.titulo), 'Informe o título da sessão.');
  exigir(c.modo === 'ensaio' || c.modo === 'medicao', 'Modo de sessão inválido.');
  exigir(c.tipo === 'wordpress', 'O episódio usa o site WordPress.');
  exigir(texto(c.ponto) && (c.ponto === 'sao-paulo' || (c.modo === 'ensaio' && c.ponto === 'local')), 'Ponto de medição inválido.');
  exigir(c.metrica === 'carregamento' || c.metrica === 'carregamento_repetido', 'Métrica inválida.');
  const metrica = c.metrica;
  exigir(c.serie === '/', 'O episódio mede a página inicial.');
  const sha = c.artefato_sha256 ?? null;
  exigir((c.modo === 'ensaio' && sha === null) || (texto(sha) && sha256.test(sha)), 'Informe o SHA-256 do pacote da sessão.');
  exigir(Array.isArray(c.alvos) && c.alvos.length, 'A sessão precisa ter pelo menos um alvo.');
  const alvos = c.alvos.map((v: unknown) => {
    const a = objeto(v);
    exigir(texto(a.provedor) && identificador.test(a.provedor) && texto(a.plano) && texto(a.nome), 'Confira o ID do provedor, nome e plano.');
    exigir(c.modo !== 'medicao' || a.provedor.toLowerCase() !== 'local', 'O alvo local é exclusivo do ensaio.');
    const preco12 = preco(a.preco12), preco36 = preco(a.preco36);
    if (c.modo === 'medicao' && (preco12 !== null || preco36 !== null)) {
      exigir(texto(a.condicoes_preco), 'Informe a data e as condições do preço mostrado.');
    }
    return { provedor: a.provedor, plano: a.plano, nome: a.nome, preco12, preco36,
      condicoes_preco: texto(a.condicoes_preco) ? a.condicoes_preco : null };
  });
  exigir(new Set(alvos.map(a => a.provedor.toLowerCase())).size === alvos.length, 'Há provedores duplicados na sessão.');
  const escala = c.escala_segundos ?? 10;
  exigir(tempo(escala), 'A escala comum dos mostradores precisa ser positiva.');
  // A resposta HTTP contém só os campos públicos acima.
  return { titulo: c.titulo, modo: c.modo, tipo: c.tipo, ponto: c.ponto, metrica, serie: c.serie, artefato_sha256: sha, escala_segundos: escala, alvos };
}
