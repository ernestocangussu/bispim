// Os tempos de transporte dos trechos do Roteiro (F12, PR 3b): lê os gravados e pede os que faltam, um por vez. Nada disto
// mostra erro: sem o tempo, a tela fica com a distância.
import { useEffect, useRef, useState } from 'react';
import { lerTrechos, pedirTrecho, type TemposDeTransporte } from './api';
import { falhasDepoisDe, type TrechoAPedir } from './trechos';
import { useVivo } from './ui';
import { useReleitura } from './useReleitura';

/** O pedido em curso, de qualquer viagem: sair de uma e abrir outra não abre um segundo. Nunca rejeita. */
let emCurso: Promise<unknown> | null = null;

export type Tempos = ReturnType<typeof useTempos>;

/** Fica com a viagem, e não com o Roteiro: voltar a ele mostra na hora os tempos já lidos. */
export function useTempos(conta: string, viagemId: string) {
  const vivo = useVivo();
  const [tempos, setTempos] = useState<TemposDeTransporte>({});
  // Quando a última leitura terminou (ms), mesmo que tenha falhado.
  const [lidosEm, setLidosEm] = useState<number | null>(null);
  const leitura = useRef(0);
  // Só pede com o Roteiro à vista, os gravados já lidos e o serviço respondendo.
  const pedindo = useRef(false);
  const rodando = useRef(false);
  const faltam = useRef<TrechoAPedir[]>([]);
  // Os já pedidos nesta abertura, com qualquer resposta.
  const pedidos = useRef(new Set<string>());
  // Falhas seguidas nesta abertura.
  const falhas = useRef(0);

  async function esvaziar() {
    if (rodando.current) return;
    rodando.current = true;
    const pode = () => pedindo.current && vivo.current;
    try {
      while (pode()) {
        if (emCurso) {
          await emCurso;
          continue;
        }
        const trecho = faltam.current.find((f) => !pedidos.current.has(f.chave));
        if (!trecho) return;
        pedidos.current.add(trecho.chave);
        const abertura = leitura.current;
        const pedido = pedirTrecho(conta, viagemId, trecho.de, trecho.para).catch(() => null);
        emCurso = pedido;
        try {
          const r = await pedido;
          // De novo: o Roteiro pode ter sido reaberto no meio, e a lista, recomeçada.
          pedidos.current.add(trecho.chave);
          // Pela chave da resposta: se o ponto mudou no meio, é de outro trecho, e este fica sem tempo.
          if (r && 'chave' in r) setTempos((t) => ({ ...t, [r.chave]: r.minutos }));
          // A resposta a um pedido de antes não conta nesta abertura.
          if (abertura !== leitura.current) continue;
          const seguidas = falhasDepoisDe(r, falhas.current);
          if (seguidas === null) pedindo.current = false;
          else falhas.current = seguidas;
        } finally {
          if (emCurso === pedido) emCurso = null;
        }
      }
    } finally {
      rodando.current = false;
    }
  }

  /** O Roteiro abriu, ou a pessoa voltou ao app: lê os gravados e recomeça os pedidos. */
  async function abrir() {
    const numero = ++leitura.current;
    pedindo.current = false;
    let lidos: TemposDeTransporte | null = null;
    try {
      lidos = await lerTrechos(conta, viagemId);
    } catch {
      // Sem os gravados, pediria de novo o que já se sabe: espera a próxima abertura.
    }
    if (!vivo.current || numero !== leitura.current) return;
    setLidosEm(Date.now());
    if (!lidos) return;
    setTempos(lidos);
    pedidos.current = new Set(Object.keys(lidos));
    falhas.current = 0;
    pedindo.current = true;
    void esvaziar();
  }

  /** O Roteiro saiu da tela: o pedido em curso termina, e nenhum outro sai. */
  function fechar() {
    leitura.current++;
    pedindo.current = false;
  }

  /** Os que faltam agora, na ordem em que devem ser pedidos. */
  function completar(novos: TrechoAPedir[]) {
    faltam.current = novos;
    void esvaziar();
  }

  return { tempos, lidosEm, abrir, fechar, completar };
}

/** No Roteiro à vista: abre ao aparecer, para ao sair e pede o que falta a cada mudança. */
export function usePedirTempos({ lidosEm, abrir, fechar, completar }: Tempos, faltam: TrechoAPedir[]) {
  const atual = useRef({ abrir, fechar });
  useEffect(() => {
    atual.current = { abrir, fechar };
    completar(faltam);
  });
  useEffect(() => {
    void atual.current.abrir();
    return () => atual.current.fechar();
  }, []);
  useReleitura(lidosEm, abrir);
}
