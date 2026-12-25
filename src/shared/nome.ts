// Regra do nome de exibição, igual no navegador e no Worker.
// Conta caracteres como o usuário os vê (grafemas): "🇧🇷" vale 1.
import { textos } from './textos';

export const NOME_MAX = 40;
// Teto em unidades UTF-16 (200 para o nome de pessoa): um único grafema pode ter milhares de acentos.
const UNIDADES_POR_CARACTERE = 5;

// U+2800 (braille vazio) é um símbolo para o Unicode, mas aparece em branco.
export const CARACTERE_VISIVEL = /[^\p{Default_Ignorable_Code_Point}\p{White_Space}\p{M}\u2800]/u;
// Controles, quebras de linha do Unicode e caracteres que invertem a direção do texto.
const NAO_ACEITO = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;

export type ResultadoNome = { ok: true; nome: string } | { ok: false; erro: string };

const segmentador = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

export function contarCaracteres(texto: string): number {
  let total = 0;
  for (const _ of segmentador.segment(texto)) total++;
  return total;
}

export type ProblemaNome = 'vazio' | 'longoDemais' | 'naoAceito';

/** Regra comum do nome de pessoa e do nome de viagem, que só diferem no tamanho. Devolve o nome sem espaços nas pontas. */
export function conferirNome(bruto: unknown, max: number): { nome: string } | { problema: ProblemaNome } {
  if (typeof bruto !== 'string') return { problema: 'vazio' };
  const nome = bruto.trim();
  if (!CARACTERE_VISIVEL.test(nome)) return { problema: 'vazio' };
  // O teto vem antes: evita contar grafemas em texto enorme.
  if (nome.length > max * UNIDADES_POR_CARACTERE || contarCaracteres(nome) > max) return { problema: 'longoDemais' };
  if (NAO_ACEITO.test(nome)) return { problema: 'naoAceito' };
  return { nome };
}

export function validarNome(bruto: unknown): ResultadoNome {
  const resultado = conferirNome(bruto, NOME_MAX);
  if ('nome' in resultado) return { ok: true, nome: resultado.nome };
  const { problema } = resultado;
  return { ok: false, erro: problema === 'longoDemais' ? textos.nome.longoDemais(NOME_MAX) : textos.nome[problema] };
}
