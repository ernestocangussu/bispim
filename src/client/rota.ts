// Roteador mínimo com a History API. O Worker serve o mesmo app em qualquer caminho.
import { useSyncExternalStore } from 'react';
import { PARAMETRO_CONVITE } from '../shared/convite';

/**
 * Seção da viagem: no computador, na barra lateral; no iPhone, as abas. `geral` é o endereço sem seção: no computador, a
 * Visão geral; no iPhone, o Roteiro, que não tem outro endereço. `checklist` (F19), no iPhone, não é aba: abre pelo cartão no
 * Roteiro.
 */
export type Secao = 'geral' | 'roteiro' | 'reservas' | 'lugares' | 'gastos' | 'grupo' | 'checklist';

export type Rota =
  | { tipo: 'inicio' }
  | { tipo: 'viagem'; id: string; secao: Exclude<Secao, 'roteiro'> }
  | { tipo: 'admin' }
  | { tipo: 'admin-nova' }
  | { tipo: 'admin-viagem'; id: string; secao: Secao };

/** Onde a pessoa está, mais a mensagem que a navegação deixou para a tela nova. */
export interface Local {
  caminho: string;
  /** `?reserva=`: a reserva com o detalhe aberto. */
  reserva: string | null;
  /** No computador, o painel com a reserva nova: tem entrada no histórico, para voltar o fechar, mas não endereço. */
  nova: boolean;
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

const SECOES: readonly string[] = ['roteiro', 'reservas', 'lugares', 'checklist', 'gastos', 'grupo'] satisfies Secao[];
const NO_IPHONE: readonly string[] = ['reservas', 'lugares', 'gastos', 'grupo', 'checklist'] satisfies Secao[];

const PARAMETRO_RESERVA = 'reserva';

/** A reserva aberta no painel do computador. */
export const caminhoDaReserva = (viagem: string, reserva: string) =>
  `${caminhoDaSecao(viagem, 'reservas', true)}?${new URLSearchParams({ [PARAMETRO_RESERVA]: reserva })}`;

/** Caminho desconhecido abre o início. */
export function interpretar(caminho: string): Rota {
  const partes = caminho.split('/').filter(Boolean);
  try {
    if (partes.length === 0) return { tipo: 'inicio' };
    if (partes[0] === 'viagens' && (partes.length === 2 || (partes.length === 3 && NO_IPHONE.includes(partes[2]!)))) {
      return {
        tipo: 'viagem',
        id: decodeURIComponent(partes[1]!),
        secao: (partes[2] ?? 'geral') as Exclude<Secao, 'roteiro'>,
      };
    }
    if (partes[0] === 'admin') {
      if (partes.length === 1) return { tipo: 'admin' };
      if (partes[1] === 'nova' && partes.length === 2) return { tipo: 'admin-nova' };
      if (partes[1] === 'viagens' && (partes.length === 3 || (partes.length === 4 && SECOES.includes(partes[3]!)))) {
        return {
          tipo: 'admin-viagem',
          id: decodeURIComponent(partes[2]!),
          secao: (partes[3] ?? 'geral') as Secao,
        };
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

// O endereço de cada entrada, desde que a página carregou: `criarPiso` refaz as que ficam adiante.
const enderecos = new Map([[posicao, window.location.href]]);
const anotarEndereco = () => void enderecos.set(posicao, window.location.href);

let navegou = false;
/** Já houve navegação desde que a página carregou (link, voltar, avançar ou troca de endereço pelo app). */
export const houveNavegacao = () => navegou;

const enderecoAtual = () => ({
  caminho: window.location.pathname,
  reserva: new URLSearchParams(window.location.search).get(PARAMETRO_RESERVA),
});

let local: Local = { ...enderecoAtual(), nova: false, erro: null, aviso: null, foco: false };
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
const reservasExcluidas = new Set<string>();

/** A pessoa deixou de ver a viagem: voltar a ela leva à lista, sem pedido nem mensagem, até ela ser aberta de novo. */
export const deixarViagem = (id: string) => void viagensDeixadas.add(id);

/** A reserva não existe mais: voltar a ela não a procura de novo. */
export const esquecerReserva = (id: string) => void reservasExcluidas.add(id);

/** O convite foi usado ou fechado: voltar não o mostra de novo. */
export const fecharConvite = (token: string) => void convitesFechados.add(token);

/** A conta mudou: o que a anterior deixou não vale para a próxima. */
export function esquecerDeixados() {
  viagensDeixadas.clear();
  convitesFechados.clear();
  reservasExcluidas.clear();
}

function corrigirEndereco() {
  const url = new URL(window.location.href);
  const rota = interpretar(url.pathname);
  if ((rota.tipo === 'viagem' || rota.tipo === 'admin-viagem') && viagensDeixadas.has(rota.id)) {
    url.pathname = rota.tipo === 'viagem' ? '/' : '/admin';
    url.searchParams.delete(PARAMETRO_RESERVA);
  }
  const reserva = url.searchParams.get(PARAMETRO_RESERVA);
  if (reserva !== null && reservasExcluidas.has(reserva)) url.searchParams.delete(PARAMETRO_RESERVA);
  const convite = url.searchParams.get(PARAMETRO_CONVITE);
  if (convite !== null && convitesFechados.has(convite)) url.searchParams.delete(PARAMETRO_CONVITE);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
}

/** Cria uma entrada depois da atual. As que havia adiante deixam de existir. */
function empurrar(destino?: URL) {
  posicao += 1;
  esquecerDetalhesDesde(posicao);
  for (const p of enderecos.keys()) if (p >= posicao) enderecos.delete(p);
  window.history.pushState(estadoAtual(), '', destino);
  anotarEndereco();
}

// ---- Desfazer um "voltar" ----
// `history.go` leva um instante, e até ele terminar o endereço é o da entrada errada: o que precisa do endereço espera
// (P131). O mesmo vale para o voltar que fecha um detalhe.

let desfazendo = false;
let fechando = false;
const pendentes: (() => void)[] = [];
/** Quem só espera o endereço, sem navegar (`enderecoPronto`): não faz o app desistir de um desfazer. */
const esperas: (() => void)[] = [];
let prazo: number | undefined;
/** O app desistiu de um desfazer: o endereço da tela, que não é o da entrada em que o navegador ficou. */
let enderecoDaTela: string | null = null;
/** Sem resposta do navegador neste tempo, o que espera segue mesmo assim. */
const PRAZO_MS = 1000;

function desfazer(ondeEsta: number) {
  desfazendo = true;
  window.history.go(posicao - ondeEsta);
  contarPrazo();
}

function contarPrazo() {
  window.clearTimeout(prazo);
  prazo = window.setTimeout(() => {
    const onde = lerEntrada()?.posicao ?? posicao;
    fechando = false;
    // Várias voltas seguidas podem cancelar o desfazer (no Safari, com o aviso do navegador recusado): começa de novo.
    if (desfazendo && onde !== posicao && pendentes.length === 0) {
      desfazer(onde);
      liberarEsperas();
      return;
    }
    if (desfazendo && onde !== posicao) enderecoDaTela = enderecos.get(posicao) ?? null;
    // Parte de onde o navegador ficou, para a posição e a entrada não se desencontrarem.
    posicao = onde;
    terminarDeDesfazer();
  }, PRAZO_MS);
}

const liberarEsperas = () => esperas.splice(0).forEach((f) => f());

function terminarDeDesfazer() {
  window.clearTimeout(prazo);
  desfazendo = false;
  // Um deles pode começar outro desfazer: os seguintes esperam de novo.
  while (!desfazendo && !fechando && pendentes.length > 0) pendentes.shift()!();
  if (!desfazendo && !fechando) liberarEsperas();
}

const enderecoEmEspera = () => desfazendo || fechando || pendentes.length > 0;

/** Roda `f` já ou, com um "voltar" sendo desfeito ou um detalhe fechando, quando o endereço for de novo o da tela. */
export function comEnderecoCerto(f: () => void) {
  if (enderecoEmEspera()) pendentes.push(f);
  else f();
}

/**
 * Como `comEnderecoCerto`, para o que parte da tela (abrir ou fechar um detalhe, ir a outra seção). Se o app desistiu do
 * desfazer, a tela ganha antes uma entrada depois daquela em que o navegador ficou: partir do endereço dele levaria a
 * pessoa para lá, sem perguntar pelo texto (P633).
 */
function aPartirDaTela(f: () => void) {
  comEnderecoCerto(() => {
    if (enderecoDaTela !== null) {
      empurrar(new URL(enderecoDaTela));
      enderecoDaTela = null;
      corrigirEndereco();
      anotarEndereco();
    }
    f();
  });
}

// ---- Detalhe da reserva (`?reserva=`) ----
// Entradas que o app criou ao abrir um detalhe (ou, no computador, a reserva nova), desde que a página carregou: só nelas fechar é voltar. Num link direto,
// ou depois de recarregar, a entrada anterior pode ser de outro lugar, e fechar só limpa o endereço.

const detalhesCriados = new Set<number>();

/** A mensagem que o detalhe deixa, ao fechar ou abrir. */
export type MensagemDoDetalhe = Pick<OpcoesNavegacao, 'erro' | 'aviso'>;
let mensagemAoFechar: MensagemDoDetalhe = {};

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
export const abrirReserva = (id: string, mensagem?: MensagemDoDetalhe) =>
  aPartirDaTela(() => navegarJa(enderecoCom(id), { ...mensagem }));

/** Abre a reserva nova no painel do computador, no lugar do detalhe que houver. O endereço fica sem `?reserva=`. */
export const abrirReservaNova = () =>
  aPartirDaTela(() => {
    if (local.nova) return;
    const limpo = enderecoCom(null);
    // Num link direto, voltar não pode levar de novo ao detalhe.
    if (!detalhesCriados.has(posicao)) {
      if (local.reserva !== null) trocarEndereco(limpo);
      empurrar(new URL(limpo, window.location.href));
      detalhesCriados.add(posicao);
    } else trocarEndereco(limpo);
    mudar({ ...enderecoAtual(), nova: true, erro: null, aviso: null, foco: false });
  });

/** Fecha o detalhe (ou a reserva nova) e deixa a mensagem na tela que fica. */
export const fecharReserva = (mensagem?: MensagemDoDetalhe) => aPartirDaTela(() => fecharJa(mensagem));

/** Termina quando o endereço for o da tela (ou no prazo): depois de `fecharReserva`, com o detalhe já fechado. */
export const enderecoPronto = () =>
  new Promise<void>((pronto) => {
    if (enderecoEmEspera()) esperas.push(pronto);
    else pronto();
  });

const detalheAberto = () => local.reserva !== null || local.nova;

function trocarEndereco(endereco: string | URL) {
  window.history.replaceState(estadoAtual(), '', endereco);
  anotarEndereco();
}

function fecharJa(mensagem: MensagemDoDetalhe = {}) {
  if (!detalheAberto()) return;
  if (detalhesCriados.has(posicao)) {
    // O voltar leva um instante: até lá, o que precisa do endereço espera.
    fechando = true;
    mensagemAoFechar = mensagem;
    window.history.back();
    contarPrazo();
  } else navegarJa(enderecoCom(null), { ...mensagem, substituir: true });
}

/**
 * O voltar do app, que fechava o detalhe, e o da pessoa vieram numa volta só, e a dela fica segura. O detalhe fecha já na
 * tela, sem esperar o endereço: a entrada de baixo, `embaixo`, é sempre a mesma tela sem ele.
 */
function fecharNaTela(embaixo: number, { erro, aviso }: MensagemDoDetalhe) {
  posicao = embaixo;
  mudar({ ...local, reserva: null, nova: false, erro: erro ?? null, aviso: aviso ?? null, foco: false });
}

/**
 * No computador, sair de Reservas para outra seção fecha o painel: voltar a Reservas não o abre de novo. true: a entrada
 * dele é do app, e a seção nova toma o lugar dela.
 */
function deixarPainel(destino: Rota): boolean {
  const daqui = interpretar(local.caminho);
  if (daqui.tipo !== 'admin-viagem' || !detalheAberto()) return false;
  const mesmaViagem = destino.tipo === 'admin-viagem' && destino.id === daqui.id;
  if (!mesmaViagem && !local.nova) return false;
  if (detalhesCriados.delete(posicao)) return true;
  trocarEndereco(enderecoCom(null));
  return false;
}

// ---- Segurar o "voltar" ----

const travas: (() => void)[] = [];

/**
 * Enquanto registrado, voltar (ou avançar) não troca de tela: o endereço é refeito, e `aoVoltar` decide o que fazer
 * (fechar a folha, pedir confirmação). Com mais de um, responde o último registrado. Devolve como soltar.
 *
 * Na primeira entrada do app, voltar sairia da página sem avisar, e levaria junto um código recém-gerado. Por isso ela
 * ganha uma cópia na frente: o voltar cai na original, ainda no app. Depois, sair pede um voltar a mais.
 */
export function segurarVoltar(aoVoltar: () => void): () => void {
  // Durante um desfazer, a posição já é a da entrada para onde ele leva.
  if (posicao === 0) aPartirDaTela(() => posicao === 0 && empurrar());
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

// ---- Texto não salvo ----

interface Volta {
  mesmoCaminho: boolean;
  /** Na mesma tela, só abre, troca ou fecha o detalhe da reserva. */
  soDetalhe: boolean;
}

/** Quem cuida dos formulários com texto não salvo (guarda.ts). */
interface Vigia {
  /** Há texto que se perderia ao sair? */
  temTexto: () => boolean;
  /** true: a volta a `destino` fica desfeita, e `seguir` a refaz se a pessoa descartar o texto. */
  segurar: (destino: Rota, volta: Volta, seguir: () => void) => boolean;
}
let vigia: Vigia | null = null;
export const vigiarVolta = (v: Vigia) => void (vigia = v);

/**
 * Com texto não salvo na primeira entrada do app, voltar sairia da página. Como em `segurarVoltar`, ela ganha uma cópia
 * na frente; aqui, as entradas adiante são refeitas depois da cópia, para avançar continuar valendo.
 */
export function criarPiso() {
  if (posicao !== 0) return;
  aPartirDaTela(() => {
    if (posicao !== 0) return;
    const adiante: string[] = [];
    for (let p = 1; enderecos.has(p); p++) adiante.push(enderecos.get(p)!);
    empurrar();
    for (const endereco of adiante) empurrar(new URL(endereco));
    if (adiante.length === 0) return;
    const ultima = posicao;
    posicao = 1;
    desfazer(ultima);
  });
}

/** Refaz a volta que foi segurada, de onde a pessoa está até a entrada `alvo`, que era a de `endereco`. */
function irAteEntrada(alvo: number, endereco: string) {
  comEnderecoCerto(() => {
    // Uma entrada criada enquanto isso tomou o lugar dela.
    if (alvo >= 0 && enderecos.get(alvo) !== endereco) {
      navegarJa(endereco, {});
      return;
    }
    // O desfazer não aconteceu, e o navegador já está lá: não virá outro evento.
    if (alvo === posicao) chegar();
    else window.history.go(alvo - posicao);
  });
}

/** Mostra a tela da entrada em que o navegador está. */
function chegar({ erro, aviso }: MensagemDoDetalhe = {}) {
  enderecoDaTela = null;
  const entrada = lerEntrada();
  // Entrada que o app não criou (ex.: link com `#` aberto com o app na tela): é a seguinte à atual.
  posicao = entrada?.posicao ?? posicao + 1;
  if (entrada === null) {
    esquecerDetalhesDesde(posicao);
    for (const p of enderecos.keys()) if (p > posicao) enderecos.delete(p);
    window.history.replaceState(estadoAtual(), '');
  }
  if (entrada !== null && entrada.uso !== uso) trocarPeloInicio();
  corrigirEndereco();
  anotarEndereco();
  ouvintesDeVolta.forEach((f) => f());
  mudar({ ...enderecoAtual(), nova: false, erro: erro ?? null, aviso: aviso ?? null, foco: false });
  if (vigia?.temTexto()) criarPiso();
  // O detalhe fechou por baixo de uma camada: como em `segurarVoltar`, voltar na primeira entrada não pode sair do app.
  else if (travas.length > 0 && posicao === 0) empurrar();
}

window.addEventListener('popstate', () => {
  const nova = lerEntrada()?.posicao ?? null;
  const mensagem = mensagemAoFechar;
  mensagemAoFechar = {};
  /** Onde para o voltar que o app pediu para fechar um detalhe; null: quem voltou foi a pessoa. */
  const doApp = fechando ? posicao - 1 : null;
  fechando = false;
  if (desfazendo && nova !== null) {
    // Dois toques seguidos em voltar: o segundo chega no meio do desfazer do primeiro.
    if (nova === posicao) terminarDeDesfazer();
    else window.history.go(posicao - nova);
    return;
  }
  if (desfazendo && window.location.href === enderecos.get(posicao)) {
    // Depois de um desfazer cancelado, o Safari volta à entrada certa sem o estado dela.
    window.history.replaceState(estadoAtual(), '');
    terminarDeDesfazer();
    return;
  }
  if (nova !== null && nova !== posicao) {
    /** O voltar da pessoa veio junto com o do app. */
    const juntos = doApp !== null && nova < doApp;
    const trava = travas.at(-1);
    // A trava é para o voltar da pessoa. O do app fecha o detalhe por baixo da camada, que continua aberta (P413).
    if (trava && nova !== doApp) {
      if (juntos) fecharNaTela(doApp, mensagem);
      desfazer(nova);
      trava();
      return;
    }
    // Voltar à primeira entrada a partir da cópia dela é querer sair do app: descartado o texto, a volta passa das duas.
    // A partir da reserva nova, que tem o mesmo endereço, é só fechá-la.
    const de = doApp ?? posicao;
    const daCopia = nova === 0 && enderecos.get(de) === window.location.href && !detalhesCriados.has(de);
    const alvo = daCopia ? -1 : nova;
    const mesmoCaminho = window.location.pathname === local.caminho;
    const soDetalhe = !juntos && mesmoCaminho && (local.nova || enderecoAtual().reserva !== local.reserva);
    const endereco = window.location.href;
    const seguir = () => irAteEntrada(alvo, endereco);
    if (vigia?.segurar(interpretar(window.location.pathname), { mesmoCaminho, soDetalhe }, seguir)) {
      enderecos.set(nova, endereco);
      // Como na trava. Sem nada a perguntar, a volta segue, e `chegar` leva a mensagem do detalhe (P417).
      if (juntos) fecharNaTela(doApp, mensagem);
      desfazer(nova);
      return;
    }
  }
  desfazendo = false;
  chegar(mensagem);
  // `chegar` pode ter criado a cópia da primeira entrada, que começa outro desfazer.
  if (!desfazendo) terminarDeDesfazer();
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

/**
 * O botão que volta a `caminho`. Se a pessoa veio de lá, é o mesmo voltar do gesto, com a mesma pergunta sobre texto não
 * salvo, e o histórico não cresce; false: a entrada anterior é de outro lugar (ex.: link direto), e quem chama navega.
 */
export function voltarSeVeioDe(caminho: string): boolean {
  const anterior = enderecos.get(posicao - 1);
  if (anterior === undefined || new URL(anterior).pathname !== caminho) return false;
  comEnderecoCerto(() => window.history.back());
  return true;
}

/** `endereco`: caminho, com ou sem `?busca`. */
export const navegar = (endereco: string, opcoes: OpcoesNavegacao = {}) =>
  // Quem substitui a tela toma a entrada em que o navegador estiver.
  (opcoes.substituir ? comEnderecoCerto : aPartirDaTela)(() => navegarJa(endereco, opcoes));

function navegarJa(endereco: string, opcoes: OpcoesNavegacao) {
  enderecoDaTela = null;
  const destino = new URL(endereco, window.location.href);
  const mesmaTela = destino.pathname === window.location.pathname;
  const reserva = destino.searchParams.get(PARAMETRO_RESERVA);
  // Ir à própria seção com o painel aberto é fechá-lo.
  if (mesmaTela && reserva === null && !opcoes.substituir && detalheAberto() && detalhesCriados.has(posicao)) {
    fecharJa(opcoes);
    return;
  }
  // O mesmo caminho não cria entrada, a não ser para abrir um detalhe onde não havia nenhum.
  const abreDetalhe = mesmaTela && reserva !== null && !detalheAberto();
  // Aberta de novo (ex.: a pessoa voltou a ser convidada): as entradas dela voltam a valer.
  const rota = interpretar(destino.pathname);
  if (rota.tipo === 'viagem' || rota.tipo === 'admin-viagem') viagensDeixadas.delete(rota.id);
  if (reserva !== null) reservasExcluidas.delete(reserva);
  if (opcoes.outroUso) uso = guardarUso(Date.now());
  const substituir = opcoes.substituir || (mesmaTela ? !abreDetalhe : deixarPainel(rota));
  if (substituir) window.history.replaceState(estadoAtual(), '', destino);
  else {
    empurrar(destino);
    if (abreDetalhe) detalhesCriados.add(posicao);
  }
  anotarEndereco();
  mudar({
    caminho: destino.pathname,
    reserva,
    nova: false,
    erro: opcoes.erro ?? null,
    aviso: opcoes.aviso ?? null,
    foco: opcoes.foco ?? false,
  });
}

/**
 * Entrou outra conta (P130): `inicio` toma o lugar do endereço, e as entradas da anterior passam a levar ao início. Se a
 * pessoa já estava nele, não conta como navegação: o app ainda pode abrir a viagem dela sozinho.
 */
export const recomecar = (inicio: string, erro?: string) => comEnderecoCerto(() => recomecarJa(inicio, erro));

function recomecarJa(inicio: string, erro?: string) {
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
