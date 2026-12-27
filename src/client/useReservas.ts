import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { ErroApi, listarLugares, listarReservas, type Lugar, type Membro, type Reserva } from './api';
import { useVivo } from './ui';

/** 'velha': falhou, e a tela ficou como estava; 'fim': a tela saiu, ou a viagem sumiu (404). */
export type Releitura = 'ok' | 'velha' | 'fim';

/** O que a viagem pede à lista (de reservas ou de lugares). */
export interface AcoesReservas {
  /** Relê sem apagar o que está na tela, nem mexer num formulário aberto. */
  reler: () => Promise<Releitura>;
}

export interface LeituraReservas {
  ref?: Ref<AcoesReservas>;
  viagemId: string;
  /** A conta que a tela mostra (P64): vai em todo pedido. */
  conta: string;
  /** Membros ativos da viagem. Mudou a lista ou um papel, tudo é relido. */
  membros: Membro[];
  /** A lista respondeu 404: a viagem confere se ainda existe para a pessoa. */
  aoPerderViagem: () => void;
  /** A lista foi lida agora (ms). */
  aoLer: (quando: number) => void;
  /** false: ainda não lê nada (a seção que mostra isto não foi aberta). */
  ligada?: boolean;
}

/** A tela já não vale: a sessão acabou (401) ou é de outra conta (409 conta_mudou). O App refaz a tela. */
export const telaSemConta = (e: unknown) => e instanceof ErroApi && (e.status === 401 || e.codigo === 'conta_mudou');

interface Montada {
  listar: unknown;
  conta: string;
  viagemId: string;
  reler: () => void;
}

/** As listas na página agora. */
const montadas = new Set<Montada>();

/** Uma escrita terminou depois de a tela dela fechar: relê a mesma lista na tela que está aberta, se houver. */
export function relerListas(listar: unknown, conta: string, viagemId: string) {
  for (const m of montadas) if (m.listar === listar && m.conta === conta && m.viagemId === viagemId) m.reler();
}

/** Leitura e releitura de uma parte da viagem aberta. `listar` não pode mudar entre um desenho e outro. */
export function useParteDaViagem<T>(
  listar: (conta: string, viagemId: string) => Promise<T>,
  { ref, viagemId, conta, membros, aoPerderViagem, aoLer, ligada = true }: LeituraReservas,
) {
  const vivo = useVivo();
  const [lista, setLista] = useState<T | null>(null);
  const [falhou, setFalhou] = useState(false);
  // Uma escrita valeu (ou pode ter valido), mas a releitura não chegou.
  const [desatualizada, setDesatualizada] = useState(false);
  // Leituras a caminho, com qualquer fim.
  const [lendo, setLendo] = useState(0);
  const ultima = useRef(0);
  /** O número da última leitura que deu certo e valeu. */
  const ultimaBoa = useRef(0);
  /** A lista mais nova, já antes de a tela a desenhar. */
  const ultimaLida = useRef<T | null>(null);
  const aoPerder = useRef(aoPerderViagem);
  useEffect(() => {
    aoPerder.current = aoPerderViagem;
  });

  /** Lê a lista. Uma leitura mais velha nunca sobrescreve uma mais nova. */
  const carregar = useCallback(async (): Promise<T> => {
    const numero = ++ultima.current;
    setLendo((n) => n + 1);
    try {
      const lida = await listar(conta, viagemId);
      if (vivo.current && numero === ultima.current) {
        ultimaBoa.current = numero;
        ultimaLida.current = lida;
        setLista(lida);
        setFalhou(false);
        setDesatualizada(false);
        aoLer(Date.now());
      }
      return lida;
    } finally {
      setLendo((n) => n - 1);
    }
  }, [listar, conta, viagemId, vivo, aoLer]);

  /** Põe na lista o que uma escrita acabou de gravar, sem esperar a releitura. Peça a releitura logo em seguida. */
  const ajustar = useCallback(
    (mudar: (lista: T) => T) => {
      if (!vivo.current || ultimaLida.current === null) return;
      ultimaLida.current = mudar(ultimaLida.current);
      setLista(ultimaLida.current);
    },
    [vivo],
  );

  // Relê quando os membros ou os papéis mudam: "saiu da viagem" e quem pode editar dependem deles (P112).
  const chaveMembros = membros.map((m) => `${m.id}:${m.papel}`).join(' ');
  useEffect(() => {
    if (!ligada) return;
    const leitura = carregar();
    const numero = ultima.current;
    leitura.catch((e: unknown) => {
      // Outra leitura já saiu: é ela que diz como a lista está.
      if (!vivo.current || telaSemConta(e) || numero !== ultima.current) return;
      setFalhou(true);
    });
  }, [carregar, chaveMembros, vivo, ligada]);

  /** Relê o que já está na tela. 'velha': a releitura falhou; 'fim': a tela saiu ou a viagem sumiu (404). */
  async function reler(): Promise<Releitura> {
    if (!ligada) return 'ok';
    const leitura = carregar();
    const numero = ultima.current;
    try {
      await leitura;
      return 'ok';
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return 'fim';
      if (e instanceof ErroApi && e.status === 404) {
        aoPerder.current();
        return 'fim';
      }
      // Uma leitura pedida depois desta já deu certo: a tela está em dia (P476).
      if (numero < ultimaBoa.current) return 'ok';
      setDesatualizada(true);
      // Pode ter tomado o lugar da primeira leitura: sem isto, a tela ficaria em "Carregando".
      setFalhou(true);
      return 'velha';
    }
  }

  useImperativeHandle(ref, () => ({ reler }));

  const relerAtual = useRef(reler);
  useLayoutEffect(() => {
    relerAtual.current = reler;
  });
  useLayoutEffect(() => {
    const m: Montada = { listar, conta, viagemId, reler: () => void relerAtual.current() };
    montadas.add(m);
    return () => {
      montadas.delete(m);
    };
  }, [listar, conta, viagemId]);

  // A primeira leitura só sai depois do primeiro desenho.
  const lendoAgora = lendo > 0 || (lista === null && !falhou);

  return {
    lista,
    ultimaLida,
    falhou,
    desatualizada,
    lendo: lendoAgora,
    setDesatualizada,
    carregar,
    reler,
    ajustar,
    aoPerder,
  };
}

/** As reservas, iguais no iPhone e no computador. */
export const useReservas = (leitura: LeituraReservas) => useParteDaViagem<Reserva[]>(listarReservas, leitura);

/** Os lugares (F10). */
export const useLugares = (leitura: LeituraReservas) => useParteDaViagem<Lugar[]>(listarLugares, leitura);

export type ParteDaViagem<T> = ReturnType<typeof useParteDaViagem<T>>;
