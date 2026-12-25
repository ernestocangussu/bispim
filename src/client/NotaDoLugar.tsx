import type { Lugar } from './api';
import { blocoDe } from './lugares';

/** A nota do lugar, inteira, com as quebras de linha. Só texto: um endereço nela não vira link. Sem nota, nada. */
export function NotaDoLugar({ lugar, dia }: { lugar: Lugar; dia: string | null }) {
  if (!lugar.nota) return null;
  return (
    <p data-testid={`nota-lugar-${lugar.id}-${blocoDe(dia)}`} className="nota-lugar">
      {lugar.nota}
    </p>
  );
}
