// A ordem de cada dia do Roteiro (F12): leitura, e a fila de movimentos a gravar.
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { textos } from '../shared/textos';
import {
  ErroApi,
  ErroRespostaPerdida,
  gravarOrdem,
  guardarSessaoNaTela,
  lerOrdem,
  mensagemDe,
  type OrdemDaViagem,
  type OrdemDoDia,
} from './api';
import { useMensagens } from './ui';
import { telaSemConta, useParteDaViagem, type LeituraReservas } from './useReservas';
import { useSalvamento } from './useSalvamento';

interface Movimento {
  dia: string;
  itens: string[];
  /** A que a pessoa via ao mover. null: a que o movimento anterior do mesmo dia devolver. */
  rev: number | null;
}

/** Junta duas leituras. A `rev` de um dia só sobe: vale a maior, chegue a resposta na ordem que chegar. */
function maisNova(lida: OrdemDaViagem, gravada: OrdemDaViagem): OrdemDaViagem {
  const junta = { ...lida };
  for (const [dia, o] of Object.entries(gravada)) if ((lida[dia]?.rev ?? 0) < o.rev) junta[dia] = o;
  return junta;
}

const mesmaLista = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * `mover` muda a tela na hora e grava depois, um movimento por vez, mesmo com outra seção à vista. Se um falha, ele e os
 * que esperavam são descartados, e a tela volta ao que está gravado. Se a pessoa sai antes, a fila continua, e a falha
 * aparece uma vez, na tela em que ela estiver. `relerTudo`: relê a viagem e as listas.
 */
export function useOrdem(
  leituraDaOrdem: LeituraReservas,
  nomeDaViagem: string,
  relerTudo: () => Promise<boolean | 'sumiu'>,
) {
  const { conta, viagemId } = leituraDaOrdem;
  const { erro } = useMensagens();
  /** A seção do Roteiro, que `RoteiroNoComputador` desenha. */
  const raiz = useRef<HTMLElement>(null);
  const salvamento = useSalvamento({ raiz, conta, viagemId, nomeDaViagem, listar: lerOrdem });
  const { vivo } = salvamento;
  const leitura = useParteDaViagem<OrdemDaViagem>(lerOrdem, leituraDaOrdem);
  const [gravadas, setGravadas] = useState<OrdemDaViagem>({});
  const [fila, setFila] = useState<Movimento[]>([]);
  const filaAtual = useRef(fila);
  // Relendo depois de uma recusa: mover agora partiria de uma ordem velha.
  const [conferindo, setConferindo] = useState(false);
  const [descartes, setDescartes] = useState(0);

  const atual = leitura.lista && maisNova(leitura.lista, gravadas);

  function mudarFila(nova: Movimento[]) {
    filaAtual.current = nova;
    setFila(nova);
  }

  /** `mensagem` null: outra tela já responde pelo erro. */
  function descartar(mensagem: string | null) {
    mudarFila([]);
    if (!vivo.current) return;
    setDescartes((n) => n + 1);
    if (mensagem !== null) erro(mensagem);
  }

  /** Grava e devolve a `rev` nova; null se não valeu, com a fila já descartada. */
  async function gravar({ dia, itens, rev }: Movimento, sessaoVale: () => boolean): Promise<number | null> {
    try {
      const acao = () => gravarOrdem(conta, viagemId, dia, itens, rev ?? 0);
      return (await salvamento.gravar(acao, textos.roteiro.aOrdem)).rev;
    } catch (e) {
      if (telaSemConta(e) || !sessaoVale()) descartar(null);
      else if (e instanceof ErroRespostaPerdida) {
        // Pode ter valido: só a releitura diz.
        const lida = await leitura.carregar().catch((e2: unknown) => {
          if (vivo.current && !telaSemConta(e2)) leitura.setDesatualizada(true);
          return null;
        });
        const doDia: OrdemDoDia | undefined = lida?.[dia];
        if (doDia && mesmaLista(doDia.itens, itens)) {
          salvamento.seSair(null);
          return doDia.rev;
        }
        descartar(lida ? mensagemDe(e) : textos.viagem.semRespostaSemAtualizar);
      } else if (e instanceof ErroApi && [403, 404, 409].includes(e.status)) {
        // A tela está velha: a ordem, o papel da pessoa ou a própria viagem mudou.
        if (!vivo.current) {
          descartar(null);
          return null;
        }
        setConferindo(true);
        const veio = await relerTudo();
        setConferindo(false);
        if (veio === 'sumiu') {
          salvamento.seSair(null);
          descartar(null);
          return null;
        }
        descartar(
          e.status === 403
            ? textos.roteiro.soCriador
            : e.status === 409 && !veio
              ? textos.roteiro.mudouSemAtualizar
              : mensagemDe(e),
        );
      } else descartar(mensagemDe(e));
      return null;
    }
  }

  async function esvaziar() {
    const sessao = guardarSessaoNaTela();
    for (let m = filaAtual.current[0]; m; m = filaAtual.current[0]) {
      // A pessoa saiu da conta: um pedido agora chegaria à sessão de quem entrou depois.
      if (!sessao.vale()) {
        descartar(null);
        return;
      }
      const { dia, itens } = m;
      const rev = await gravar(m, sessao.vale);
      if (rev === null) return;
      const resto = filaAtual.current.slice(1);
      const seguinte = resto.findIndex((x) => x.dia === dia);
      if (seguinte >= 0) resto[seguinte] = { ...resto[seguinte]!, rev };
      // Já desenhado antes do próximo clique, que lê a `rev` da tela.
      flushSync(() => {
        setGravadas((g) => ({ ...g, [dia]: { itens, rev } }));
        mudarFila(resto);
      });
    }
  }

  function mover(dia: string, itens: string[]) {
    if (!atual || conferindo) return;
    const rev = filaAtual.current.some((m) => m.dia === dia) ? null : (atual[dia]?.rev ?? 0);
    mudarFila([...filaAtual.current, { dia, itens, rev }]);
    // Com uma gravação em curso, a trava ignora esta chamada, e quem está gravando segue a fila.
    void salvamento.rodar(esvaziar);
  }

  /** A lista do dia na tela, contando os movimentos ainda não gravados; null se não há nenhuma. */
  const listaDe = (dia: string): string[] | null =>
    fila.findLast((m) => m.dia === dia)?.itens ?? atual?.[dia]?.itens ?? null;

  return { raiz, leitura, listaDe, mover, conferindo, descartes };
}
