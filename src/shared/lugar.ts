// Limites e regras dos lugares da viagem (F10), iguais no navegador e no Worker.
import { CARACTERE_VISIVEL } from './nome';
import { contarTexto } from './reserva';

export const LUGARES_POR_VIAGEM_MAX = 300;
export const NOME_LUGAR_MAX = 120;
export const DIAS_POR_LUGAR_MAX = 60;
/** Caracteres como a pessoa os vê. */
export const NOTA_LUGAR_MAX = 1000;
/** Soma das notas da viagem, contada pelo banco (`length`): com mais, a leitura da lista passa do tempo de CPU do Worker. */
export const NOTAS_POR_VIAGEM_MAX = 60_000;

/** A nota como é gravada: quebras de linha só com `\n` e sem espaços nas pontas; null se não sobra nada visível. */
export function conferirNota(bruto: string): { nota: string | null } | { problema: 'longoDemais' | 'naoAceito' } {
  // O `length` do SQLite para no NUL: a soma das notas contaria menos do que há.
  if (bruto.includes('\0')) return { problema: 'naoAceito' };
  const nota = bruto.replace(/\r\n?/g, '\n').trim();
  if (!CARACTERE_VISIVEL.test(nota)) return { nota: null };
  return contarTexto(nota, NOTA_LUGAR_MAX) > NOTA_LUGAR_MAX ? { problema: 'longoDemais' } : { nota };
}
