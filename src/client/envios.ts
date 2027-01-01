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
  ErroSemConexao,
  listarReservas,
  mensagemDe,
  sinalDaSessao,
  type Reserva,
} from './api';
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

interface Duvida {
  reservaId: string;
  arquivo: File;
  /** Os anexos que não são este arquivo: os `conhecidos` de antes do envio e os que se soube depois que são outros. */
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
  /** Os anexos que já estavam em cada reserva: um id novo, com o nome e o tamanho do arquivo, é o que acabou de entrar. */
  conhecidos: Map<string, Set<string>>;
  /** Arquivos que o servidor pode ter gravado sem a tela saber. Anexados de novo, a lista é lida antes de enviar. */
  duvidas: Duvida[];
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
    duvidas: [],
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

/** Põe os arquivos no fim da fila. Os que o servidor recusaria nem entram, e a mensagem diz quais. */
export function enviarArquivos(destino: Destino, arquivos: File[]) {
  const f = filaDaSessao();
  const { id, anexos } = destino.reserva;
  const conhecidos = f.conhecidos.get(id) ?? new Set();
  for (const a of anexos) conhecidos.add(a.id);
  f.conhecidos.set(id, conhecidos);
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
  f.feitos = f.itens.length === 0 ? 0 : f.feitos + quais.length;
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

/** O envio de antes que deixou dúvida sobre este mesmo arquivo, nesta reserva. */
async function duvidaSobre(f: Fila, { destino, arquivo }: Item): Promise<Duvida | null> {
  for (const d of f.duvidas) {
    if (d.reservaId === destino.reserva.id && (await mesmoConteudo(d.arquivo, arquivo))) return d;
  }
  return null;
}

/** Envia o primeiro da fila e o tira dela. Cancelado no meio, ele continua nela, para sair junto com os outros. */
async function enviarUm(f: Fila, item: Item): Promise<void> {
  const { conta, viagemId, reserva } = item.destino;
  const { arquivo } = item;
  const duvida = await duvidaSobre(f, item);
  // Um envio de antes pode ter gravado: só vai de novo se a lista disser que não.
  if (duvida && (await conferir(f, item, duvida, { deNovo: true })) !== 'nao-entrou') return;
  // A sessão pode ter acabado, ou a pessoa ter cancelado, durante a espera: nada sai depois disso.
  if (f.sessao.aborted || f.cancelados.has(item)) return;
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
    confirmar(f, reserva.id, anexo.id, duvida);
    f.relerDepois.add(viagemId);
    tirar(f, [item]);
  } catch (e) {
    if (f.sessao.aborted) return;
    if (telaSemConta(e)) {
      f.itens = [];
      publicar();
      return;
    }
    await tratarFalha(f, item, e, duvida);
  } finally {
    f.interromper = null;
  }
}

/** O anexo `id` é o arquivo que acabou de entrar. As outras dúvidas da reserva são sobre outros arquivos: não é nenhum deles. */
function confirmar(f: Fila, reservaId: string, id: string, duvida: Duvida | null) {
  f.conhecidos.get(reservaId)?.add(id);
  f.duvidas = f.duvidas.filter((d) => d !== duvida);
  for (const d of f.duvidas) if (d.reservaId === reservaId) d.antes.add(id);
}

const daReserva = (f: Fila, { destino }: Item) =>
  f.itens.filter((x) => x.destino.viagemId === destino.viagemId && x.destino.reserva.id === destino.reserva.id);

async function tratarFalha(f: Fila, item: Item, e: unknown, deAntes: Duvida | null): Promise<void> {
  const motivo = mensagemDe(e);
  if (e instanceof ErroSemConexao) {
    tirar(f, [item], { tipo: 'nao-salvo', motivo });
    return;
  }
  const incerto = semCerteza(e);
  let duvida = deAntes;
  if (incerto && !duvida) {
    const reservaId = item.destino.reserva.id;
    duvida = { reservaId, arquivo: item.arquivo, antes: new Set(f.conhecidos.get(reservaId)) };
    f.duvidas.push(duvida);
  }
  if (incerto || (e instanceof ErroApi && e.status === 404)) {
    const resultado = await conferir(f, item, duvida, { recusa: incerto ? undefined : motivo });
    if (resultado !== 'nao-entrou' || f.cancelados.has(item)) return;
    // A lista chegou sem ele. Com um erro que não veio do app, o servidor ainda pode estar gravando.
    if (e instanceof ErroRespostaPerdida) tirar(f, [item], { tipo: 'nao-salvo', motivo: textos.erros.semConexao });
    else tirar(f, [item], incerto ? { tipo: 'duvida' } : { tipo: 'nao-salvo', motivo });
    return;
  }
  const semPermissao = e instanceof ErroApi && e.status === 403;
  if (semPermissao) f.relerDepois.add(viagemDe(item));
  // Sem permissão na reserva, os outros dela teriam a mesma resposta.
  tirar(f, semPermissao ? daReserva(f, item) : [item], { tipo: 'nao-salvo', motivo });
}

const viagemDe = (item: Item) => item.destino.viagemId;

/**
 * Lê a lista para saber se o arquivo entrou. 'nao-entrou': a reserva existe, sem ele, e quem chamou decide. 'resolvido': já
 * saiu da fila (entrou, não deu para saber, ou a reserva ou a viagem sumiu, e com ela os outros arquivos dela).
 * `recusa`: o servidor já disse que não gravou, e por quê. `deNovo`: a pessoa anexou outra vez um arquivo em dúvida.
 */
async function conferir(
  f: Fila,
  item: Item,
  duvida: Duvida | null,
  { recusa, deNovo = false }: { recusa?: string; deNovo?: boolean },
): Promise<'nao-entrou' | 'resolvido'> {
  const { conta, viagemId, reserva } = item.destino;
  const { arquivo } = item;
  let lida: Reserva[];
  try {
    lida = await listarReservas(conta, viagemId);
  } catch (e) {
    if (f.sessao.aborted) return 'resolvido';
    if (telaSemConta(e)) {
      f.itens = [];
      publicar();
      return 'resolvido';
    }
    f.relerDepois.add(viagemId);
    const naoSalvo: Fim | null = recusa === undefined ? null : { tipo: 'nao-salvo', motivo: recusa };
    if (e instanceof ErroApi && e.status === 404) {
      const motivo = textos.viagem.naoDisponivel;
      const outros = f.itens.filter((x) => x !== item && viagemDe(x) === viagemId);
      tirar(f, [item], { tipo: naoSalvo ? 'nao-salvo' : 'duvida', motivo });
      if (outros.length > 0) tirar(f, outros, { tipo: 'nao-salvo', motivo });
    } else if (naoSalvo) tirar(f, daReserva(f, item), naoSalvo);
    else tirar(f, [item], { tipo: 'duvida' });
    return 'resolvido';
  }
  if (f.sessao.aborted) return 'resolvido';
  f.relerDepois.add(viagemId);
  const agora = lida.find((r) => r.id === reserva.id);
  if (!agora) {
    tirar(f, daReserva(f, item), { tipo: 'nao-salvo', motivo: textos.reservas.foiExcluida });
    return 'resolvido';
  }
  const antes = duvida?.antes ?? f.conhecidos.get(reserva.id);
  const iguais = agora.anexos.filter((a) => !antes?.has(a.id) && a.nome === arquivo.name && a.tamanho === arquivo.size);
  if (iguais.length === 0 || (recusa !== undefined && !duvida)) return 'nao-entrou';
  // A lista não diz de quem é cada anexo, nem o conteúdo. Passado um tempo, o igual pode ser de outra pessoa; logo depois do
  // envio, pode ser outro arquivo em dúvida, com o mesmo nome e tamanho.
  const outros = f.duvidas.filter(
    (d) =>
      d !== duvida &&
      d.reservaId === reserva.id &&
      d.arquivo.name === arquivo.name &&
      d.arquivo.size === arquivo.size &&
      iguais.some((a) => !d.antes.has(a.id)),
  );
  if (deNovo || recusa !== undefined || iguais.length <= outros.length) {
    // A pessoa confere. Se anexar outra vez, é porque não é este: aí ele vai.
    for (const a of iguais) duvida?.antes.add(a.id);
    tirar(f, [item], { tipo: 'igual' });
    return 'resolvido';
  }
  confirmar(f, reserva.id, iguais[0]!.id, duvida);
  tirar(f, [item]);
  return 'resolvido';
}
