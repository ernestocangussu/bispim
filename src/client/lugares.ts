// Contas dos lugares (F10), sem tela.
import { DIAS_POR_LUGAR_MAX, NOTA_LUGAR_MAX } from '../shared/lugar';
import { contarCaracteres } from '../shared/nome';
import type { Periodo } from '../shared/datas-da-viagem';
import { horarioNoDia, type Faixa } from '../shared/horario';
import { textos } from '../shared/textos';
import type { Lugar } from './api';
import { diaEMesCurto } from './datas';

/**
 * Lugares por dia: primeiro os sem dia ("Para visitar", sempre presente), depois os dias que têm lugar, em ordem. Um
 * lugar com vários dias aparece em cada um.
 */
export function lugaresPorDia(lugares: Lugar[]): { dia: string | null; lugares: Lugar[] }[] {
  const porDia = new Map<string, Lugar[]>();
  for (const lugar of lugares) {
    for (const dia of lugar.dias) porDia.set(dia, [...(porDia.get(dia) ?? []), lugar]);
  }
  return [
    { dia: null, lugares: lugares.filter((l) => l.dias.length === 0) },
    ...[...porDia.keys()].sort().map((dia) => ({ dia, lugares: porDia.get(dia)! })),
  ];
}

/** O nome do bloco nos `data-testid`: a data, ou `para-visitar`. */
export const blocoDe = (dia: string | null | undefined) => dia ?? 'para-visitar';

/** "8/2 e 9/2"; sem dias, "Para visitar". */
export const ondeEsta = (dias: string[]): string =>
  dias.length === 0 ? textos.lugares.paraVisitar : textos.lugares.dias(dias.map(diaEMesCurto));

/** Quando o lugar abre no dia ([]: fechado); null: sem dia, sem horário ou sem saber lê-lo, e a tela não diz nada. */
export const horarioDoLugar = ({ horario }: Pick<Lugar, 'horario'>, dia: string | null): Faixa[] | null =>
  horario && dia !== null ? horarioNoDia(horario, dia) : null;

/** Algum horário aparece numa tela com estes lugares em todos os dias deles. */
export const algumHorario = (lugares: Lugar[]): boolean =>
  lugares.some((l) => l.dias.some((dia) => horarioDoLugar(l, dia) !== null));

const hora = (minutos: number) => `${Math.floor(minutos / 60) % 24}:${String(minutos % 60).padStart(2, '0')}`;

/** "10:00–17:00", "12:00–15:00 e 18:00–22:00", "18:00–2:00", "Aberto 24 horas" ou "Fechado neste dia". */
export function textoDoHorario(faixas: Faixa[]): string {
  const t = textos.lugares.horario;
  if (faixas.length === 0) return t.fechado;
  if (faixas.some(([inicio, fim]) => inicio === 0 && fim >= 1440)) return t.sempreAberto;
  return t.faixas(faixas.map(([inicio, fim]) => t.faixa(hora(inicio), hora(fim))));
}

/**
 * Quantos caracteres, como a pessoa os vê, ainda cabem na nota: negativo, se passou do limite. null: longa demais para
 * contar a cada tecla.
 */
export function restamNaNota(texto: string): number | null {
  const nota = texto.trim();
  return nota.length > NOTA_LUGAR_MAX * 5 ? null : NOTA_LUGAR_MAX - contarCaracteres(nota);
}

export type { Periodo };

export const foraDaViagem = (dia: string, v: Periodo) => dia < v.dataInicio || dia > v.dataFim;

const DIA_MS = 86_400_000;
const utc = (dia: string) => Date.parse(`${dia}T00:00:00Z`);

/** Os dias da viagem, em ordem; null se são mais do que cabem num lugar (e numa lista de caixas). */
export function diasDaViagem(v: Periodo): string[] | null {
  const total = Math.round((utc(v.dataFim) - utc(v.dataInicio)) / DIA_MS) + 1;
  if (total > DIAS_POR_LUGAR_MAX) return null;
  return Array.from({ length: total }, (_, i) => new Date(utc(v.dataInicio) + i * DIA_MS).toISOString().slice(0, 10));
}
