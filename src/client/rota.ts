// Roteador mínimo com a History API. O Worker serve o mesmo app em qualquer caminho.
import { useSyncExternalStore } from 'react';
import { PARAMETRO_CONVITE } from '../shared/convite';

/** Seção da viagem no computador. `geral` é o endereço sem seção. */
export type Secao = 'geral' | 'roteiro' | 'reservas' | 'grupo';

export type Rota =
  | { tipo: 'inicio' }
  | { tipo: 'viagem'; id: string }
  | { tipo: 'admin' }
  | { tipo: 'admin-nova' }
  | { tipo: 'admin-viagem'; id: string; secao: Secao };

/** Onde a pessoa está, mais a mensagem que a navegação deixou para a tela nova. */
export interface Local {
  caminho: string;
  erro: string | null;
  aviso: string | null;
  /** A tela anterior saiu levando o foco consigo: a nova o recebe (no título, ou na página). */
  foco: boolean;
}

export const caminhoDaViagem = (id: string, admin: boolean) =>
  `${admin ? '/admin/viagens' : '/viagens'}/${encodeURIComponent(id)}`;

/** Endereço de uma seção da viagem no computador. */
export const caminhoDaSecao = (id: string, secao: Exclude<Secao, 'geral'>) => `${caminhoDaViagem(id, true)}/${secao}`;

const SECOES: readonly string[] = ['roteiro', 'reservas', 'grupo'] satisfies Secao[];

/** Caminho desconhecido abre o início. */
export function interpretar(caminho: string): Rota {
  const partes = caminho.split('/').filter(Boolean);
  try {
    if (partes.length === 0) return { tipo: 'inicio' };
    if (partes[0] === 'viagens' && partes.length === 2) return { tipo: 'viagem', id: decodeURIComponent(partes[1]!) };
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

const inicial = lerEntrada();
let posicao = inicial?.posicao ?? 0;
let uso = inicial?.uso ?? Date.now();
const estadoAtual = () => ({ posicao, uso });
if (inicial === null) window.history.replaceState(estadoAtual(), '');

let navegou = false;
/** Já houve navegação desde que a página carregou (link, voltar, avançar ou troca de endereço pelo app). */
export const houveNavegacao = () => navegou;

let local: Local = { caminho: window.location.pathname, erro: null, aviso: null, foco: false };
const ouvintes = new Set<() => void>();

function mudar(proximo: Local) {
  navegou = true;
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
  }
  const convite = url.searchParams.get(PARAMETRO_CONVITE);
  if (convite !== null && convitesFechados.has(convite)) url.searchParams.delete(PARAMETRO_CONVITE);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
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
  if (posicao === 0) {
    posicao = 1;
    window.history.pushState(estadoAtual(), '');
  }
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
  if (entrada === null) window.history.replaceState(estadoAtual(), '');
  else if (entrada.uso !== uso) {
    const inicio = window.location.pathname.startsWith('/admin') ? '/admin' : '/';
    window.history.replaceState(estadoAtual(), '', inicio);
  }
  corrigirEndereco();
  ouvintesDeVolta.forEach((f) => f());
  mudar({ caminho: window.location.pathname, erro: null, aviso: null, foco: false });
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
  const igual = destino.pathname === window.location.pathname;
  // Aberta de novo (ex.: a pessoa voltou a ser convidada): as entradas dela voltam a valer.
  const rota = interpretar(destino.pathname);
  if (rota.tipo === 'viagem' || rota.tipo === 'admin-viagem') viagensDeixadas.delete(rota.id);
  if (!opcoes.substituir && !igual) posicao += 1;
  if (opcoes.outroUso) uso = Date.now();
  const estado = estadoAtual();
  if (opcoes.substituir || igual) window.history.replaceState(estado, '', destino);
  else window.history.pushState(estado, '', destino);
  mudar({
    caminho: destino.pathname,
    erro: opcoes.erro ?? null,
    aviso: opcoes.aviso ?? null,
    foco: opcoes.foco ?? false,
  });
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

export function useLocal(): Local {
  return useSyncExternalStore(assinar, () => local);
}
