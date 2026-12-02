/** Mediana e quartis de uma amostra em ms (interpolação linear, igual ao numpy). */
export function resumo(valores: number[]) {
  const v = [...valores].sort((a, b) => a - b);
  const q = (p: number) => {
    if (!v.length) return null;
    const i = (v.length - 1) * p;
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    return (v[lo] as number) + ((v[hi] as number) - (v[lo] as number)) * (i - lo);
  };
  return { n: v.length, min: v[0] ?? null, q1: q(0.25), mediana: q(0.5), q3: q(0.75), max: v[v.length - 1] ?? null };
}
