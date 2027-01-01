// Marcar e desmarcar no checklist (F19). O toque aparece na hora e vai para uma fila por item, fora da tela: ela só manda o
// último estado, continua se a pessoa sair dali, e avisa a falha onde ela estiver. Itens diferentes não esperam um pelo outro.
import { useSyncExternalStore } from 'react';
import { textos } from '../shared/textos';
import { ErroApi, guardarSessaoNaTela, listarChecklist, marcarItem, mensagemDe, type ItemDoChecklist } from './api';
import { estaFeito } from './checklist';
import { telaSemConta } from './useReservas';
import { semCerteza } from './useSalvamento';

const t = textos.checklist;

export interface ChecklistLido {
  itens: ItemDoChecklist[];
  /** O `relogio` de quando a leitura saiu: as marcas confirmadas até ali já estão nela. */
  desde: number;
}

interface Toque {
  conta: string;
  viagemId: string;
  nomeDaViagem: string;
  item: ItemDoChecklist;
  quer: boolean;
  /** Ao desmarcar em "Basta um fazer": quem a pessoa viu como autor. */
  de: string | undefined;
  enviando: boolean;
  /** O último estado que o servidor confirmou, e quando. */
  gravado: { marcada: boolean; em: number } | null;
  sessao: ReturnType<typeof guardarSessaoNaTela>;
}

const toques = new Map<string, Toque>();
/** Sobe a cada confirmação. */
let relogio = 0;
let versao = 0;
const ouvintes = new Set<() => void>();

function avisarTelas() {
  versao += 1;
  ouvintes.forEach((f) => f());
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

/** Redesenha quando um toque muda de estado. */
export const useMarcas = () => useSyncExternalStore(assinar, () => versao);

/** A conta mudou: nada do que a anterior marcou aparece para a próxima. */
export function esquecerMarcas() {
  toques.clear();
  avisarTelas();
}

export async function lerChecklist(conta: string, viagemId: string): Promise<ChecklistLido> {
  const desde = relogio;
  return { itens: await listarChecklist(conta, viagemId), desde };
}

const daViagem = (x: Toque, conta: string, viagemId: string) => x.conta === conta && x.viagemId === viagemId;

/** O toque ainda não está na leitura que saiu em `desde`. */
const foraDaLeitura = (x: Toque, desde: number) => x.enviando || (x.gravado !== null && x.gravado.em > desde);

/** Os toques que aquela leitura não conta: a caminho, ou confirmados depois de ela sair. */
export function pendentesDe(conta: string, viagemId: string, desde: number): Map<string, boolean> {
  const pendentes = new Map<string, boolean>();
  for (const x of toques.values()) {
    if (daViagem(x, conta, viagemId) && foraDaLeitura(x, desde)) pendentes.set(x.item.id, x.quer);
  }
  return pendentes;
}

/** A leitura que saiu em `desde` está na tela: o que ela já conta não precisa mais ser lembrado. */
export function esquecerLidas(conta: string, viagemId: string, desde: number) {
  for (const [chave, x] of toques) if (daViagem(x, conta, viagemId) && !foraDaLeitura(x, desde)) toques.delete(chave);
}

// ---- A tela aberta ----

/** Lê e põe na tela, se a viagem está aberta. */
const leitores = new Map<string, () => Promise<ChecklistLido>>();
const chaveDe = (...partes: string[]) => partes.join(' ');

export function registrarLeitor(conta: string, viagemId: string, ler: () => Promise<ChecklistLido>): () => void {
  const chave = chaveDe(conta, viagemId);
  leitores.set(chave, ler);
  return () => {
    if (leitores.get(chave) === ler) leitores.delete(chave);
  };
}

// ---- Criar, editar e excluir ----

/** Os itens com uma criação, edição ou exclusão a caminho, mesmo que a folha já tenha fechado. */
const escrevendo = new Set<string>();

/** Reabrir o item agora mostraria o texto de antes. */
export const itemOcupado = (conta: string, viagemId: string, itemId: string) =>
  escrevendo.has(chaveDe(conta, viagemId, itemId));

/** Lê a lista para saber como ficou o item: na tela aberta agora ou, sem nenhuma, por fora dela. */
export type LeituraDaEscrita = () => Promise<ChecklistLido>;

/**
 * `escrever` diz se a pessoa saiu no meio: aí o item só fica livre com a lista aberta relida. Se ela já leu para conferir a
 * escrita, essa leitura basta: com a rede presa, cada uma custa 15 s. `semTela`: como ler sem o checklist aberto.
 */
export async function segurarItem(
  conta: string,
  viagemId: string,
  itemId: string,
  semTela: LeituraDaEscrita,
  escrever: (ler: LeituraDaEscrita) => Promise<'ficou' | 'saiu'>,
) {
  const chave = chaveDe(conta, viagemId, itemId);
  if (escrevendo.has(chave)) return;
  escrevendo.add(chave);
  avisarTelas();
  const daTela = () => leitores.get(chaveDe(conta, viagemId));
  let relida = false;
  const ler = () => {
    relida = true;
    return (daTela() ?? semTela)();
  };
  try {
    // Se não der, a tela já diz que pode estar desatualizada.
    if ((await escrever(ler)) === 'saiu' && !relida) await daTela()?.().catch(() => {});
  } finally {
    escrevendo.delete(chave);
    avisarTelas();
  }
}

// ---- A fila ----

export interface PedidoDeMarca {
  conta: string;
  viagemId: string;
  nomeDaViagem: string;
  /** Como está na tela. */
  item: ItemDoChecklist;
  marcada: boolean;
  de?: string;
  /** Mostra o erro na tela em que a pessoa estiver. */
  avisar: (mensagem: string) => void;
}

export function marcar({ conta, viagemId, nomeDaViagem, item, marcada, de, avisar }: PedidoDeMarca) {
  const chave = chaveDe(conta, viagemId, item.id);
  let toque = toques.get(chave);
  if (!toque) {
    const sessao = guardarSessaoNaTela();
    toque = { conta, viagemId, nomeDaViagem, item, quer: marcada, de, enviando: false, gravado: null, sessao };
    toques.set(chave, toque);
  }
  Object.assign(toque, { nomeDaViagem, item, quer: marcada, de });
  if (!toque.enviando) void enviar(chave, toque, avisar);
  avisarTelas();
}

async function enviar(chave: string, toque: Toque, avisar: (mensagem: string) => void) {
  toque.enviando = true;
  let falha: string | null;
  let enviada: boolean;
  do {
    enviada = toque.quer;
    falha = await enviarUma(toque, enviada);
    // A conta mudou.
    if (toques.get(chave) !== toque) return;
    if (!toque.sessao.vale()) {
      toques.delete(chave);
      avisarTelas();
      return;
    }
    // Tocou de novo no meio: o que vale é o último estado, e o resultado do anterior já não interessa.
  } while (toque.quer !== enviada);
  toque.enviando = false;
  if (falha !== null) {
    if (toque.gravado) toque.quer = toque.gravado.marcada;
    else toques.delete(chave);
  }
  avisarTelas();
  if (falha) avisar(falha);
  // Outra pessoa pode ter marcado antes: só a leitura diz quem fez. Com mais toques a caminho, quem lê é o último.
  else if (falha === null && enviada && toque.item.alcance === 'grupo') {
    const { conta, viagemId } = toque;
    if ([...toques.values()].some((x) => x.enviando && daViagem(x, conta, viagemId))) return;
    leitores
      .get(chaveDe(conta, viagemId))?.()
      .catch(() => {});
  }
}

/** null: valeu. Senão, o que dizer; '': não valeu, e outra tela já responde por isso. */
async function enviarUma(toque: Toque, marcada: boolean): Promise<string | null> {
  const { conta, viagemId, item, sessao } = toque;
  const valeu = () => {
    toque.gravado = { marcada, em: ++relogio };
    return null;
  };
  try {
    await marcarItem(conta, viagemId, item.id, marcada, marcada ? undefined : toque.de);
    return valeu();
  } catch (e) {
    if (telaSemConta(e) || !sessao.vale()) return '';
    const leitor = leitores.get(chaveDe(conta, viagemId));
    const viagem = leitor ? null : toque.nomeDaViagem;
    const perdida = semCerteza(e);
    const mudou = e instanceof ErroApi && e.codigo === 'marca_mudou';
    if (!perdida && !mudou && (e as ErroApi).status !== 404) {
      return t.naoMarcou(item.texto, marcada, viagem, mensagemDe(e));
    }
    // Só a leitura diz se valeu, ou o que mudou.
    let lido: ChecklistLido;
    try {
      lido = await (leitor ?? (() => lerChecklist(conta, viagemId)))();
    } catch (e2) {
      if (telaSemConta(e2)) return '';
      // A viagem também sumiu: a tela dela já leva à lista, com a mensagem.
      if (leitor && e2 instanceof ErroApi && e2.status === 404) return '';
      if (perdida) return textos.viagem.confiraSeSalvou(t.aMarca(item.texto), toque.nomeDaViagem);
      return mudou ? t.marcaMudou(item.texto) : t.naoMarcou(item.texto, marcada, viagem, mensagemDe(e));
    }
    if (mudou) return t.marcaMudou(item.texto);
    const atual = lido.itens.find((i) => i.id === item.id);
    if (!atual) return t.itemSumiu(item.texto);
    if (perdida && estaFeito(atual, conta) === marcada) return valeu();
    return t.naoMarcou(item.texto, marcada, viagem, perdida ? t.semResposta : mensagemDe(e));
  }
}
