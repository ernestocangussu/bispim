import { useCallback, useEffect, useRef, useState } from 'react';
import { ErroApi, listarViagens, mensagemDe, type ResumoViagem } from './api';
import { useMensagens, useVivo } from './ui';
import { useReleitura } from './useReleitura';

export type EstadoLista =
  | { tipo: 'carregando' }
  | { tipo: 'falhou' }
  /** `desatualizada`: uma releitura falhou; a lista na tela é a da leitura anterior. */
  | { tipo: 'pronto'; viagens: ResumoViagem[]; desatualizada: boolean };

/**
 * Última lista lida, só da conta que a leu. Se a tela da lista volta (ex.: depois de sair de uma viagem) e a
 * leitura falha, ela aparece marcada como desatualizada, e não "Sem conexão", que quer dizer "nada gravado".
 * Outra conta nunca a vê: ao ler com outra conta, a anterior é esquecida.
 */
let ultimaLida: { conta: string; viagens: ResumoViagem[] } | null = null;

/** Listas montadas agora, para tirarem uma viagem que a pessoa deixou de ver. */
const montadas = new Set<(conta: string, id: string) => void>();

/**
 * A pessoa saiu da viagem `id`, a excluiu ou deixou de vê-la (B5a, P70): ela some da última lista lida por `conta`
 * e das listas na tela dessa conta. Se a releitura falhar, a lista desatualizada já não a mostra.
 */
export function esquecerViagem(conta: string, id: string) {
  if (ultimaLida?.conta === conta) ultimaLida = { conta, viagens: ultimaLida.viagens.filter((v) => v.id !== id) };
  for (const tirar of montadas) tirar(conta, id);
}

/** A viagem `id` na última lista lida por `conta` (ex.: o nome, enquanto a viagem carrega). */
export const viagemLida = (conta: string, id: string): ResumoViagem | undefined =>
  ultimaLida?.conta === conta ? ultimaLida.viagens.find((v) => v.id === id) : undefined;

const sem = (e: EstadoLista, id: string): EstadoLista =>
  e.tipo === 'pronto' && e.viagens.some((v) => v.id === id)
    ? { ...e, viagens: e.viagens.filter((v) => v.id !== id) }
    : e;

/**
 * A lista de viagens da conta que a tela mostra (`conta`, P64). Se duas leituras se cruzam, vale a última pedida. Ao
 * voltar ao app, é relida pela regra de `useReleitura` (P120). `comAnterior`: já abre com a última lista lida, se houver,
 * enquanto lê a nova.
 */
export function useViagens(conta: string, { comAnterior = false } = {}) {
  const { erroDaLista } = useMensagens();
  const [estado, setEstado] = useState<EstadoLista>(() =>
    comAnterior && ultimaLida?.conta === conta
      ? { tipo: 'pronto', viagens: ultimaLida.viagens, desatualizada: false }
      : { tipo: 'carregando' },
  );
  const [lidaEm, setLidaEm] = useState<number | null>(null);
  const ultima = useRef(0);
  const vivo = useVivo();
  // Lido na hora da falha, sem refazer `recarregar` a cada mudança.
  const atual = useRef(estado);
  atual.current = estado;

  /** Devolve a lista lida, ou null se não deu. */
  const recarregar = useCallback(async (): Promise<ResumoViagem[] | null> => {
    const numero = ++ultima.current;
    try {
      const viagens = await listarViagens(conta);
      ultimaLida = { conta, viagens };
      if (vivo.current && numero === ultima.current) {
        setEstado({ tipo: 'pronto', viagens, desatualizada: false });
        setLidaEm(Date.now());
        erroDaLista(null);
      }
      return viagens;
    } catch (e) {
      if (ultimaLida && ultimaLida.conta !== conta) ultimaLida = null;
      // Conta trocada em outra aba (P64): o App refaz a tela com a conta conectada; aqui, nada muda.
      // Sessão que acabou (401): o App leva ao login e só mostra "sessão acabou" se a pessoa não tocou em Sair.
      if (e instanceof ErroApi && (e.status === 401 || e.codigo === 'conta_mudou')) return null;
      if (vivo.current && numero === ultima.current) {
        const antes = atual.current;
        if (antes.tipo === 'pronto') {
          // Com uma lista já na tela, ela fica, marcada como desatualizada. A falha de uma releitura não ocupa
          // o lugar do erro: ele pode estar dizendo outra coisa (o resultado de uma ação, a recuperação).
          setEstado({ ...antes, desatualizada: true });
        } else if (ultimaLida) {
          setEstado({ tipo: 'pronto', viagens: ultimaLida.viagens, desatualizada: true });
        } else {
          erroDaLista(mensagemDe(e));
          setEstado({ tipo: 'falhou' });
        }
      }
      return null;
    }
  }, [conta, erroDaLista, vivo]);

  useEffect(() => {
    const tirar = (dona: string, id: string) => {
      if (dona !== conta) return;
      // Já na hora: uma releitura que falhe logo depois parte da lista sem a viagem.
      atual.current = sem(atual.current, id);
      setEstado((e) => sem(e, id));
    };
    montadas.add(tirar);
    return () => {
      montadas.delete(tirar);
    };
  }, [conta]);

  // O pedido continua no useEffect: antes disso, o App ainda não registrou o ouvinte da sessão.
  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  useReleitura(lidaEm, recarregar);

  return { estado, recarregar };
}
