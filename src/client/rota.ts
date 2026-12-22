// Roteador mínimo com a History API. O Worker serve o mesmo app em qualquer caminho.
import { useSyncExternalStore } from 'react';
import { PARAMETRO_CONVITE } from '../shared/convite';

/**
 * Seção da viagem: no computador, na barra lateral; no iPhone, as abas. `geral` é o endereço sem seção: no iPhone, é o
 * Roteiro, que não tem outro endereço.
 */
export type Secao = 'geral' | 'roteiro' | 'reservas' | 'lugares' | 'grupo';

export type Rota =
  | { tipo: 'inicio' }
  | { tipo: 'viagem'; id: string; secao: Exclude<Secao, 'roteiro' | 'lugares'> }
  | { tipo: 'admin' }
  | { tipo: 'admin-nova' }
  | { tipo: 'admin-viagem'; id: string; secao: Secao };

/** Onde a pessoa está, mais a mensagem que a navegação deixou para a tela nova. */
export interface Local {
  caminho: string;
  /** `?reserva=`: a reserva com o detalhe aberto. */
  reserva: string | null;
  erro: string | null;
  aviso: string | null;
  /** A tela anterior saiu levando o foco consigo: a nova o recebe (no título, ou na página). */
  foco: boolean;
}

export const caminhoDaViagem = (id: string, admin: boolean) =>
  `${admin ? '/admin/viagens' : '/viagens'}/${encodeURIComponent(id)}`;

/** Endereço de uma seção (no iPhone, aba) da viagem. */
export const caminhoDaSecao = (id: string, secao: Exclude<Secao, 'geral'>, admin: boolean) =>
  `${caminhoDaViagem(id, admin)}/${secao}`;

/** O que o computador mostra em cada endereço da viagem. Visão geral e Roteiro, sem conteúdo próprio, são as reservas. */
export const secaoNoComputador = (secao: Secao) => (secao === 'lugares' || secao === 'grupo' ? secao : 'reservas');

const SECOES: readonly string[] = ['roteiro', 'reservas', 'lugares', 'grupo'] satisfies Secao[];
const ABAS: readonly string[] = ['reservas', 'grupo'] satisfies Secao[];

const PARAMETRO_RESERVA = 'reserva';

/** Caminho desconhecido abre o início. */
export function interpretar(caminho: string): Rota {
  const partes = caminho.split('/').filter(Boolean);
  try {
    if (partes.length === 0) return { tipo: 'inicio' };
    if (partes[0] === 'viagens' && (partes.length === 2 || (partes.length === 3 && ABAS.includes(partes[2]!)))) {
      return {
        tipo: 'viagem',
        id: decodeURIComponent(partes[1]!),
        secao: (partes[2] ?? 'geral') as Exclude<Secao, 'roteiro' | 'lugares'>,
      };
    }
    if (partes[0] === 'admin') {
      if (partes.length === 1) return { tipo: 'admin' };
      if (partes[1] === 'nova' && partes.length === 2) return { tipo: 'admin-nova' };
      if (partes[1] === 'viagens' && (partes.length === 3 || (partes.length === 4 && SECOES.includes(partes[3]!)))) {
        return { tipo: 'admin-viagem', id: decodeURIComponent(partes[2]!), secao: (partes[3] ?? 'geral') as Secao };
      }
    }
  } catch {
    // %-sequência inválida
  }
  return { tipo: 'inicio' };
}

// ---- Posição no histórico ----
// Cada entrada guarda em `history.state` a sua posição. Com ela, um "voltar" que a tela segura é desfeito com
// `history.go` na distância certa, inclusive depois de recarregar a página.

// Guarda também o uso a que pertence: sair da conta começa outro, e o endereço visto antes não aparece para quem entrar
// depois, nem com "voltar".

const lerEntrada = (): { posicao: number; uso: number } | null => {
  const estado = window.history.state as { posicao?: unknown; uso?: unknown } | null;
  return typeof estado?.posicao === 'number' && typeof estado.uso === 'number'
    ? { posicao: estado.posicao, uso: estado.uso }
    : null;
};

// O uso atual da aba: voltar a uma entrada aberta por link carrega a página de novo, e só isto diz que ela é de antes.
const CHAVE_USO = 'bispim:uso';

function guardarUso(valor: number): number {
  try {
    window.sessionStorage.setItem(CHAVE_USO, String(valor));
  } catch {
    // sem armazenamento: vale o uso da própria entrada
  }
  return valor;
}

function usoDaAba(): number | null {
  try {
    return Number(window.sessionStorage.getItem(CHAVE_USO)) || null;
  } catch {
    return null;
  }
}

const inicial = lerEntrada();
let posicao = inicial?.posicao ?? 0;
let uso = guardarUso(usoDaAba() ?? inicial?.uso ?? Date.now());
const estadoAtual = () => ({ posicao, uso });

/** A entrada é de outro uso: o início toma o lugar do endereço dela. */
function trocarPeloInicio() {
  window.history.replaceState(estadoAtual(), '', window.location.pathname.startsWith('/admin') ? '/admin' : '/');
}

if (inicial === null) window.history.replaceState(estadoAtual(), '');
else if (inicial.uso !== uso) trocarPeloInicio();

let navegou = false;
/** Já houve navegação desde que a página carregou (link, voltar, avançar ou troca de endereço pelo app). */
export const houveNavegacao = () => navegou;

const enderecoAtual = () => ({
  caminho: window.location.pathname,
  reserva: new URLSearchParams(window.location.search).get(PARAMETRO_RESERVA),
});

let local: Local = { ...enderecoAtual(), erro: null, aviso: null, foco: false };
const ouvintes = new Set<() => void>();
const ouvintesDeSaida = new Set<() => void>();

/** `f` roda antes de qualquer mudança de endereço, com a tela anterior ainda inteira (ex.: guardar a rolagem). */
export function antesDeMudar(f: () => void): () => void {
  ouvintesDeSaida.add(f);
  return () => {
    ouvintesDeSaida.delete(f);
  };
}

function mudar(proximo: Local) {
  navegou = true;
  ouvintesDeSaida.forEach((f) => f());
  local = proximo;
  ouvintes.forEach((f) => f());
}

// ---- Endereços que deixaram de valer ----
// Trocar o endereço atual não alcança as entradas de antes, que podem ser da mesma viagem ou do mesmo convite (outra
// seção, ou a cópia que `segurarVoltar` cria). Ao chegar a uma delas com voltar ou avançar, o endereço é corrigido.

const viagensDeixadas = new Set<string>();
const convitesFechados = new Set<string>();

/** A pessoa deixou de ver a viagem: voltar a ela leva à lista, sem pedido nem mensagem, até ela ser aberta de novo. */
export const deixarViagem = (id: string) => void viagensDeixadas.add(id);

/** O convite foi usado ou fechado: voltar não o mostra de novo. */
export const fecharConvite = (token: string) => void convitesFechados.add(token);

/** A conta mudou: o que a anterior deixou não vale para a próxima. */
export function esquecerDeixados() {
  viagensDeixadas.clear();
  convitesFechados.clear();
}

function corrigirEndereco() {
  const url = new URL(window.location.href);
  const rota = interpretar(url.pathname);
  if ((rota.tipo === 'viagem' || rota.tipo === 'admin-viagem') && viagensDeixadas.has(rota.id)) {
    url.pathname = rota.tipo === 'viagem' ? '/' : '/admin';
    url.searchParams.delete(PARAMETRO_RESERVA);
  }
  const convite = url.searchParams.get(PARAMETRO_CONVITE);
  if (convite !== null && convitesFechados.has(convite)) url.searchParams.delete(PARAMETRO_CONVITE);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
}

/** Cria uma entrada depois da atual. As que havia adiante deixam de existir. */
function empurrar(destino?: URL) {
  posicao += 1;
  esquecerDetalhesDesde(posicao);
  window.history.pushState(estadoAtual(), '', destino);
}

// ---- Detalhe da reserva (`?reserva=`) ----
// Entradas que o app criou ao abrir um detalhe, desde que a página carregou: só nelas fechar é voltar. Num link direto,
// ou depois de recarregar, a entrada anterior pode ser de outro lugar, e fechar só limpa o endereço.

const detalhesCriados = new Set<number>();
let fechando = false;
let erroAoFechar: string | null = null;

function esquecerDetalhesDesde(p: number) {
  for (const x of detalhesCriados) if (x >= p) detalhesCriados.delete(x);
}

function enderecoCom(reserva: string | null): string {
  const url = new URL(window.location.href);
  if (reserva === null) url.searchParams.delete(PARAMETRO_RESERVA);
  else url.searchParams.set(PARAMETRO_RESERVA, reserva);
  return url.pathname + url.search;
}

/** Abre o detalhe na tela atual: cria uma entrada ou, com outro detalhe aberto, troca a dele. */
export const abrirReserva = (id: string) => navegar(enderecoCom(id));

/** Fecha o detalhe e, com `erro`, deixa a mensagem na tela que fica. */
export function fecharReserva(erro?: string) {
  // O voltar leva um instante: um segundo toque no X voltaria duas vezes.
  if (fechando || local.reserva === null) return;
  if (detalhesCriados.has(posicao)) {
    fechando = true;
    erroAoFechar = erro ?? null;
    window.history.back();
  } else navegar(enderecoCom(null), { substituir: true, erro });
}

// ---- Segurar o "voltar" ----

const travas: (() => void)[] = [];
let desfazendo = false;

/**
 * Enquanto registrado, voltar (ou avançar) não troca de tela: o endereço é refeito, e `aoVoltar` decide o que fazer
 * (fechar a folha, pedir confirmação). Com mais de um, responde o último registrado. Devolve como soltar.
 *
 * Na primeira entrada do app, voltar sairia da página sem avisar, e levaria junto um código recém-gerado. Por isso ela
 * ganha uma cópia na frente: o voltar cai na original, ainda no app. Depois, sair pede um voltar a mais.
 */
export function segurarVoltar(aoVoltar: () => void): () => void {
  if (posicao === 0) empurrar();
  travas.push(aoVoltar);
  return () => {
    const i = travas.lastIndexOf(aoVoltar);
    if (i >= 0) travas.splice(i, 1);
  };
}

const ouvintesDeVolta = new Set<() => void>();

/** `f` roda quando voltar ou avançar troca mesmo de tela, antes de a tela nova aparecer. */
export function ouvirVolta(f: () => void): () => void {
  ouvintesDeVolta.add(f);
  return () => {
    ouvintesDeVolta.delete(f);
  };
}

window.addEventListener('popstate', () => {
  const entrada = lerEntrada();
  const nova = entrada?.posicao ?? null;
  const erro = erroAoFechar;
  erroAoFechar = null;
  fechando = false;
  if (desfazendo && nova !== null) {
    // Dois toques seguidos em voltar: o segundo chega no meio do desfazer do primeiro.
    if (nova === posicao) desfazendo = false;
    else window.history.go(posicao - nova);
    return;
  }
  desfazendo = false;
  const trava = travas.at(-1);
  if (trava && nova !== null && nova !== posicao) {
    desfazendo = true;
    window.history.go(posicao - nova);
    trava();
    return;
  }
  // Entrada que o app não criou (ex.: link com `#` aberto com o app na tela): é a seguinte à atual.
  posicao = nova ?? posicao + 1;
  if (entrada === null) {
    esquecerDetalhesDesde(posicao);
    window.history.replaceState(estadoAtual(), '');
  }
  if (entrada !== null && entrada.uso !== uso) trocarPeloInicio();
  corrigirEndereco();
  ouvintesDeVolta.forEach((f) => f());
  mudar({ ...enderecoAtual(), erro, aviso: null, foco: false });
});

export interface OpcoesNavegacao {
  erro?: string;
  aviso?: string;
  /** Não deixa a página anterior no histórico (ex.: viagem que deixou de existir para a pessoa). */
  substituir?: boolean;
  /** O controle com o foco some com a navegação: a tela nova recebe o foco. */
  foco?: boolean;
  /** A pessoa saiu da conta: as entradas de antes passam a levar ao início. */
  outroUso?: boolean;
}

/** `endereco`: caminho, com ou sem `?busca`. */
export function navegar(endereco: string, opcoes: OpcoesNavegacao = {}) {
  const destino = new URL(endereco, window.location.href);
  const mesmaTela = destino.pathname === window.location.pathname;
  const reserva = destino.searchParams.get(PARAMETRO_RESERVA);
  // O mesmo caminho não cria entrada, a não ser para abrir um detalhe onde não havia nenhum.
  const abreDetalhe = mesmaTela && reserva !== null && local.reserva === null;
  // Aberta de novo (ex.: a pessoa voltou a ser convidada): as entradas dela voltam a valer.
  const rota = interpretar(destino.pathname);
  if (rota.tipo === 'viagem' || rota.tipo === 'admin-viagem') viagensDeixadas.delete(rota.id);
  if (opcoes.outroUso) uso = guardarUso(Date.now());
  if (opcoes.substituir || (mesmaTela && !abreDetalhe)) window.history.replaceState(estadoAtual(), '', destino);
  else {
    empurrar(destino);
    if (abreDetalhe) detalhesCriados.add(posicao);
  }
  mudar({
    caminho: destino.pathname,
    reserva,
    erro: opcoes.erro ?? null,
    aviso: opcoes.aviso ?? null,
    foco: opcoes.foco ?? false,
  });
}

/**
 * Entrou outra conta (P130): `inicio` toma o lugar do endereço, e as entradas da anterior passam a levar ao início. Se a
 * pessoa já estava nele, não conta como navegação: o app ainda pode abrir a viagem dela sozinho.
 */
export function recomecar(inicio: string, erro?: string) {
  if (window.location.pathname + window.location.search !== inicio) {
    navegar(inicio, { substituir: true, outroUso: true, erro });
    return;
  }
  uso = guardarUso(Date.now());
  window.history.replaceState(estadoAtual(), '');
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

export function useLocal(): Local {
  return useSyncExternalStore(assinar, () => local);
}
