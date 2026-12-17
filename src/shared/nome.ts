// Regra do nome de exibição, igual no navegador e no Worker.
// Conta caracteres como o usuário os vê (grafemas): "🇧🇷" vale 1.
import { textos } from './textos';

export const NOME_MAX = 40;
// Teto em unidades UTF-16: um único grafema pode ter milhares de acentos.
const UNIDADES_MAX = 200;

// U+2800 (braille vazio) é um símbolo para o Unicode, mas aparece em branco.
const CARACTERE_VISIVEL = /[^\p{Default_Ignorable_Code_Point}\p{White_Space}\p{M}\u2800]/u;
// Controles, quebras de linha do Unicode e caracteres que invertem a direção do texto.
const NAO_ACEITO = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;

export type ResultadoNome = { ok: true; nome: string } | { ok: false; erro: string };

const segmentador = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

export function contarCaracteres(texto: string): number {
  let total = 0;
  for (const _ of segmentador.segment(texto)) total++;
  return total;
}

export function validarNome(bruto: unknown): ResultadoNome {
  if (typeof bruto !== 'string') return { ok: false, erro: textos.nome.vazio };
  const nome = bruto.trim();
  if (nome.length === 0) return { ok: false, erro: textos.nome.vazio };
  if (!CARACTERE_VISIVEL.test(nome)) return { ok: false, erro: textos.nome.vazio };
  // O teto vem antes: evita contar grafemas em texto enorme.
  if (nome.length > UNIDADES_MAX || contarCaracteres(nome) > NOME_MAX) {
    return { ok: false, erro: textos.nome.longoDemais(NOME_MAX) };
  }
  if (NAO_ACEITO.test(nome)) return { ok: false, erro: textos.nome.naoAceito };
  return { ok: true, nome };
}
