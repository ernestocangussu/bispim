// Regra do nome de exibição, igual no navegador e no Worker.
// Conta caracteres como o usuário os vê (grafemas): "🇧🇷" vale 1.
import { textos } from './textos';

export const NOME_MAX = 40;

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
  if (contarCaracteres(nome) > NOME_MAX) {
    return { ok: false, erro: textos.nome.longoDemais(NOME_MAX) };
  }
  return { ok: true, nome };
}
