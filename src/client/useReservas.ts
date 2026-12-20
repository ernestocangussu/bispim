import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ErroApi, listarReservas, type Membro, type Reserva } from './api';
import { useVivo } from './ui';

/** O que a viagem pede à lista. */
export interface AcoesReservas {
  /** Relê sem apagar o que está na tela, nem mexer num formulário aberto. */
  reler: () => Promise<unknown>;
}

export interface LeituraReservas {
  ref?: Ref<AcoesReservas>;
  viagemId: string;
  /** A conta que a tela mostra (P64): vai em todo pedido. */
  conta: string;
  /** Membros ativos da viagem. Mudou a lista ou um papel, as reservas são relidas. */
  membros: Membro[];
  /** A lista de reservas respondeu 404: a viagem confere se ainda existe para a pessoa. */
  aoPerderViagem: () => void;
  /** A lista foi lida agora (ms). */
  aoLer: (quando: number) => void;
}

/** A tela já não vale: a sessão acabou (401) ou é de outra conta (409 conta_mudou). O App refaz a tela. */
export const telaSemConta = (e: unknown) => e instanceof ErroApi && (e.status === 401 || e.codigo === 'conta_mudou');

/** Leitura e releitura das reservas da viagem aberta, iguais no iPhone e no computador. */
export function useReservas({ ref, viagemId, conta, membros, aoPerderViagem, aoLer }: LeituraReservas) {
  const vivo = useVivo();
  const [lista, setLista] = useState<Reserva[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  // Uma escrita valeu (ou pode ter valido), mas a releitura não chegou.
  const [desatualizada, setDesatualizada] = useState(false);
  // Leituras a caminho, com qualquer fim.
  const [lendo, setLendo] = useState(0);
  const ultima = useRef(0);
  const aoPerder = useRef(aoPerderViagem);
  useEffect(() => {
    aoPerder.current = aoPerderViagem;
  });

  /** Lê a lista. Uma leitura mais velha nunca sobrescreve uma mais nova. */
  const carregar = useCallback(async (): Promise<Reserva[]> => {
    const numero = ++ultima.current;
    setLendo((n) => n + 1);
    try {
      const lida = await listarReservas(conta, viagemId);
      if (vivo.current && numero === ultima.current) {
        setLista(lida);
        setFalhou(false);
        setDesatualizada(false);
        aoLer(Date.now());
      }
      return lida;
    } finally {
      setLendo((n) => n - 1);
    }
  }, [conta, viagemId, vivo, aoLer]);

  // Relê quando os membros ou os papéis mudam: "saiu da viagem" e quem pode editar dependem deles (P112).
  const chaveMembros = membros.map((m) => `${m.id}:${m.papel}`).join(' ');
  useEffect(() => {
    carregar().catch((e: unknown) => {
      if (!vivo.current || telaSemConta(e)) return;
      setFalhou(true);
    });
  }, [carregar, chaveMembros, vivo]);

  /** Relê o que já está na tela. 'velha': a releitura falhou; 'fim': a tela saiu ou a viagem sumiu (404). */
  async function reler(): Promise<'ok' | 'velha' | 'fim'> {
    try {
      await carregar();
      return 'ok';
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return 'fim';
      if (e instanceof ErroApi && e.status === 404) {
        aoPerder.current();
        return 'fim';
      }
      setDesatualizada(true);
      return 'velha';
    }
  }

  useImperativeHandle(ref, () => ({ reler }));

  // A primeira leitura só sai depois do primeiro desenho.
  const lendoAgora = lendo > 0 || (lista === null && !falhou);

  return { lista, falhou, desatualizada, lendo: lendoAgora, setDesatualizada, carregar, reler, aoPerder };
}
