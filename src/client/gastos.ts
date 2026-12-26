// O que a tela de Gastos mostra (F05): ler e escrever valores, agrupar por dia e dizer quem vê.
import { soDeQuemPagou, VALOR_MAX, type Gasto, type Moeda } from '../shared/gasto';
import { textos } from '../shared/textos';
import { diaPorExtenso, diaPorExtensoComAno } from './datas';

const t = textos.gastos;

/**
 * O valor digitado, em centavos: "12,5" e "12.50" → 1250. O último `,` ou `.` seguido de 1 ou 2 dígitos é o decimal; os
 * outros só separam milhares ("1.234" é 1.234,00). null: vazio, zero, negativo, acima do máximo ou outro formato.
 */
export function lerValor(texto: string): number | null {
  const partes = /^([\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(texto.trim());
  if (!partes) return null;
  const [, inteiro = '', decimal = ''] = partes;
  if (inteiro === '' ? decimal === '' : !/^(\d+|[1-9]\d{0,2}([.,])\d{3}(\2\d{3})*)$/.test(inteiro)) return null;
  const valor = Number(inteiro.replace(/[.,]/g, '')) * 100 + Number(decimal.padEnd(2, '0'));
  return valor >= 1 && valor <= VALOR_MAX ? valor : null;
}

/** Um número bem maior que o aceito, e não um texto que não é número. */
export const passaDoMaximo = (texto: string): boolean =>
  /^[1-9][\d.,]*$/.test(texto.trim()) && texto.replace(/[.,]\d{1,2}\s*$/, '').replace(/\D/g, '').length > 6;

const formato = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 4186 em libras → "£41,86". */
export const dinheiro = (valor: number, moeda: Moeda): string => `${t.simbolos[moeda]}${formato.format(valor / 100)}`;

/** O que o gasto custa para `eu`: a parte, só dele, ou nada. */
export function minhaParte(g: Gasto, eu: string): string {
  const pessoas = Object.keys(g.partes);
  if (g.pagador === eu && soDeQuemPagou(eu, pessoas)) return t.soSeu;
  return Object.hasOwn(g.partes, eu) ? t.suaParte(dinheiro(g.partes[eu]!, g.moedaTotal)) : t.naoDivide;
}

/** "£41,86 · valor informado" ou "≈ £41,86 · cotação de 24/12"; null se não houve conversão. */
export function convertido(g: Gasto): string | null {
  if (g.moeda === g.moedaTotal) return null;
  const total = dinheiro(g.total, g.moedaTotal);
  return g.informado || g.taxaDia === null ? t.informado(total) : t.convertido(total, diaEMes(g.taxaDia));
}

/** AAAA-MM-DD para "24/12". */
export const diaEMes = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** O dia no alto de um bloco; com o ano, se não é o de agora. */
export const tituloDoDiaDeGasto = (dia: string, hoje: string): string =>
  dia.slice(0, 4) === hoje.slice(0, 4) ? diaPorExtenso(dia) : diaPorExtensoComAno(dia);

/** Os que valem, por dia, na ordem em que vieram (do mais novo ao mais antigo), e os excluídos à parte. */
export function separarGastos(gastos: Gasto[]): { dias: { dia: string; gastos: Gasto[] }[]; excluidos: Gasto[] } {
  const dias = new Map<string, Gasto[]>();
  for (const g of gastos) if (!g.excluido) dias.set(g.dia, [...(dias.get(g.dia) ?? []), g]);
  return {
    dias: [...dias].map(([dia, doDia]) => ({ dia, gastos: doDia })),
    excluidos: gastos.filter((g) => g.excluido),
  };
}

const NOMES_MAX = 4;

/** "Ana e Beto veem este gasto". Com muita gente, os primeiros e quantos mais: o texto fica num pé que não rola. */
export function quemVe(nomes: string[]): string {
  if (nomes.length <= 1) return t.soVoceVe;
  return t.veem(nomes.length <= NOMES_MAX ? nomes : [...nomes.slice(0, 3), t.maisPessoas(nomes.length - 3)]);
}
