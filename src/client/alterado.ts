/** Ausente, null e vazio são o mesmo campo em branco. */
const emBranco = (v: unknown) => v === undefined || v === null || v === '';

function iguais(a: unknown, b: unknown): boolean {
  if (emBranco(a) || emBranco(b)) return emBranco(a) && emBranco(b);
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const faltam: unknown[] = [...b];
    return a.every((x) => {
      const i = faltam.findIndex((y) => iguais(x, y));
      if (i >= 0) faltam.splice(i, 1);
      return i >= 0;
    });
  }
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    return !alterado(a as Record<string, unknown>, b as Record<string, unknown>);
  }
  return Object.is(a, b);
}

/**
 * O formulário tem algo diferente de quando abriu? Compara campo a campo, com o texto exato: voltar ao valor inicial é
 * intacto. Listas são comparadas sem olhar a ordem.
 */
export function alterado(inicial: Record<string, unknown>, atual: Record<string, unknown>): boolean {
  return [...new Set([...Object.keys(inicial), ...Object.keys(atual)])].some((c) => !iguais(inicial[c], atual[c]));
}
