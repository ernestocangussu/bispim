// Datas presas à viagem (I09), iguais no navegador e no Worker. O dia é sempre o da hora local da ponta, como foi
// digitada, sem conversão de fuso. O Worker confere a mesma regra em SQL, no comando que grava (reservas.ts).
import type { TipoReserva } from './reserva';

export interface Periodo {
  dataInicio: string; // AAAA-MM-DD
  dataFim: string;
}

export interface DatasDaReserva {
  tipo: TipoReserva;
  inicio: string; // `local`: AAAA-MM-DD ou AAAA-MM-DDTHH:MM
  fim: string | null;
}

/** Tipos que podem terminar até um dia depois do fim da viagem. */
export const TERMINAM_NO_DIA_SEGUINTE: readonly TipoReserva[] = ['voo', 'trem', 'onibus', 'traslado'];

const DIA_MS = 86_400_000;
const diaDe = (local: string) => local.slice(0, 10);
const naViagem = (viagem: Periodo, dia: string) => dia >= viagem.dataInicio && dia <= viagem.dataFim;

/** Último dia em que uma reserva deste tipo pode terminar: dataFim, ou o dia seguinte no transporte. */
export function ultimoDiaDoFim(viagem: Periodo, tipo: TipoReserva): string {
  if (!TERMINAM_NO_DIA_SEGUINTE.includes(tipo)) return viagem.dataFim;
  return diaDe(new Date(Date.parse(`${viagem.dataFim}T00:00:00Z`) + DIA_MS).toISOString());
}

/** `min` e `max` dos dois campos de data. `inicioData` é o valor do campo de início ('' se vazio). */
export function limitesDosCampos(
  viagem: Periodo,
  tipo: TipoReserva,
  inicioData: string,
): { inicio: { min: string; max: string }; fim: { min: string; max: string } } {
  return {
    inicio: { min: viagem.dataInicio, max: viagem.dataFim },
    fim: {
      min: naViagem(viagem, inicioData) ? inicioData : viagem.dataInicio,
      max: ultimoDiaDoFim(viagem, tipo),
    },
  };
}

/** O início está fora da viagem. O mesmo dia já gravado não conta. */
export function inicioFora(viagem: Periodo, inicio: string, gravada?: DatasDaReserva): boolean {
  const dia = diaDe(inicio);
  return !naViagem(viagem, dia) && !(gravada && diaDe(gravada.inicio) === dia);
}

/** O fim passa do limite do tipo. O mesmo dia já gravado não conta, se já passava do limite do tipo gravado. */
export function fimFora(
  viagem: Periodo,
  { tipo, fim }: Pick<DatasDaReserva, 'tipo' | 'fim'>,
  gravada?: DatasDaReserva,
): boolean {
  if (fim === null || diaDe(fim) <= ultimoDiaDoFim(viagem, tipo)) return false;
  const jaEstavaFora =
    !!gravada?.fim && diaDe(gravada.fim) === diaDe(fim) && diaDe(fim) > ultimoDiaDoFim(viagem, gravada.tipo);
  return !jaEstavaFora;
}

/** O que está fora da viagem. Com `gravada`, a data que já estava fora e não mudou de dia não conta. */
export function foraDasDatas(
  viagem: Periodo,
  nova: DatasDaReserva,
  gravada?: DatasDaReserva,
): 'inicio_fora_da_viagem' | 'fim_fora_da_viagem' | null {
  if (inicioFora(viagem, nova.inicio, gravada)) return 'inicio_fora_da_viagem';
  return fimFora(viagem, nova, gravada) ? 'fim_fora_da_viagem' : null;
}
