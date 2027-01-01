import { useEffect, useLayoutEffect } from 'react';
import { textos } from '../shared/textos';
import { useTelaOcupada } from './camadas';
import type { Usuario } from './conta';
import { hojeLocal } from './datas';
import { BotaoGuardados, useDemorou } from './TelaGuardados';
import { ListaViagens } from './ListaViagens';
import { caminhoDaViagem, navegar } from './rota';
import { viagemParaAbrir } from './roteiro';
import { useMensagens } from './ui';
import { useViagens } from './useViagens';

interface Props {
  usuario: Usuario;
  podeAbrir: () => boolean;
  /** Abriu a viagem, ou ficou na lista: não se decide de novo. */
  aoDecidirAbertura: () => void;
  /** A lista chegou, ou falhou, e é ela que fica na tela. */
  aoTerminarDeLer: () => void;
}

/**
 * `/` com sessão, no iPhone: lista de viagens, sem criar, editar nem excluir. Logo depois de a página carregar, abre
 * sozinha a viagem em andamento ou a próxima (F16, C1). Com uma mensagem ou folha na tela, fica na lista.
 */
export function Inicio({ usuario, podeAbrir, aoDecidirAbertura, aoTerminarDeLer }: Props) {
  const { erro } = useMensagens();
  const { estado, recarregar } = useViagens(usuario.id);
  const ocupada = useTelaOcupada();

  const decide = estado.tipo === 'pronto' && podeAbrir();
  const alvo = decide && !ocupada ? viagemParaAbrir(estado.viagens, hojeLocal()) : null;
  // Antes de o navegador pintar: a lista não pisca no caminho.
  useLayoutEffect(() => {
    if (!decide) return;
    aoDecidirAbertura();
    if (alvo !== null) navegar(caminhoDaViagem(alvo, false), { substituir: true });
  });

  const carregando = estado.tipo === 'carregando';
  const ficou = !carregando && alvo === null;
  useEffect(() => {
    if (ficou) aoTerminarDeLer();
  }, [ficou, aoTerminarDeLer]);
  const demorou = useDemorou(carregando);
  const naoLeu = estado.tipo === 'falhou' || (estado.tipo === 'pronto' && estado.desatualizada);

  return (
    <div className="pilha">
      <h1 className="titulo-grande">{textos.viagens.titulo}</h1>
      <ListaViagens
        estado={alvo === null ? estado : { tipo: 'carregando' }}
        admin={false}
        aoTentarDeNovo={() => {
          erro(null);
          void recarregar();
        }}
      />
      {(demorou || naoLeu) && <BotaoGuardados conta={usuario.id} />}
    </div>
  );
}
