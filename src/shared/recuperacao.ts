// Código de recuperação (F15), igual no navegador, no Worker e em scripts/recuperar.ts.
// São 16 símbolos do alfabeto Crockford Base32 (80 bits), sem I, L, O e U.
// Sem imports: o Node carrega este arquivo direto, sem compilar.

const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TAMANHO = 16;
const FORMATO = /^[0-9A-HJKMNP-TV-Z]{16}$/;
/** Folga para espaços e hífens; texto maior não é um código. */
const ENTRADA_MAX = 100;

/** Link do dono: `{ORIGIN}/#recuperar={codigo}`. */
export const FRAGMENTO_RECUPERAR = '#recuperar=';

/** `context` que o navegador envia nas opções de cadastro. O código não vai nele. */
export const CONTEXTO_RECUPERACAO = JSON.stringify({ recuperacao: true });

/** Sorteia um código, já normalizado. 256 é múltiplo de 32: os 5 bits de cada byte não têm viés. */
export function gerarCodigo(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(TAMANHO)), (b) => ALFABETO[b & 31]).join('');
}

/** XXXX-XXXX-XXXX-XXXX */
export function formatarCodigo(codigo: string): string {
  return (codigo.match(/.{4}/g) ?? []).join('-');
}

/**
 * Tira espaços e hífens, passa para maiúsculas e troca O por 0, I e L por 1.
 * Devolve null se não for um código possível.
 */
export function normalizarCodigo(bruto: unknown): string | null {
  if (typeof bruto !== 'string' || bruto.length > ENTRADA_MAX) return null;
  const codigo = bruto
    .replace(/[\s\p{Pd}]/gu, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return FORMATO.test(codigo) ? codigo : null;
}
