import { textos } from '../shared/textos';
import type { Lugar } from './api';

const { antes, antesComHorario, geoapify, osm, podeMudar } = textos.lugares.credito;
const transporte = textos.lugares.creditoTransporte;

interface Props {
  lugares: Lugar[];
  /** Algum horário de lugar está na tela (F10, PR 4): entra o aviso de que ele pode mudar. */
  comHorario?: boolean;
  /** Alguma estimativa da tela usa um ponto achado pelo nome e endereço (F12). */
  comEstimativa?: boolean;
  /** Algum tempo de transporte na tela veio do Transitous (F12, PR 3b). */
  comTransporte?: boolean;
}

/** Crédito que as licenças e as regras de uso das fontes pedem, cada um só se a tela mostra algo que veio dela (F10, F12). */
export function CreditoOsm({ lugares, comHorario = false, comEstimativa = false, comTransporte = false }: Props) {
  const comOsm = comHorario || comEstimativa || lugares.some((l) => l.tipoLugar);
  if (!comOsm && !comTransporte) return null;
  // O Safari do Mac não leva o Tab a links por padrão.
  const fora = { target: '_blank', rel: 'noopener noreferrer', tabIndex: 0 };
  return (
    <p data-testid="credito-osm" className="mini credito-osm">
      {comOsm && (
        <>
          {`${comHorario ? antesComHorario : antes} `}
          <a {...fora} href="https://www.geoapify.com/">
            {geoapify}
          </a>
          {', © '}
          <a {...fora} href="https://www.openstreetmap.org/copyright">
            {osm}
          </a>
          {comHorario && podeMudar}
        </>
      )}
      {comTransporte && (
        <span data-testid="credito-transitous" className="block">
          {`${transporte.antes} `}
          <a {...fora} href="https://transitous.org/sources/">
            {transporte.transitous}
          </a>
        </span>
      )}
    </p>
  );
}
