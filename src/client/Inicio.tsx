import { Block, BlockTitle } from 'konsta/react';
import { textos } from '../shared/textos';
import type { Usuario } from './conta';
import { ListaViagens } from './ListaViagens';
import { MeuNome } from './MeuNome';
import { useViagens } from './useViagens';

interface Props {
  usuario: Usuario;
  aoTrocarNome: (nome: string) => void;
}

/**
 * `/` com sessão, no iPhone: lista de viagens e o próprio nome. Sem criar, editar nem excluir viagem.
 * Use `key` com a conta: nada de uma conta fica na tela da outra.
 */
export function Inicio({ usuario, aoTrocarNome }: Props) {
  const { estado, recarregar } = useViagens(usuario.id);
  return (
    <>
      <BlockTitle>{textos.viagens.titulo}</BlockTitle>
      <Block>
        <ListaViagens estado={estado} admin={false} aoTentarDeNovo={() => void recarregar()} />
      </Block>
      <Block>
        <MeuNome usuario={usuario} aoTrocar={aoTrocarNome} />
      </Block>
    </>
  );
}
