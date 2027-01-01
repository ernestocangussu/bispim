import { useEffect } from 'react';
import { textos } from '../shared/textos';
import { Camada } from './camadas';
import { aoContinuarEditando } from './guarda';
import { ListaViagens } from './ListaViagens';
import { Link, useMensagens } from './ui';
import { useViagens } from './useViagens';

interface Props {
  conta: string;
  /** A viagem aberta e o endereço em que ela está. */
  aberta: { id: string; caminho: string };
  aoFechar: () => void;
}

/** Folha "Suas viagens", aberta pelo nome da viagem no topo do iPhone: trocar de viagem, ou ir à lista. */
export function SuasViagens({ conta, aberta, aoFechar }: Props) {
  const { erro } = useMensagens();
  const { estado, recarregar } = useViagens(conta, { comAnterior: true });

  function fechar() {
    // Uma falha ao ler a lista não é assunto da viagem que fica na tela.
    erro(null);
    aoFechar();
  }
  useEffect(() => aoContinuarEditando(fechar));

  return (
    <Camada
      tipo="folha"
      titulo={textos.viagens.suas}
      testid="folha"
      alca
      aoFechar={fechar}
      pe={
        <Link para="/" data-testid="ver-todas" className="bt bt-suave bt-largo" aoNavegar={aoFechar}>
          {textos.viagens.verTodas}
        </Link>
      }
    >
      <ListaViagens
        estado={estado}
        admin={false}
        troca={{ ...aberta, aoNavegar: aoFechar }}
        aoTentarDeNovo={() => {
          erro(null);
          void recarregar();
        }}
      />
    </Camada>
  );
}
