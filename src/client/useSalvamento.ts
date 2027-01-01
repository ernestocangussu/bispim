// Salvar um lugar, uma reserva ou a ordem do Roteiro e poder sair antes do fim (F10, PR 3b, C48 e C49; F16, PR 3a, D2).
import type { RefObject } from 'react';
import { useRef } from 'react';
import { textos } from '../shared/textos';
import { ErroApi, ErroRespostaPerdida, gravacaoIncerta, guardarSessaoNaTela, mensagemDe } from './api';
import { avisaDepoisDeSair, comecarSalvamento, guardarFalha } from './fora-da-tela';
import { useMensagens, useTrava } from './ui';
import { relerListas, telaSemConta } from './useReservas';

interface Onde {
  /** A seção de onde se salva: fora da página ou escondida, a pessoa já está em outra tela. */
  raiz: RefObject<HTMLElement | null>;
  conta: string;
  viagemId: string;
  nomeDaViagem: string;
  /** A leitura da lista que as escritas mudam. Sem ela, quem salva cuida de reler. */
  listar?: (conta: string, viagemId: string) => Promise<unknown>;
  /** O que mais dizer junto da falha, a quem saiu. */
  complemento?: () => string[];
}

/** O servidor pode ter gravado: a resposta se perdeu, ou não diz se valeu (o envio de anexos a recebe sem converter). */
export const semCerteza = (e: unknown) =>
  !(e instanceof ErroApi) || e instanceof ErroRespostaPerdida || gravacaoIncerta(e.status, e.codigo);

const motivoDe = (e: unknown) =>
  e instanceof ErroApi && (e.codigo === 'reserva_mudou' || e.codigo === 'ordem_mudou')
    ? textos.viagem.mudouAntes
    : mensagemDe(e);

/**
 * `useTrava` para as escritas de uma seção. Com a pessoa na seção, nada muda: a seção mostra o erro. Se ela saiu antes do
 * fim, a tela em que está relê a lista, e a falha aparece nela, com o nome do que não foi salvo. O que começou no `/admin`
 * também mostra "Salvando…" até terminar, e a falha fica até a pessoa fechá-la.
 */
export function useSalvamento(
  { raiz, conta, viagemId, nomeDaViagem, listar, complemento }: Onde,
  aoTerminar?: () => void,
) {
  const { erro } = useMensagens();
  const { ocupado, rodar: rodarNaTrava, vivo } = useTrava(aoTerminar);
  const falha = useRef<string | null>(null);
  const terminar = useRef(() => {});
  /** A ação em curso começou no `/admin` (fora-da-tela.ts). */
  const avisa = useRef(false);
  const aVista = () => raiz.current !== null && !raiz.current.closest('[hidden]');

  /** O que dizer se, no fim da ação, a pessoa já não estiver aqui; null: valeu. */
  function seSair(oQue: string | null, motivo: string | null = null) {
    if (oQue === null) falha.current = null;
    else if (motivo === null) falha.current = textos.viagem.confiraSeSalvou(oQue, nomeDaViagem);
    else falha.current = textos.viagem.naoSalvou(oQue, nomeDaViagem, motivo);
  }

  function rodar(acao: () => Promise<void>): Promise<void> {
    return rodarNaTrava(async () => {
      const sessao = guardarSessaoNaTela();
      falha.current = null;
      avisa.current = avisaDepoisDeSair();
      try {
        await acao();
      } finally {
        terminar.current();
      }
      // Outra conta, ou a mesma depois de sair, não recebe a mensagem de antes.
      if (falha.current === null || aVista() || !sessao.vale()) return;
      const mensagem = [falha.current, ...(complemento?.() ?? [])].join(' ');
      if (!avisa.current) {
        erro(mensagem);
        return;
      }
      // A seção escondida pode ter dito o mesmo com outras palavras.
      if (vivo.current) erro(null);
      guardarFalha(mensagem, () => mensagem);
    });
  }

  /** Uma escrita, dentro de `rodar`. `oQue`: o nome dela no aviso; sem ele, a tela não deixa sair no meio. */
  async function gravar<T>(acao: () => Promise<T>, oQue?: string): Promise<T> {
    // A escrita anterior pode ter falhado e sido confirmada pela lista: ela ainda conta como em curso.
    terminar.current();
    if (oQue !== undefined && avisa.current) terminar.current = comecarSalvamento(aVista);
    try {
      const gravado = await acao();
      terminar.current();
      return gravado;
    } catch (e) {
      if (oQue !== undefined && !telaSemConta(e)) seSair(oQue, semCerteza(e) ? null : motivoDe(e));
      throw e;
    } finally {
      if (listar && !vivo.current) relerListas(listar, conta, viagemId);
    }
  }

  return { ocupado, rodar, gravar, seSair, vivo };
}
