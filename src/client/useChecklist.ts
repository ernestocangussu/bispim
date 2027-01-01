// O checklist da viagem aberta (F19): a leitura, com os toques ainda não confirmados por cima.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { ErroApi, type ItemDoChecklist } from './api';
import { comPendentes } from './checklist';
import {
  esquecerLidas,
  itemOcupado,
  lerChecklist,
  marcar,
  pendentesDe,
  registrarLeitor,
  useMarcas,
  type ChecklistLido,
} from './marcas-do-checklist';
import { avisaDepoisDeSair, guardarFalha } from './fora-da-tela';
import { useMensagens } from './ui';
import { telaSemConta, useParteDaViagem, type LeituraReservas } from './useReservas';

export function useChecklist(leitura: LeituraReservas, nomeDaViagem: string) {
  const { conta, viagemId, membros } = leitura;
  const { erro } = useMensagens();
  const parte = useParteDaViagem<ChecklistLido>(lerChecklist, leitura);
  useMarcas();
  const { lista } = parte;
  const eu = { id: conta, nome: membros.find((m) => m.id === conta)?.nome ?? '' };
  const itens = lista && comPendentes(lista.itens, pendentesDe(conta, viagemId, lista.desde), eu);

  useEffect(() => {
    if (lista) esquecerLidas(conta, viagemId, lista.desde);
  }, [lista, conta, viagemId]);

  /** Lê e põe na tela. Rejeita se não deu; a tela já fica marcada como velha, ou a viagem é conferida (404). */
  async function lerDeNovo(): Promise<ChecklistLido> {
    try {
      return await parte.carregar();
    } catch (e) {
      if (e instanceof ErroApi && e.status === 404) parte.aoPerder.current();
      else if (!telaSemConta(e)) parte.setDesatualizada(true);
      throw e;
    }
  }
  const lerAtual = useRef(lerDeNovo);
  useLayoutEffect(() => {
    lerAtual.current = lerDeNovo;
  });
  useLayoutEffect(() => registrarLeitor(conta, viagemId, () => lerAtual.current()), [conta, viagemId]);

  /** Como dizer a falha de uma marca feita agora: se a pessoa já tiver saído daqui, ela fica à vista até ser fechada. */
  function avisoDaMarca() {
    const daqui = window.location.pathname;
    const guarda = avisaDepoisDeSair();
    return (falha: string) => {
      if (guarda && window.location.pathname !== daqui) guardarFalha(falha, () => falha);
      else erro(falha);
    };
  }

  return {
    /** null: ainda não lida, ou a primeira leitura falhou. */
    itens,
    /** O que está na tela pode ser velho; sem `itens`, a leitura falhou. */
    velho: parte.falhou || parte.desatualizada,
    lendo: parte.lendo,
    lerDeNovo,
    /** Relê depois de uma escrita que valeu. */
    reler: parte.reler,
    /** Uma edição ou exclusão dele está a caminho. */
    ocupado: (itemId: string) => itemOcupado(conta, viagemId, itemId),
    /** Põe na lista o que uma escrita acabou de gravar. */
    ajustar: (mudar: (itens: ItemDoChecklist[]) => ItemDoChecklist[]) =>
      parte.ajustar((lido) => ({ ...lido, itens: mudar(lido.itens) })),
    marcar: (item: ItemDoChecklist, marcada: boolean, de?: string) =>
      marcar({ conta, viagemId, nomeDaViagem, item, marcada, de, avisar: avisoDaMarca() }),
  };
}

export type Checklist = ReturnType<typeof useChecklist>;
