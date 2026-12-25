import { useState } from 'react';
import type { Viagem } from './api';
import { Reservas } from './Reservas';
import { RoteiroNoComputador } from './RoteiroNoComputador';
import { SecaoLugares } from './SecaoLugares';
import { useOrdem } from './useOrdem';
import { useLugares, useReservas, type LeituraReservas } from './useReservas';
import { useTempos } from './useTempos';

type Leitura = Pick<LeituraReservas, 'ref' | 'aoLer'>;

interface Props extends Pick<LeituraReservas, 'conta' | 'aoPerderViagem'> {
  secao: 'roteiro' | 'reservas' | 'lugares' | 'grupo';
  viagem: Viagem;
  leituraDasReservas: Leitura;
  leituraDosLugares: Leitura;
  leituraDaOrdem: Leitura;
  /** Relê a viagem (datas e papel); null se não deu. */
  relerViagem: () => Promise<Viagem | null>;
  /** Relê tudo o que está na tela; true se veio tudo; 'sumiu' se a viagem não existe mais para a pessoa. */
  relerTudo: () => Promise<boolean | 'sumiu'>;
}

/**
 * As seções da viagem no computador, menos o Grupo. As leituras ficam aqui: o Roteiro mostra as mesmas reservas e os
 * mesmos lugares das outras duas.
 */
export function SecoesNoComputador(props: Props) {
  const { secao, viagem, conta, aoPerderViagem, relerViagem, relerTudo } = props;
  const viagemId = viagem.id;
  const comum = { viagemId, conta, membros: viagem.membros, aoPerderViagem };
  const reservas = useReservas({ ...comum, ...props.leituraDasReservas });
  const lugares = useLugares({ ...comum, ...props.leituraDosLugares });
  // A ordem só é lida quando o Roteiro abre pela primeira vez; daí em diante, é relida com o resto.
  const noRoteiro = secao === 'roteiro';
  const [roteiroAberto, setRoteiroAberto] = useState(noRoteiro);
  if (noRoteiro && !roteiroAberto) setRoteiroAberto(true);
  const ordem = useOrdem({ ...comum, ...props.leituraDaOrdem, ligada: roteiroAberto }, viagem.nome, relerTudo);
  const tempos = useTempos(conta, viagemId);

  return (
    <>
      {noRoteiro && (
        <RoteiroNoComputador viagem={viagem} reservas={reservas} lugares={lugares} ordem={ordem} tempos={tempos} />
      )}
      {/* Fora da vista, e não desmontadas: ver outra seção não apaga o que está sendo digitado nem corta um envio. */}
      <div hidden={secao !== 'reservas'}>
        <Reservas
          visivel={secao === 'reservas'}
          viagemId={viagemId}
          conta={conta}
          membros={viagem.membros}
          leitura={reservas}
          viagem={viagem}
          relerViagem={relerViagem}
        />
      </div>
      <div hidden={secao !== 'lugares'}>
        <SecaoLugares viagemId={viagemId} conta={conta} leitura={lugares} viagem={viagem} relerViagem={relerViagem} />
      </div>
    </>
  );
}
