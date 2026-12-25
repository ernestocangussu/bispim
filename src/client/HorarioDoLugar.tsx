import { textos } from '../shared/textos';
import type { Lugar } from './api';
import { Icone } from './icones';
import { blocoDe, horarioDoLugar, textoDoHorario } from './lugares';

/** O horário do lugar no dia do bloco. Nada em "Para visitar", sem horário ou sem saber lê-lo. */
export function HorarioDoLugar({ lugar, dia }: { lugar: Lugar; dia: string | null }) {
  const faixas = horarioDoLugar(lugar, dia);
  if (!faixas) return null;
  const fechado = faixas.length === 0;
  return (
    <span
      data-testid={`horario-lugar-${lugar.id}-${blocoDe(dia)}`}
      className={`horario-lugar ${fechado ? 'lugar-fechado' : ''}`}
    >
      {fechado && <Icone nome="circle-alert" />}
      <span>{fechado ? textos.lugares.horario.fechado : textoDoHorario(faixas)}</span>
    </span>
  );
}
