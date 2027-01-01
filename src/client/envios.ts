// A fila de envio de anexos (F16, PR 3e): uma só para o app, um arquivo por vez, fora das telas, para continuar quando a
// pessoa troca de seção ou de viagem. Cada sessão tem a sua. Quando a sessão acaba, ou é de outra conta, o envio em curso é
// interrompido e a fila some: nenhum arquivo sai com a sessão de outra pessoa (e o servidor confere o `X-Conta` de cada um).
import { useSyncExternalStore } from 'react';
import { ARQUIVO_MAX_BYTES, nomeDeArquivoValido, tipoDoArquivo } from '../shared/reserva';
import { textos } from '../shared/textos';
import {
  enviarAnexo,
  ErroApi,
  ErroRespostaPerdida,
  listarReservas,
  mensagemDe,
  sinalDaSessao,
  type Reserva,
} from './api';
import { decidirEnvio, podemSer, type Envio, type FimDoEnvio } from './conferencia';
import { guardarFalha } from './fora-da-tela';
import { perguntarAoFecharAba } from './guarda';
import { relerListas, telaSemConta } from './useReservas';
import { semCerteza } from './useSalvamento';

const te = textos.envio;
const ta = textos.reservas.anexos;

/** Para onde vão os arquivos, com os nomes de quando foram soltos. */
export interface Destino {
  conta: string;
  viagemId: string;
  nomeDaViagem: string;
  reserva: Pick<Reserva, 'id' | 'titulo' | 'anexos'>;
}

interface Item {
  destino: Destino;
  arquivo: File;
}

interface EnvioDaFila extends Envio {
  reservaId: string;
  arquivo: File;
  antes: Set<string>;
}

interface Fila {
  sessao: AbortSignal;
  /** O primeiro é o que está sendo enviado. */
  itens: Item[];
  /** Quantos já saíram da fila desde que ela começou, com qualquer fim. */
  feitos: number;
  progresso: { enviados: number; total: number };
  /** Interrompe o arquivo em curso. */
  interromper: AbortController | null;
  cancelados: Set<Item>;
  /** Os anexos já vistos em cada reserva. O envio que começa guarda uma cópia: o que se vê depois pode ser dele. */
  conhecidos: Map<string, Set<string>>;
  /** Os envios que acabaram sem resposta. Anexado de novo o mesmo arquivo, a lista é lida antes de enviar. */
  semResposta: EnvioDaFila[];
  /** Quantos entraram em cada viagem, e as que têm a lista a reler. */
  entraram: Map<string, number>;
  relerDepois: Set<string>;
  correndo: Promise<void> | null;
}

/** O que as telas mostram do envio em curso. */
export interface Andamento {
  reservaId: string;
  nome: string;
  i: number;
  n: number;
  enviados: number;
  total: number;
  /** Com o que está sendo enviado. */
  faltam: number;
  cancelando: boolean;
}

let fila: Fila | null = null;
let andamento: Andamento | null = null;
const ouvintes = new Set<() => void>();
const ouvintesDoFim = new Set<(viagemId: string, entraram: number) => void>();

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

/** O envio em curso; null: nenhum. */
export const useEnvio = () => useSyncExternalStore(assinar, () => andamento);

const faltamEm = (f: Fila) => f.itens.filter((x) => !f.cancelados.has(x)).length;

/** Quantos arquivos ainda não foram, com o que está sendo enviado. */
export const quantosFaltam = () => (fila ? faltamEm(fila) : 0);

/** `f` roda quando a viagem não tem mais nada na fila e algum arquivo entrou. */
export function ouvirFimDoEnvio(f: (viagemId: string, entraram: number) => void): () => void {
  ouvintesDoFim.add(f);
  return () => {
    ouvintesDoFim.delete(f);
  };
}

function publicar() {
  const atual = fila?.itens[0];
  andamento =
    fila && atual
      ? {
          reservaId: atual.destino.reserva.id,
          nome: atual.arquivo.name,
          i: fila.feitos + 1,
          n: fila.feitos + fila.itens.length,
          ...fila.progresso,
          faltam: faltamEm(fila),
          cancelando: fila.cancelados.has(atual),
        }
      : null;
  perguntarAoFecharAba(andamento !== null);
  ouvintes.forEach((f) => f());
}

function filaDaSessao(): Fila {
  const sessao = sinalDaSessao();
  if (fila?.sessao === sessao) return fila;
  const nova: Fila = {
    sessao,
    itens: [],
    feitos: 0,
    progresso: { enviados: 0, total: 1 },
    interromper: null,
    cancelados: new Set(),
    conhecidos: new Map(),
    semResposta: [],
    entraram: new Map(),
    relerDepois: new Set(),
    correndo: null,
  };
  fila = nova;
  // Na hora em que se descobre, e antes de a tela mudar. Quem está no meio de uma espera confere `sessao.aborted`.
  sessao.addEventListener(
    'abort',
    () => {
      nova.itens = [];
      nova.interromper?.abort();
      if (fila !== nova) return;
      fila = null;
      publicar();
    },
    { once: true },
  );
  return nova;
}

/** O que já se sabe que o servidor recusaria, sem gastar o envio (nem uma gravação do KV). */
function problemaDoArquivo(arquivo: File): string | null {
  if (!nomeDeArquivoValido(arquivo.name)) return textos.errosApi.nome_de_arquivo_invalido;
  if (!tipoDoArquivo(arquivo.name)) return textos.errosApi.tipo_de_arquivo;
  if (arquivo.size === 0) return textos.errosApi.arquivo_vazio;
  if (arquivo.size > ARQUIVO_MAX_BYTES) return textos.errosApi.arquivo_grande;
  return null;
}

type Fim =
  | { tipo: 'nao-salvo'; motivo: string }
  | { tipo: 'cancelado' }
  | { tipo: 'duvida'; motivo?: string }
  /** Estava em dúvida, e a reserva tem um com o mesmo nome e tamanho: pode ser ele ou outro. */
  | { tipo: 'igual' };

function dizerFalha({ destino, arquivo }: Item, fim: Fim) {
  const { viagemId, nomeDaViagem, reserva } = destino;
  const motivo = 'motivo' in fim ? fim.motivo : undefined;
  guardarFalha(
    JSON.stringify([viagemId, reserva.id, fim.tipo, motivo]),
    (nomes) => {
      const quais = ta.daReserva(nomes, reserva.titulo);
      if (fim.tipo === 'nao-salvo') return te.naoSalvo(nomes.length, quais, nomeDaViagem, fim.motivo);
      if (fim.tipo === 'cancelado') return te.naoEnviado(nomes.length, quais, nomeDaViagem);
      if (fim.tipo === 'igual') return te.jaHaIgual(quais, nomeDaViagem);
      return [textos.viagem.confiraSeSalvou(quais, nomeDaViagem), ...(fim.motivo ? [fim.motivo] : [])].join(' ');
    },
    arquivo.name,
  );
}

function conhecer(f: Fila, { id, anexos }: Pick<Reserva, 'id' | 'anexos'>) {
  f.conhecidos.set(id, new Set([...(f.conhecidos.get(id) ?? []), ...anexos.map((a) => a.id)]));
}

/** Põe os arquivos no fim da fila. Os que o servidor recusaria nem entram, e a mensagem diz quais. */
export function enviarArquivos(destino: Destino, arquivos: File[]) {
  const f = filaDaSessao();
  conhecer(f, destino.reserva);
  for (const arquivo of arquivos) {
    const item = { destino, arquivo };
    const motivo = problemaDoArquivo(arquivo);
    if (motivo !== null) dizerFalha(item, { tipo: 'nao-salvo', motivo });
    else f.itens.push(item);
  }
  if (f.itens.length === 0) return;
  if (!f.correndo) {
    f.progresso = { enviados: 0, total: f.itens[0]!.arquivo.size };
    f.correndo = percorrer(f);
  }
  publicar();
}

/**
 * Interrompe o arquivo em curso e tira os seguintes da fila. Termina depois de a lista dizer se o interrompido já tinha
 * entrado, com a mensagem dos que não foram guardada.
 */
export async function cancelarEnvios(): Promise<void> {
  const f = fila;
  if (!f || f.itens.length === 0) return;
  for (const item of f.itens) f.cancelados.add(item);
  f.interromper?.abort();
  publicar();
  await f.correndo;
}

// ---- Um por vez ----

async function percorrer(f: Fila): Promise<void> {
  try {
    for (let item = f.itens[0]; item; item = f.itens[0]) {
      if (f.cancelados.has(item)) {
        const todos = f.itens.filter((x) => f.cancelados.has(x));
        tirar(f, todos, { tipo: 'cancelado' });
        continue;
      }
      f.progresso = { enviados: 0, total: item.arquivo.size };
      publicar();
      await enviarUm(f, item);
    }
  } finally {
    // Já aqui, e não numa promessa depois: um arquivo que chegue logo em seguida precisa começar outra volta.
    f.correndo = null;
  }
}

/** Saem da fila: com `fim`, não foram, e a mensagem diz; sem ele, entraram. */
function tirar(f: Fila, quais: Item[], fim?: Fim) {
  f.itens = f.itens.filter((x) => !quais.includes(x));
  // Os anexados durante o cancelamento são outra conta.
  const recomeca = f.itens.length === 0 || quais.some((x) => f.cancelados.has(x));
  f.feitos = recomeca ? 0 : f.feitos + quais.length;
  for (const item of quais) {
    const { viagemId } = item.destino;
    f.cancelados.delete(item);
    if (fim) dizerFalha(item, fim);
    else f.entraram.set(viagemId, (f.entraram.get(viagemId) ?? 0) + 1);
  }
  publicar();
  const { conta } = quais[0]!.destino;
  const seguinte = f.itens[0]?.destino.reserva.id;
  const mesmaReserva = quais.some((x) => x.destino.reserva.id === seguinte);
  // Cancelar tira arquivos de várias viagens de uma vez.
  for (const viagemId of new Set(quais.map(viagemDe))) {
    // A lista é relida uma vez por grupo de arquivos da mesma reserva.
    if (!mesmaReserva && f.relerDepois.delete(viagemId)) relerListas(listarReservas, conta, viagemId);
    if (f.itens.some((x) => viagemDe(x) === viagemId)) continue;
    const entraram = f.entraram.get(viagemId) ?? 0;
    f.entraram.delete(viagemId);
    if (entraram > 0) ouvintesDoFim.forEach((ouvinte) => ouvinte(viagemId, entraram));
  }
}

/** Os mesmos bytes? Um arquivo que mudou no disco não dá mais para ler: é outro. */
async function mesmoConteudo(a: File, b: File): Promise<boolean> {
  if (a.name !== b.name || a.size !== b.size) return false;
  try {
    const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((bytes) => new Uint8Array(bytes));
    return x!.every((byte, i) => byte === y![i]);
  } catch {
    return false;
  }
}

/** O envio deste mesmo arquivo, nesta reserva, que acabou sem resposta. */
async function semRespostaDe(f: Fila, { destino, arquivo }: Item): Promise<EnvioDaFila | null> {
  for (const e of f.semResposta) {
    if (e.reservaId === destino.reserva.id && (await mesmoConteudo(e.arquivo, arquivo))) return e;
  }
  return null;
}

/** Envia o primeiro da fila e o tira dela. Cancelado no meio, ele continua nela, para sair junto com os outros. */
async function enviarUm(f: Fila, item: Item): Promise<void> {
  const { conta, viagemId, reserva } = item.destino;
  const { arquivo } = item;
  const deAntes = await semRespostaDe(f, item);
  // Pode ter gravado: só vai de novo se a lista disser que não.
  if (deAntes && !(await conferir(f, item, deAntes, 'de-novo'))) return;
  // A sessão pode ter acabado, ou a pessoa ter cancelado, durante a espera: nada sai depois disso.
  if (f.sessao.aborted || f.cancelados.has(item)) return;
  const envio = deAntes ?? { reservaId: reserva.id, arquivo, antes: new Set(f.conhecidos.get(reserva.id)) };
  f.interromper = new AbortController();
  try {
    const anexo = await enviarAnexo(
      conta,
      viagemId,
      reserva.id,
      arquivo,
      (enviados, total) => {
        if (f.itens[0] !== item) return;
        f.progresso = { enviados, total };
        publicar();
      },
      f.interromper.signal,
    );
    if (f.sessao.aborted) return;
    f.relerDepois.add(viagemId);
    entrou(f, item, envio, anexo.id);
  } catch (e) {
    if (f.sessao.aborted) return;
    if (telaSemConta(e)) {
      f.itens = [];
      publicar();
      return;
    }
    await tratarFalha(f, item, e, envio);
  } finally {
    f.interromper = null;
  }
}

/** O anexo `id` é deste envio, e de nenhum dos outros sem resposta. */
function entrou(f: Fila, item: Item, envio: EnvioDaFila, id: string) {
  f.conhecidos.get(envio.reservaId)?.add(id);
  f.semResposta = f.semResposta.filter((x) => x !== envio);
  for (const x of f.semResposta) x.antes.add(id);
  tirar(f, [item]);
}

const daReserva = (f: Fila, { destino }: Item) =>
  f.itens.filter((x) => x.destino.viagemId === destino.viagemId && x.destino.reserva.id === destino.reserva.id);

/** Sem resposta que valha, ou o erro que o app dá quando o banco falha, às vezes já com o anexo gravado. */
const podeTerGravado = (e: unknown) => semCerteza(e) || (e instanceof ErroApi && e.codigo === 'erro_interno');

async function tratarFalha(f: Fila, item: Item, e: unknown, envio: EnvioDaFila): Promise<void> {
  const motivo = mensagemDe(e);
  if (podeTerGravado(e)) {
    if (!f.semResposta.includes(envio)) f.semResposta.push(envio);
    // Sem o arquivo inteiro, o servidor não grava.
    const saiuInteiro = !(e instanceof ErroRespostaPerdida) || f.progresso.enviados >= f.progresso.total;
    await conferir(f, item, envio, saiuInteiro ? 'incerto' : 'incompleto');
    return;
  }
  const status = e instanceof ErroApi ? e.status : 0;
  if (status === 404) {
    await conferir(f, item, envio, 'recusado', motivo);
    return;
  }
  if (status === 403) f.relerDepois.add(viagemDe(item));
  // Sem permissão na reserva, os outros dela teriam a mesma resposta.
  tirar(f, status === 403 ? daReserva(f, item) : [item], { tipo: 'nao-salvo', motivo });
}

const viagemDe = (item: Item) => item.destino.viagemId;

/**
 * Lê a lista, decide (conferencia.ts) e tira da fila o que se resolveu, com a mensagem. Se a reserva ou a viagem sumiu, saem
 * também os outros arquivos dela. Devolve se o arquivo pode ser enviado, o que só acontece com `de-novo`.
 */
async function conferir(
  f: Fila,
  item: Item,
  envio: EnvioDaFila,
  fim: FimDoEnvio,
  motivo: string = textos.erros.semConexao,
): Promise<boolean> {
  const { conta, viagemId, reserva } = item.destino;
  const naoSalvo: Fim = { tipo: 'nao-salvo', motivo };
  let lida: Reserva[] | null = null;
  let sumiu = false;
  try {
    lida = await listarReservas(conta, viagemId);
  } catch (e) {
    if (!f.sessao.aborted && telaSemConta(e)) {
      f.itens = [];
      publicar();
      return false;
    }
    sumiu = e instanceof ErroApi && e.status === 404;
  }
  if (f.sessao.aborted) return false;
  f.relerDepois.add(viagemId);
  if (sumiu) {
    const semViagem = textos.viagem.naoDisponivel;
    const outros = f.itens.filter((x) => x !== item && viagemDe(x) === viagemId);
    tirar(f, [item], { tipo: fim === 'recusado' ? 'nao-salvo' : 'duvida', motivo: semViagem });
    if (outros.length > 0) tirar(f, outros, { tipo: 'nao-salvo', motivo: semViagem });
    return false;
  }
  const agora = lida?.find((r) => r.id === reserva.id);
  if (lida && !agora) {
    tirar(f, daReserva(f, item), { tipo: 'nao-salvo', motivo: textos.reservas.foiExcluida });
    return false;
  }
  const lista = agora?.anexos ?? null;
  if (agora) conhecer(f, agora);
  const outros = f.semResposta.filter((x) => x !== envio && x.reservaId === reserva.id);
  switch (decidirEnvio(envio, fim, lista, outros)) {
    case 'enviar':
      return true;
    case 'anexado':
      entrou(f, item, envio, podemSer(envio, lista!)[0]!.id);
      break;
    case 'igual':
      // A pessoa confere. Se anexar outra vez, é porque não é este: aí ele vai.
      for (const a of podemSer(envio, lista!)) envio.antes.add(a.id);
      tirar(f, [item], { tipo: 'igual' });
      break;
    case 'confira':
      tirar(f, [item], { tipo: 'duvida' });
      break;
    case 'nao-salvo':
      // O cancelado sai com os outros cancelados. Sem a lista, os outros da reserva que não existe teriam a mesma resposta.
      if (!f.cancelados.has(item)) tirar(f, lista ? [item] : daReserva(f, item), naoSalvo);
  }
  return false;
}
