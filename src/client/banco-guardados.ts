// As reservas e os anexos guardados no iPhone (F20, PR 2), no IndexedDB. Cada função é uma transação só, sem esperar nada
// de fora dentro dela: o navegador a encerra sozinho, e o Safari é o mais rápido nisso. A conexão abre e fecha a cada vez:
// o iPhone derruba a que fica aberta com o app em segundo plano.
import type { AnexoReserva, Reserva, ResumoViagem } from './api';
import { planejar, reduzir, viagensAGuardar, type ViagemGuardada } from './guardados';

const BANCO = 'bispim-guardados';
const LOJAS = ['dono', 'viagens', 'anexos'] as const;
/** Um banco que não responde não pode prender quem espera (ex.: sair da conta). */
const ESPERA_DO_BANCO_MS = 5000;
const ESPERA_PARA_GRAVAR_MS = 30_000;

/** Na loja `dono`, com a chave `dono`: de quem é tudo o que está no banco. */
export interface Dono {
  conta: string;
  nome: string;
  /**
   * Com valor, nada aparece. A pessoa tocou em Sair, e ainda não se sabe se a sessão acabou; ou, com `DUVIDA`, alguém entrou
   * na conta, e ainda não se sabe quem.
   */
  saida: string | null;
}
const DUVIDA = 'duvida';

/** Na loja `dono`, com esta chave, só se a pessoa desligou "Guardar neste iPhone". Vale para o aparelho. */
const DESLIGADO = 'desligado';

/** Na loja `anexos`. Nome e tipo estão na reserva. */
interface AnexoGuardado {
  id: string;
  bytes: ArrayBuffer;
}

interface Lojas {
  dono: IDBObjectStore;
  viagens: IDBObjectStore;
  anexos: IDBObjectStore;
  /** Segue na mesma transação com a resposta do pedido. */
  ler: <T>(pedido: IDBRequest<T>, seguir: (valor: T) => void) => void;
}

/** null: o banco não existe, e `criar` é falso. */
function abrir(criar: boolean): Promise<IDBDatabase | null> {
  return new Promise((pronto, falhou) => {
    // O próprio acesso a `indexedDB` pode ser recusado.
    const banco = globalThis.indexedDB as IDBFactory | undefined;
    if (!banco) throw new Error('Sem IndexedDB');
    let venceu = false;
    const relogio = setTimeout(() => {
      venceu = true;
      falhou(new Error('O banco não abriu'));
    }, ESPERA_DO_BANCO_MS);
    const pedido = banco.open(BANCO, 1);
    let naoExiste = false;
    pedido.onupgradeneeded = () => {
      if (!criar) {
        // Desfeita a criação, o navegador apaga o banco.
        naoExiste = true;
        pedido.transaction!.abort();
        return;
      }
      pedido.result.createObjectStore('dono');
      pedido.result.createObjectStore('viagens', { keyPath: 'id' });
      pedido.result.createObjectStore('anexos', { keyPath: 'id' });
    };
    pedido.onsuccess = () => {
      clearTimeout(relogio);
      if (venceu) pedido.result.close();
      else pronto(pedido.result);
    };
    pedido.onerror = (evento) => {
      evento.preventDefault();
      clearTimeout(relogio);
      if (naoExiste) pronto(null);
      else falhou(pedido.error ?? new Error('O banco não abriu'));
    };
  });
}

/**
 * Roda `corpo` numa transação e devolve o que ele passar a `devolver`, só depois de tudo gravado. Rejeita com o erro do
 * banco (ex.: `QuotaExceededError`), e aí nada foi gravado. Sem banco, e sem `criar`, devolve `senao`.
 */
async function transacao<T>(
  modo: 'readonly' | 'readwrite',
  senao: T,
  corpo: (lojas: Lojas, devolver: (valor: T) => void) => void,
  criar = false,
): Promise<T> {
  const banco = await abrir(criar);
  if (!banco) return senao;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<T>((pronto, falhou) => {
      const t = banco.transaction(LOJAS, modo);
      let valor = senao;
      let erro: unknown = null;
      const desfazer = (e: unknown) => {
        erro ??= e;
        try {
          t.abort();
        } catch {
          // já acabou
        }
      };
      relogio = setTimeout(
        () => {
          const e = new Error('O banco não respondeu');
          desfazer(e);
          falhou(e);
        },
        modo === 'readonly' ? ESPERA_DO_BANCO_MS : ESPERA_PARA_GRAVAR_MS,
      );
      const seguro = (f: () => void) => {
        try {
          f();
        } catch (e) {
          desfazer(e);
        }
      };
      t.oncomplete = () => pronto(valor);
      t.onabort = () => falhou(erro ?? t.error ?? new Error('Transação desfeita'));
      seguro(() =>
        corpo(
          {
            dono: t.objectStore('dono'),
            viagens: t.objectStore('viagens'),
            anexos: t.objectStore('anexos'),
            ler: (pedido, seguir) => {
              pedido.onsuccess = () => seguro(() => seguir(pedido.result));
            },
          },
          (v) => {
            valor = v;
          },
        ),
      );
    });
  } finally {
    clearTimeout(relogio);
    banco.close();
  }
}

const lerDono = ({ dono, ler }: Lojas, seguir: (d: Dono | null) => void) =>
  ler(dono.get('dono') as IDBRequest<Dono | undefined>, (d) => seguir(d ?? null));

/** Apaga as reservas, os anexos e de quem eles eram. */
function esvaziar({ dono, viagens, anexos }: Lojas) {
  viagens.clear();
  anexos.clear();
  dono.delete('dono');
}

export interface NoBanco {
  dono: Dono | null;
  desligado: boolean;
  viagens: ViagemGuardada[];
  /** Os ids dos anexos inteiros no aparelho. */
  anexos: string[];
}
const VAZIO: NoBanco = { dono: null, desligado: false, viagens: [], anexos: [] };

/** Tudo, menos os arquivos. */
export const lerBanco = () =>
  transacao<NoBanco>('readonly', VAZIO, (l, devolver) => {
    lerDono(l, (dono) =>
      l.ler(l.dono.get(DESLIGADO) as IDBRequest<true | undefined>, (desligado) =>
        l.ler(l.viagens.getAll() as IDBRequest<ViagemGuardada[]>, (viagens) =>
          l.ler(l.anexos.getAllKeys(), (anexos) =>
            devolver({ dono, desligado: desligado === true, viagens, anexos: anexos as string[] }),
          ),
        ),
      ),
    );
  });

/** O arquivo guardado, se é desta conta e ela não está de saída. */
export const lerBytes = (conta: string, id: string) =>
  transacao<ArrayBuffer | null>('readonly', null, (l, devolver) => {
    lerDono(l, (dono) => {
      if (dono?.conta !== conta || dono.saida !== null) return;
      l.ler(l.anexos.get(id) as IDBRequest<AnexoGuardado | undefined>, (a) => devolver(a?.bytes ?? null));
    });
  });

/** Um anexo a baixar, com o caminho dele na API. */
export interface Falta extends AnexoReserva {
  viagemId: string;
  reservaId: string;
}

export interface Leitura {
  conta: string;
  nome: string;
  /** O dono que estava no banco antes de a leitura sair: se já é outro, ou se a pessoa saiu, nada é gravado. */
  visto: Dono | null;
  /** As viagens a guardar; as outras saem do aparelho. null: só as reservas de `lidas` foram lidas de novo. */
  viagens: ResumoViagem[] | null;
  /** As reservas lidas, por viagem. Numa viagem que não está aqui, a leitura falhou: as dela ficam como estavam. */
  lidas: ReadonlyMap<string, Reserva[]>;
  agora: number;
}

/**
 * Grava as listas que acabaram de chegar e apaga o que elas já não têm, tudo junto. Devolve o que falta baixar; null se a
 * leitura já não vale.
 */
export const gravarLeitura = ({ conta, nome, visto, viagens: novas, lidas, agora }: Leitura) =>
  transacao<Falta[] | null>(
    'readwrite',
    null,
    (l, devolver) => {
      lerDono(l, (dono) => {
        if ((dono?.conta ?? null) !== (visto?.conta ?? null) || (dono?.saida ?? null) !== (visto?.saida ?? null))
          return;
        const daConta = dono?.conta === conta;
        if (!daConta && novas === null) return;
        l.ler(l.dono.get(DESLIGADO), (desligado) => {
          if (desligado) return;
          if (!daConta) esvaziar(l);
          l.ler(l.viagens.getAll() as IDBRequest<ViagemGuardada[]>, (antes) =>
            l.ler(l.anexos.getAllKeys(), (chaves) => {
              const deAntes = new Map(antes.map((v) => [v.id, v]));
              const ficam = (novas ?? antes).map((v): ViagemGuardada => {
                const lida = lidas.get(v.id);
                const anterior = deAntes.get(v.id);
                return {
                  id: v.id,
                  nome: v.nome,
                  dataInicio: v.dataInicio,
                  dataFim: v.dataFim,
                  reservas: lida ? lida.map(reduzir) : (anterior?.reservas ?? null),
                  lidaEm: lida ? agora : (anterior?.lidaEm ?? null),
                };
              });
              l.viagens.clear();
              for (const v of ficam) l.viagens.put(v);
              const plano = planejar(
                ficam.flatMap((v) => v.reservas ?? []),
                chaves as string[],
                agora,
              );
              for (const id of plano.apagar) l.anexos.delete(id);
              // O servidor respondeu a esta conta depois da marca de saída: a sessão continua.
              l.dono.put({ conta, nome, saida: null } satisfies Dono, 'dono');
              const onde = new Map(
                ficam.flatMap((v) =>
                  (v.reservas ?? []).flatMap((r) =>
                    r.anexos.map((a) => [a.id, { viagemId: v.id, reservaId: r.id }] as const),
                  ),
                ),
              );
              devolver(plano.baixar.map((a) => ({ ...a, ...onde.get(a.id)! })));
            }),
          );
        });
      });
    },
    true,
  );

/** Grava o arquivo se a conta ainda é a mesma, não está de saída, e o anexo ainda está na lista. Devolve se gravou. */
export const gravarAnexo = (conta: string, { id, viagemId }: Falta, bytes: ArrayBuffer) =>
  transacao('readwrite', false, (l, devolver) => {
    lerDono(l, (dono) => {
      if (dono?.conta !== conta || dono.saida !== null) return;
      l.ler(l.viagens.get(viagemId) as IDBRequest<ViagemGuardada | undefined>, (v) => {
        if (!v?.reservas?.some((r) => r.anexos.some((a) => a.id === id))) return;
        l.anexos.put({ id, bytes } satisfies AnexoGuardado);
        devolver(true);
      });
    });
  });

/** Viagem que acabou há mais de um dia sai do aparelho, com ou sem internet. */
export const apagarVencidas = (hoje: string) =>
  transacao('readwrite', undefined, (l) => {
    l.ler(l.viagens.getAll() as IDBRequest<ViagemGuardada[]>, (viagens) => {
      const ficam = viagensAGuardar(viagens, hoje);
      if (ficam.length === viagens.length) return;
      for (const v of viagens) if (!ficam.includes(v)) l.viagens.delete(v.id);
      l.ler(l.anexos.getAllKeys(), (chaves) => {
        const reservas = ficam.flatMap((v) => v.reservas ?? []);
        for (const id of planejar(reservas, chaves as string[], 0).apagar) l.anexos.delete(id);
      });
    });
  });

/** Põe ou tira (null) a marca que esconde tudo. */
export const marcar = (saida: string | null) =>
  transacao('readwrite', undefined, (l) => {
    lerDono(l, (dono) => {
      if (dono) l.dono.put({ ...dono, saida } satisfies Dono, 'dono');
    });
  });

/** Alguém entrou, e não se sabe quem. A marca de quem tocou em Sair fica: sem sessão, ela apaga tudo, e a dúvida não. */
export const marcarDuvida = () =>
  transacao('readwrite', undefined, (l) => {
    lerDono(l, (dono) => {
      if (dono?.saida === null) l.dono.put({ ...dono, saida: DUVIDA } satisfies Dono, 'dono');
    });
  });

export const apagarTudo = () => transacao('readwrite', undefined, esvaziar);

/** A conta trocou de nome. Não diz nada sobre a sessão: a marca fica, e o que é de outra conta também. */
export const renomear = (conta: string, nome: string) =>
  transacao('readwrite', undefined, (l) => {
    lerDono(l, (dono) => {
      if (dono?.conta === conta) l.dono.put({ ...dono, nome } satisfies Dono, 'dono');
    });
  });

/** A sessão é desta conta: o que é de outra sai, e a marca também. */
export const reconhecer = (conta: string, nome: string) =>
  transacao('readwrite', undefined, (l) => {
    lerDono(l, (dono) => {
      if (!dono) return;
      if (dono.conta !== conta) esvaziar(l);
      else if (dono.saida !== null || dono.nome !== nome)
        l.dono.put({ conta, nome, saida: null } satisfies Dono, 'dono');
    });
  });

/** Não há sessão: se a pessoa tinha tocado em Sair, tudo sai. Sem isso, a sessão só venceu, e tudo fica. */
export const reconhecerSemSessao = (saiu: boolean) =>
  transacao('readwrite', undefined, (l) => {
    lerDono(l, (dono) => {
      if (saiu || (dono && dono.saida !== null && dono.saida !== DUVIDA)) esvaziar(l);
      else if (dono?.saida === DUVIDA) l.dono.put({ ...dono, saida: null } satisfies Dono, 'dono');
    });
  });

/** "Guardar neste iPhone". Desligar apaga tudo junto. */
export const gravarChave = (ligado: boolean) =>
  transacao(
    'readwrite',
    undefined,
    (l) => {
      if (ligado) {
        l.dono.delete(DESLIGADO);
        return;
      }
      esvaziar(l);
      l.dono.put(true, DESLIGADO);
    },
    true,
  );
