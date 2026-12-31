// Limites e regras do checklist da viagem (F19), iguais no navegador e no Worker.
import { CARACTERE_VISIVEL } from './nome';
import { contarTexto } from './reserva';

/** `cada` e `grupo` juntos, por viagem. */
export const ITENS_DO_GRUPO_MAX = 100;
/** `eu`, por pessoa e viagem. */
export const ITENS_SO_EU_MAX = 100;
/** Caracteres como a pessoa os vê. */
export const TEXTO_ITEM_MAX = 120;

/** `cada`: cada um faz o seu; `grupo`: basta um fazer; `eu`: só quem criou vê. */
export type Alcance = 'cada' | 'grupo' | 'eu';
export const ALCANCES: readonly Alcance[] = ['cada', 'grupo', 'eu'];
export const ehAlcance = (x: unknown): x is Alcance => (ALCANCES as readonly unknown[]).includes(x);

export type ProblemaDoTexto = 'vazio' | 'longoDemais' | 'naoAceito';

/** O texto como é gravado: numa linha só, com um espaço entre as palavras e nenhum nas pontas. */
export function conferirTexto(bruto: unknown): { texto: string } | { problema: ProblemaDoTexto } {
  if (typeof bruto !== 'string') return { problema: 'vazio' };
  if (bruto.includes('\0')) return { problema: 'naoAceito' };
  const texto = bruto.replace(/\p{White_Space}+/gu, ' ').trim();
  if (!CARACTERE_VISIVEL.test(texto)) return { problema: 'vazio' };
  return contarTexto(texto, TEXTO_ITEM_MAX) > TEXTO_ITEM_MAX ? { problema: 'longoDemais' } : { texto };
}
