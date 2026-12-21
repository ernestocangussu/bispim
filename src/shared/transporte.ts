// Dados de transporte da reserva (F17): quais campos cada tipo usa e com que rótulos, iguais no navegador e no
// Worker. Nada aqui consulta serviço de fora.
import type { TipoReserva } from './reserva';

export type CampoTransporte = 'empresa' | 'numero' | 'telefone';
export const CAMPOS_TRANSPORTE = ['empresa', 'numero', 'telefone'] as const satisfies readonly CampoTransporte[];

export const EMPRESA_MAX = 80;
export const NUMERO_MAX = 20;
export const TELEFONE_MAX = 30;
export const LIMITES_TRANSPORTE = {
  empresa: EMPRESA_MAX,
  numero: NUMERO_MAX,
  telefone: TELEFONE_MAX,
} as const satisfies Record<CampoTransporte, number>;

/** Campos de transporte que o tipo usa, na ordem do formulário. */
export function camposDoTipo(tipo: TipoReserva): CampoTransporte[] {
  switch (tipo) {
    case 'voo':
    case 'trem':
    case 'onibus':
      return ['empresa', 'numero'];
    case 'traslado':
      return ['empresa', 'telefone'];
    case 'hospedagem':
    case 'evento':
    case 'atracao':
    case 'restaurante':
    case 'outro':
      return [];
  }
}

export interface RotulosDoTipo {
  empresa?: string;
  numero?: string;
  origem: string;
  destino: string | null;
}

/** Rótulos dos campos do tipo no formulário e no detalhe. O telefone tem sempre o mesmo rótulo. */
export function rotulosDoTipo(tipo: TipoReserva): RotulosDoTipo {
  switch (tipo) {
    case 'voo':
      return {
        empresa: 'Companhia',
        numero: 'Voo (ex.: LA 8084)',
        origem: 'Aeroporto de partida',
        destino: 'Aeroporto de chegada',
      };
    case 'trem':
      return {
        empresa: 'Empresa',
        numero: 'Número (opcional)',
        origem: 'Estação de partida',
        destino: 'Estação de chegada',
      };
    case 'onibus':
      return {
        empresa: 'Empresa',
        numero: 'Número (opcional)',
        origem: 'Rodoviária ou ponto de partida',
        destino: 'Rodoviária ou ponto de chegada',
      };
    case 'traslado':
      return { empresa: 'Empresa ou motorista', origem: 'Ponto de encontro', destino: 'Destino' };
    case 'hospedagem':
    case 'evento':
    case 'atracao':
    case 'restaurante':
    case 'outro':
      return { origem: 'Local', destino: 'Destino' };
  }
}

/** Rótulo sem a nota entre parênteses ("Voo (ex.: LA 8084)" → "Voo"), para o detalhe e as mensagens. */
export const rotuloCurto = (rotulo: string) => rotulo.replace(/\s*\([^()]*\)$/, '');

// 2 caracteres (letras ou dígitos, ao menos uma letra) ou 3 letras; 1 a 4 dígitos; uma letra opcional.
const NUMERO_DO_VOO = /^(?:[A-Z0-9]{2}|[A-Z]{3})\d{1,4}[A-Z]?$/;

/** Código do voo para a busca: maiúsculas, sem espaços nem hífen (`la 8084` → `LA8084`). null se não é um código. */
export function normalizarNumeroDoVoo(texto: string): string | null {
  if (typeof texto !== 'string' || texto.length > 40) return null;
  const limpo = texto.toUpperCase().replace(/[\s-]/g, '');
  if (!NUMERO_DO_VOO.test(limpo)) return null;
  // Dois caracteres sem nenhuma letra seriam só dígitos, e o código da companhia sempre tem letra.
  if (/^\d{2}/.test(limpo)) return null;
  return limpo;
}

const TELEFONE = /^[\d\s+().-]+$/;

/**
 * Endereço `tel:` do telefone digitado: o `+` inicial (se houver) e só os dígitos. Aceita dígitos, espaço, `+`, `(`,
 * `)`, `-` e `.`, com 6 a 15 dígitos; null para o resto.
 */
export function linkDeTelefone(texto: string): string | null {
  if (typeof texto !== 'string') return null;
  const t = texto.trim();
  if (!t || !TELEFONE.test(t)) return null;
  // O `+` só vale no começo, uma vez.
  if (t.lastIndexOf('+') > 0) return null;
  const digitos = t.replace(/\D/g, '');
  if (digitos.length < 6 || digitos.length > 15) return null;
  return `tel:${t.startsWith('+') ? '+' : ''}${digitos}`;
}
