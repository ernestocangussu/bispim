import { textos } from '../shared/textos';
import type { Lugar } from './api';

const { antes, geoapify, osm } = textos.lugares.credito;

interface Props {
  lugares: Lugar[];
  /** Alguma estimativa da tela usa um ponto achado pelo nome e endereço (F12). */
  comEstimativa?: boolean;
}

/** Crédito que as licenças da Geoapify e do OpenStreetMap pedem, só se a tela mostra algo que veio deles (F10, PR 3). */
export function CreditoOsm({ lugares, comEstimativa = false }: Props) {
  if (!comEstimativa && !lugares.some((l) => l.tipoLugar)) return null;
  // O Safari do Mac não leva o Tab a links por padrão.
  const fora = { target: '_blank', rel: 'noopener noreferrer', tabIndex: 0 };
  return (
    <p data-testid="credito-osm" className="mini credito-osm">
      {`${antes} `}
      <a {...fora} href="https://www.geoapify.com/">
        {geoapify}
      </a>
      {', © '}
      <a {...fora} href="https://www.openstreetmap.org/copyright">
        {osm}
      </a>
    </p>
  );
}
