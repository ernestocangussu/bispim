import { linkDeRota } from '../shared/rota-maps';
import { textos } from '../shared/textos';
import type { Reserva } from './api';
import { Icone } from './icones';

/** Uma reserva ou, com os mesmos campos, um lugar. */
type Destino = Pick<Reserva, 'tipo' | 'titulo' | 'origem' | 'ponto' | 'lugarMaps'>;

/**
 * Link que abre o Google Maps com a rota até a reserva; nada, se não há para onde ir. O endereço vem só de
 * `linkDeRota`, e nunca do link colado pela pessoa. Abre fora do app: o detalhe continua aberto.
 */
export function ComoChegar({ reserva: r, emLinha = false }: { reserva: Destino; emLinha?: boolean }) {
  const rota = linkDeRota({ ...r, lugarMaps: r.lugarMaps ?? null });
  if (!rota) return null;
  const { comoChegar, comoChegarA } = textos.reservas;
  const link = {
    href: rota,
    target: '_blank',
    rel: 'noopener noreferrer',
    // O Safari do Mac não leva o Tab a links por padrão.
    tabIndex: 0,
    'data-testid': 'como-chegar',
    // À vista, só a ação; para quem ouve a tela, também o lugar.
    'aria-label': comoChegarA(r.origem ?? r.titulo),
  };
  if (!emLinha) {
    return (
      <div className="acoes">
        <a {...link} className="bt bt-suave">
          <Icone nome="navigation" />
          <span>{comoChegar}</span>
        </a>
      </div>
    );
  }
  return (
    <div className="grupo">
      <a {...link} className="linha">
        <span className="ladrilho tipo-convite">
          <Icone nome="navigation" />
        </span>
        <span className="linha-texto">
          <span className="linha-titulo">{comoChegar}</span>
        </span>
        <Icone nome="chevron-right" />
      </a>
    </div>
  );
}
