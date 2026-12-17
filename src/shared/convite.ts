// Regras do convite, iguais no navegador e no Worker.
// O token tem 32 bytes aleatórios em base64url: 43 caracteres, sem "=".

export const PARAMETRO_CONVITE = 'convite';
export const CONVITE_VALIDADE_MS = 7 * 24 * 60 * 60 * 1000;

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Tira espaços e quebras de linha das pontas (cópia pelo WhatsApp) e confere o formato.
 * Devolve null se não for um token possível.
 */
export function normalizarToken(bruto: unknown): string | null {
  if (typeof bruto !== 'string') return null;
  const token = bruto.trim();
  return FORMATO_TOKEN.test(token) ? token : null;
}

/** `context` do cadastro por passkey: JSON {"nome", "convite"}. */
export interface ContextoCadastro {
  nome: unknown;
  convite: unknown;
}

export function montarContexto(nome: string, convite: string): string {
  return JSON.stringify({ nome, convite });
}

/** Lê o `context` recebido pelo servidor. Texto que não é um objeto JSON devolve null. */
export function lerContexto(bruto: unknown): ContextoCadastro | null {
  if (typeof bruto !== 'string') return null;
  try {
    const valor: unknown = JSON.parse(bruto);
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return null;
    const objeto = valor as Record<string, unknown>;
    return { nome: objeto.nome, convite: objeto.convite };
  } catch {
    return null;
  }
}
