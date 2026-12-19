// Filtros da lista de reservas, sem React.
import { TIPOS_RESERVA, type TipoReserva } from '../shared/reserva';
import type { Reserva } from './api';

export type FiltroReservas = 'todas' | 'transporte' | 'hospedagem' | 'passeios';

const TIPOS_DO_FILTRO: Record<FiltroReservas, readonly TipoReserva[]> = {
  todas: TIPOS_RESERVA,
  transporte: ['voo', 'trem', 'onibus', 'traslado'],
  hospedagem: ['hospedagem'],
  passeios: ['evento', 'atracao', 'restaurante', 'outro'],
};

/** Na ordem em que aparecem na tela. */
export const FILTROS: readonly FiltroReservas[] = ['todas', 'transporte', 'hospedagem', 'passeios'];

/**
 * Um grupo por tipo, na ordem de `TIPOS_RESERVA`, só com os tipos do filtro que têm reserva. Dentro do grupo, a ordem
 * recebida (a da API).
 */
export function reservasPorTipo(
  reservas: Reserva[],
  filtro: FiltroReservas,
): { tipo: TipoReserva; reservas: Reserva[] }[] {
  return TIPOS_RESERVA.filter((tipo) => TIPOS_DO_FILTRO[filtro].includes(tipo))
    .map((tipo) => ({ tipo, reservas: reservas.filter((r) => r.tipo === tipo) }))
    .filter((g) => g.reservas.length > 0);
}
