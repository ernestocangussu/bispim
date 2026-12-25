// Textos da capa e dos dias do Roteiro, sem React.
import { diaTodo } from '../shared/reserva';
import { textos } from '../shared/textos';
import type { Reserva } from './api';
import { diaPorExtenso } from './datas';
import { horaComSigla } from './horarioReserva';
import type { Contagem } from './roteiro';

const tr = textos.roteiro;

/** O texto da contagem em três partes, para a tela destacar o número. Encerrada: só a primeira. */
export function partesDaContagem(c: Contagem): readonly [antes: string, numero: number | null, depois: string] {
  if (c.tipo === 'encerrada') return [tr.encerrada, null, ''];
  return c.tipo === 'faltam' ? tr.faltam(c.dias) : tr.diaDeTotal(c.n, c.total);
}

/** "Faltam 12 dias", "Falta 1 dia", "Dia 3 de 10" ou "Viagem encerrada". */
export function textoDaContagem(c: Contagem): string {
  const [antes, numero, depois] = partesDaContagem(c);
  return `${antes}${numero ?? ''}${depois}`;
}

/** "Hospedagem: X" ou, no último dia, a saída. */
export function textoDaHospedagem(r: Reserva, dia: string): string {
  if (r.fim?.local.slice(0, 10) !== dia) return tr.hospedagem(r.titulo);
  return diaTodo(r.fim.local) ? tr.saidaNoDia(r.titulo) : tr.saidaAs(r.titulo, horaComSigla(r.fim));
}

/** AAAA-MM-DD para "quinta-feira, 6 de maio". */
export const tituloDoDiaPorExtenso = (dia: string): string => diaPorExtenso(dia);
