// O toque nas camadas: a folha com alça acompanha o dedo, e a tela de trás não rola. A regra está em arrasto.ts.
import { dedoNaPosicao, fechaAoSoltar, posicaoDaFolha } from './arrasto';

/** O dedo anda isto antes de a folha se mexer. */
const LIMIAR = 8;
/** A velocidade ao soltar vem deste último trecho do arrasto. */
const TRECHO_MS = 80;
/** Menos que isto no último trecho é o dedo parado, tremendo ao soltar. */
const TREMOR = 3;
/** Pouco mais que a transição de styles.css (0,25 s). O relógio, e não o fim da transição, encerra: ele sempre vem. */
const ANIMACAO_MS = 270;
/** Fechou, e a folha continua na página: ela volta, para a tela não ficar presa atrás de uma camada que não se vê. */
const AINDA_ABERTA_MS = 1000;

// A mesma largura em que styles.css troca a folha de baixo pela caixa no centro.
const caixaNoCentro = window.matchMedia('(min-width: 600px)');
const semMovimento = window.matchMedia('(prefers-reduced-motion: reduce)');

interface Opcoes {
  /** A camada é uma folha com alça? */
  alca: () => boolean;
  travada: () => boolean;
  /** O arrasto pediu para fechar. */
  aoPedir: () => void;
}

export interface Folha {
  /** Desce a folha e chama `depois`, uma vez só. Sem o que animar, chama já. */
  sair: (depois: () => void) => void;
  saindo: () => boolean;
  /** Já saindo, não espera o fim da animação. */
  apressar: () => void;
  /** Devolve a folha ao lugar. */
  voltar: () => void;
  desligar: () => void;
}

interface Toque {
  id: number;
  x: number;
  y: number;
  /** Conteúdo já rolado, no início do toque: nele, a folha não se mexe. */
  rolado: boolean;
  /** Há conteúdo a rolar para cima com o dedo. */
  temAbaixo: boolean;
  /** Campo com o foco: o dedo move o cursor. */
  emCampo: boolean;
  podeMover: boolean;
  /** Um movimento já ficou com o navegador. */
  liberou: boolean;
  /** O arrasto começou: onde o dedo estaria com a folha no lugar. */
  zero: number | null;
  /** Quanto a folha já estava abaixo do lugar quando o arrasto começou. */
  base: number;
  travada: boolean;
  trecho: { t: number; y: number }[];
}

function rolaveis(de: Element, ate: Element): Element[] {
  const lista: Element[] = [];
  for (let e: Element | null = de; e && e !== ate; e = e.parentElement) {
    if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) lista.push(e);
  }
  return lista;
}

/** Em px/ms, positiva para baixo. Se o dedo mudou de sentido no último trecho, vale o que andou desde então. */
function velocidadeAoSoltar(trecho: Toque['trecho'], t: number, y: number): number {
  const recente = trecho.filter((p) => t - p.t <= TRECHO_MS);
  const [alto, baixo] = [Math.min(...recente.map((p) => p.y)), Math.max(...recente.map((p) => p.y))];
  const virada = recente.findLast((p) => (p.y === alto || p.y === baixo) && Math.abs(y - p.y) >= TREMOR);
  return virada && t > virada.t ? (y - virada.y) / (t - virada.t) : 0;
}

const acharToque = (lista: TouchList, id: number) => [...lista].find((t) => t.identifier === id);

export function ligarFolha(d: HTMLDialogElement, opcoes: Opcoes): Folha {
  const caixa = d.querySelector<HTMLElement>(':scope > .camada-caixa')!;
  let toque: Toque | null = null;
  let relogio: number | undefined;
  let terminar: (() => void) | null = null;
  let soltarAlvo = () => {};

  const desceDoPe = () => opcoes.alca() && !caixaNoCentro.matches;
  const posicaoAtual = () => new DOMMatrixReadOnly(getComputedStyle(caixa).transform).m42;

  function mover(posicao: number, gesto: 'arrasta' | 'volta' | 'sai') {
    d.dataset.gesto = gesto;
    caixa.style.transform = `translateY(${posicao}px)`;
    d.style.setProperty('--escuro', String(1 - Math.min(Math.max(posicao / caixa.offsetHeight, 0), 1)));
  }

  function limpar() {
    delete d.dataset.gesto;
    caixa.style.transform = '';
    d.style.removeProperty('--escuro');
  }

  function voltar() {
    toque = null;
    terminar = null;
    window.clearTimeout(relogio);
    if (d.dataset.gesto === undefined) return;
    if (semMovimento.matches) limpar();
    else {
      mover(0, 'volta');
      relogio = window.setTimeout(limpar, ANIMACAO_MS);
    }
  }

  function sair(depois: () => void) {
    if (terminar) return;
    toque = null;
    window.clearTimeout(relogio);
    let acabou = false;
    terminar = () => {
      if (acabou) return;
      acabou = true;
      window.clearTimeout(relogio);
      relogio = window.setTimeout(voltar, AINDA_ABERTA_MS);
      depois();
    };
    if (!desceDoPe() || semMovimento.matches) terminar();
    else {
      // Um pixel a mais: a linha em volta da folha.
      mover(caixa.offsetHeight + 1, 'sai');
      relogio = window.setTimeout(terminar, ANIMACAO_MS);
    }
  }

  function aoTocar(e: TouchEvent) {
    const alvo = e.target as Element;
    // Uma camada aberta por cima (visor, confirmação) pode estar dentro desta na página: ela cuida dos toques dela.
    if (alvo.closest('dialog') !== d) return;
    if (e.touches.length > 1) {
      // Dois dedos antes de a folha se mexer é ampliar. Depois, o segundo não conta.
      if (toque?.zero == null) toque = null;
      return;
    }
    toque = null;
    // Com a página ampliada, um dedo só passeia por ela.
    if ((window.visualViewport?.scale ?? 1) > 1.01) return;
    const t = e.changedTouches[0]!;
    const lista = rolaveis(alvo, d);
    const rolado = lista.some((x) => x.scrollTop > 0);
    const campo = alvo.closest('input, textarea, select');
    const emCampo = campo !== null && campo === document.activeElement;
    toque = {
      id: t.identifier,
      x: t.clientX,
      y: t.clientY,
      rolado,
      temAbaixo: lista.some((x) => x.scrollTop + x.clientHeight < x.scrollHeight - 1),
      emCampo,
      podeMover: desceDoPe() && alvo !== d && !rolado && !emCampo && !terminar,
      liberou: false,
      zero: null,
      base: 0,
      travada: opcoes.travada(),
      trecho: [{ t: e.timeStamp, y: t.clientY }],
    };
    // Também no próprio alvo: se ele sair da página no meio do toque, o fim já não chega à folha.
    soltarAlvo();
    alvo.addEventListener('touchend', aoSoltar as EventListener, { passive: false });
    alvo.addEventListener('touchcancel', aoSoltar as EventListener);
    soltarAlvo = () => {
      alvo.removeEventListener('touchend', aoSoltar as EventListener);
      alvo.removeEventListener('touchcancel', aoSoltar as EventListener);
      soltarAlvo = () => {};
    };
  }

  // O iPhone decide no primeiro movimento: se ele não for barrado, a rolagem começa e não para mais.
  function aoMover(e: TouchEvent) {
    if (!toque) return;
    const t = acharToque(e.touches, toque.id);
    if (!t) return;
    toque.trecho = [...toque.trecho.filter((p) => e.timeStamp - p.t <= TRECHO_MS), { t: e.timeStamp, y: t.clientY }];
    const dx = t.clientX - toque.x;
    const dy = t.clientY - toque.y;
    if (toque.zero !== null) {
      e.preventDefault();
      arrastar(toque, t.clientY);
      return;
    }
    if (toque.liberou && !e.cancelable) {
      toque = null;
      return;
    }
    const vertical = Math.abs(dy) > Math.abs(dx);
    const conteudoRola = dy > 0 ? toque.rolado : dy < 0 ? toque.temAbaixo : toque.rolado || toque.temAbaixo;
    if (conteudoRola || (toque.emCampo && !vertical)) {
      toque.liberou = true;
      return;
    }
    e.preventDefault();
    if (!toque.podeMover || Math.max(Math.abs(dx), Math.abs(dy)) < LIMIAR) return;
    // Texto selecionado no conteúdo: o dedo estende a seleção.
    const selecao = window.getSelection();
    const selecionando = !!selecao && !selecao.isCollapsed && caixa.contains(selecao.anchorNode);
    if (!vertical || (selecionando && (e.target as Element).closest('.camada-corpo'))) {
      toque.podeMover = false;
      return;
    }
    window.clearTimeout(relogio);
    toque.base = dedoNaPosicao(posicaoAtual(), toque.travada);
    toque.zero = toque.y + Math.sign(dy) * LIMIAR - toque.base;
    arrastar(toque, t.clientY);
  }

  function arrastar(q: Toque, y: number) {
    mover(posicaoDaFolha(y - q.zero!, q.travada), 'arrasta');
  }

  function aoSoltar(e: TouchEvent) {
    const t = toque && acharToque(e.changedTouches, toque.id);
    if (!toque || !t) return;
    const q = toque;
    toque = null;
    soltarAlvo();
    if (q.zero === null) return;
    if (e.type === 'touchcancel') {
      voltar();
      return;
    }
    // O arrasto que começou num botão ou link não o aciona.
    e.preventDefault();
    const fecha = fechaAoSoltar({
      // Desde o toque, com o limiar.
      dy: t.clientY - q.y + q.base,
      velocidade: velocidadeAoSoltar(q.trecho, e.timeStamp, t.clientY),
      altura: caixa.offsetHeight,
      travada: opcoes.travada(),
    });
    if (fecha) opcoes.aoPedir();
    else voltar();
  }

  d.addEventListener('touchstart', aoTocar, { passive: true });
  d.addEventListener('touchmove', aoMover, { passive: false });
  d.addEventListener('touchend', aoSoltar, { passive: false });
  d.addEventListener('touchcancel', aoSoltar);

  return {
    sair,
    saindo: () => terminar !== null,
    apressar: () => terminar?.(),
    voltar,
    desligar: () => {
      window.clearTimeout(relogio);
      soltarAlvo();
      d.removeEventListener('touchstart', aoTocar);
      d.removeEventListener('touchmove', aoMover);
      d.removeEventListener('touchend', aoSoltar);
      d.removeEventListener('touchcancel', aoSoltar);
    },
  };
}
