// Regras da viagem (F14), iguais no navegador e no Worker.
import { conferirNome } from './nome';

export const NOME_VIAGEM_MAX = 60;

// Limites contra abuso.
export const CONVITES_PENDENTES_MAX = 10; // por viagem
export const MEMBROS_MAX = 20; // ativos, por viagem
export const VIAGENS_MAX = 50; // por pessoa, como criador atual

export type Papel = 'criador' | 'membro';

/** Nome sem espaços nas pontas, ou null se não for aceito. */
export function validarNomeViagem(bruto: unknown): string | null {
  const resultado = conferirNome(bruto, NOME_VIAGEM_MAX);
  return 'nome' in resultado ? resultado.nome : null;
}

/** AAAA-MM-DD que existe no calendário. A conta é em UTC: não depende do fuso do aparelho. */
export function dataValida(bruto: unknown): bruto is string {
  if (typeof bruto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(bruto)) return false;
  const data = new Date(`${bruto}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().startsWith(bruto);
}
