// Regras dos gastos do grupo (F05), iguais no navegador e no Worker. Dinheiro é sempre inteiro: centavos, pence ou cents.
import { dataValida } from './viagem';

export const MOEDAS = ['GBP', 'EUR', 'BRL'] as const;
export type Moeda = (typeof MOEDAS)[number];

export const GASTOS_POR_VIAGEM_MAX = 300; // com os excluídos: eles também vão na lista
export const ACERTOS_POR_VIAGEM_MAX = 200;
/** Versões guardadas de um gasto. Cheio, ele ainda pode ser excluído. */
export const MUDANCAS_POR_GASTO_MAX = 100;
export const VALOR_MAX = 99_999_999;
export const DESCRICAO_MAX = 80;

/** Quanto vale 1 euro, em milionésimos: 0,83718 → 837180. */
export type Taxas = { gbpE6: number; brlE6: number };

export interface Gasto {
  id: string;
  /** Quem lançou. */
  criadoPor: string;
  pagador: string;
  descricao: string;
  /** AAAA-MM-DD, no aparelho de quem lançou. */
  dia: string;
  /** O que foi pago. */
  moeda: Moeda;
  valor: number;
  /** O que se divide: igual ao pago, se não houve conversão. */
  moedaTotal: Moeda;
  total: number;
  /** O dia útil da cotação; null sem conversão ou com o total digitado. */
  taxaDia: string | null;
  /** O total convertido foi digitado. */
  informado: boolean;
  rev: number;
  criadoEm: number;
  /** Quanto cabe a cada pessoa da divisão, em `moedaTotal`. */
  partes: Record<string, number>;
  /** Alguém já corrigiu o gasto. */
  editado: boolean;
  excluido: { por: string; em: number } | null;
}

/** O que uma correção pode mudar, e o que o histórico guarda. */
export type DadosDoGasto = Pick<
  Gasto,
  'pagador' | 'descricao' | 'dia' | 'moeda' | 'valor' | 'moedaTotal' | 'total' | 'taxaDia' | 'informado' | 'partes'
>;

/** Uma mudança no gasto. */
export interface VersaoDoGasto {
  /** A de antes da mudança. */
  rev: number;
  acao: 'editou' | 'excluiu' | 'restaurou';
  por: string;
  em: number;
  /** null se a pessoa não estava no gasto antes; `depois`, se não ficou nele. */
  antes: DadosDoGasto | null;
  depois: DadosDoGasto | null;
}

/** Um gasto de que tiraram a pessoa, como era quando ela ainda estava nele. */
export interface GastoTirado extends Pick<Gasto, 'descricao' | 'dia' | 'moeda' | 'total'> {
  gastoId: string;
  por: string;
  porNome: string;
  em: number;
  /** Era a pessoa que tinha pagado. */
  pagou: boolean;
  /** null se ela não dividia. */
  parte: number | null;
}

export interface Acerto {
  id: string;
  /** Quem enviou o dinheiro. */
  de: string;
  para: string;
  moeda: Moeda;
  valor: number;
  dia: string;
  criadoPor: string;
  criadoEm: number;
  cancelado: { por: string; em: number } | null;
}

export const ehMoeda = (bruto: unknown): bruto is Moeda => (MOEDAS as readonly unknown[]).includes(bruto);

/** Inteiro de 1 a VALOR_MAX. */
export const valorAceito = (valor: unknown): valor is number =>
  Number.isInteger(valor) && (valor as number) >= 1 && (valor as number) <= VALOR_MAX;

const DIA_MS = 24 * 60 * 60 * 1000;

/** O primeiro e o último dia aceitos: de dois anos atrás até amanhã, em UTC (quem está adiante no fuso). */
export function diasAceitos(agora: number): { min: string; max: string } {
  const inicio = new Date(agora);
  inicio.setUTCFullYear(inicio.getUTCFullYear() - 2);
  return { min: inicio.toISOString().slice(0, 10), max: new Date(agora + DIA_MS).toISOString().slice(0, 10) };
}

export function diaAceito(dia: unknown, agora: number): dia is string {
  const { min, max } = diasAceitos(agora);
  return dataValida(dia) && dia >= min && dia <= max;
}

/** Ninguém deve nada: quem pagou é o único na divisão. Não se converte nem fixa a moeda do grupo. */
export const soDeQuemPagou = (pagador: string, pessoas: readonly string[]) => pessoas.every((p) => p === pagador);

const taxaDe = (moeda: Moeda, taxas: Taxas): bigint =>
  moeda === 'EUR' ? 1_000_000n : BigInt(moeda === 'GBP' ? taxas.gbpE6 : taxas.brlE6);

/** Arredonda uma vez, metade para cima. Pode dar 0. */
export function converter(valor: number, de: Moeda, para: Moeda, taxas: Taxas): number {
  if (de === para) return valor;
  const divisor = taxaDe(de, taxas);
  return Number((BigInt(valor) * taxaDe(para, taxas) * 2n + divisor) / (divisor * 2n));
}

/**
 * Divide `total` pelos pesos (inteiros); a soma das partes é sempre o total. Os centavos que sobram vão aos maiores restos
 * e, no empate, a partir de uma posição tirada do id, para não caírem sempre na mesma pessoa. A ordem de `pessoas` não muda
 * o resultado.
 *
 * Congelada: `ehPorIgual` a refaz para saber como um gasto gravado foi dividido. Com outra conta, os gastos por igual de
 * antes pareceriam divididos por valores.
 */
export function repartir(total: number, pessoas: string[], pesos: number[], idDoGasto: string): Record<string, number> {
  const n = pessoas.length;
  const soma = pesos.reduce((s, p) => s + BigInt(p), 0n);
  const inicio = [...idDoGasto].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 0) % n;
  const partes = pessoas
    .map((pessoa, i) => ({ pessoa, peso: BigInt(pesos[i]!) }))
    .sort((a, b) => (a.pessoa < b.pessoa ? -1 : 1))
    .map(({ pessoa, peso }, i) => {
      const bruto = BigInt(total) * peso;
      return { pessoa, valor: bruto / soma, resto: bruto % soma, vez: (i - inicio + n) % n };
    });
  const sobra = total - Number(partes.reduce((s, p) => s + p.valor, 0n));
  const porResto = [...partes].sort((a, b) => (a.resto === b.resto ? a.vez - b.vez : a.resto > b.resto ? -1 : 1));
  for (const p of porResto.slice(0, sobra)) p.valor += 1n;
  return Object.fromEntries(partes.map((p) => [p.pessoa, Number(p.valor)]));
}

export const mesmasPartes = (a: Record<string, number>, b: Record<string, number>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((p) => Object.hasOwn(b, p) && a[p] === b[p]);

/** Quanto cabe a cada pessoa num pedido de gasto: as partes que ele traz ou, sem elas, por igual. */
export const partesDe = (
  { total, pessoas, partes }: { total: number; pessoas: string[]; partes?: Record<string, number> | null },
  idDoGasto: string,
): Record<string, number> =>
  partes ??
  repartir(
    total,
    pessoas,
    pessoas.map(() => 1),
    idDoGasto,
  );

/** O gasto foi dividido por igual? Nada no banco diz: as partes gravadas são as que a divisão por igual dá. */
export const ehPorIgual = (total: number, partes: Record<string, number>, idDoGasto: string): boolean =>
  mesmasPartes(partes, partesDe({ total, pessoas: Object.keys(partes) }, idDoGasto));

/**
 * Quanto cada pessoa deve a `eu` (positivo) ou `eu` a ela (negativo). Quem está quite não aparece. Ignora os gastos
 * excluídos e os acertos desfeitos.
 */
export function saldosPorPar(eu: string, gastos: Omit<Gasto, 'editado'>[], acertos: Acerto[]): Record<string, number> {
  const saldos = new Map<string, number>();
  const somar = (pessoa: string, valor: number) => saldos.set(pessoa, (saldos.get(pessoa) ?? 0) + valor);
  for (const g of gastos) {
    if (g.excluido) continue;
    for (const [pessoa, valor] of Object.entries(g.partes)) {
      if (pessoa === g.pagador) continue;
      if (g.pagador === eu) somar(pessoa, valor);
      else if (pessoa === eu) somar(g.pagador, -valor);
    }
  }
  for (const a of acertos) {
    if (a.cancelado || a.de === a.para) continue;
    if (a.de === eu) somar(a.para, a.valor);
    else if (a.para === eu) somar(a.de, -a.valor);
  }
  return Object.fromEntries([...saldos].filter(([, valor]) => valor !== 0));
}
