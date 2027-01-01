// O que foi digitado num formulário e ainda não foi salvo não some sem perguntar (F16, PR 3b). Cada formulário aberto se
// registra aqui; a pergunta é uma só para todos, e quem a mostra é PerguntaDeDescarte.tsx.
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { sinalDaSessao } from './api';
import { criarPiso, interpretar, navegar, vigiarVolta, type Rota } from './rota';

/**
 * `salvando`: sair não pergunta, porque o salvamento termina sozinho (F10, C48). `resolvido`: salvo ou descartado, com o
 * formulário ainda na tela por um instante.
 */
export type FaseDoTexto = 'aberto' | 'salvando' | 'resolvido';

export interface TextoAberto {
  /** Qual formulário é (ex.: `reserva`). */
  parte: string;
  /** Como a pergunta o chama: "na reserva nova". */
  onde: string;
  /** Ref, e não valor: uma volta pode chegar antes de a tela redesenhar. */
  fase: RefObject<FaseDoTexto>;
  /** O formulário continua montado nesta rota: ir até ela não perde nada. */
  continuaEm: (destino: Rota) => boolean;
  /** Fica no painel do detalhe da reserva: fechar o painel o perde, mesmo sem trocar de tela. */
  noPainel?: boolean;
  /** Fecha o formulário sem perguntar. */
  descartar: () => void;
}

interface Registrado extends TextoAberto {
  /** Função, e não valor: uma data pela metade não avisa a tela, e só o campo sabe dela. */
  alterado: () => boolean;
  /** Leva o foco ao campo em que a pessoa estava. */
  focar: () => void;
}

interface Pergunta {
  textos: RefObject<Registrado>[];
  /** Os nomes de quando a pergunta apareceu. */
  onde: string[];
  aoDescartar: () => void;
  /** Antes de o foco voltar ao campo: leva à seção do formulário, se ela não está à vista. */
  aoContinuar?: () => void;
  /** Sair da conta com arquivos ainda por enviar. */
  comEnvios?: boolean;
}

const abertos = new Set<RefObject<Registrado>>();
let pergunta: Pergunta | null = null;
const ouvintes = new Set<() => void>();

function mostrar(nova: Pergunta | null) {
  pergunta = nova;
  ouvintes.forEach((f) => f());
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

export const usePergunta = () => useSyncExternalStore(assinar, () => pergunta);

const emRisco = (t: RefObject<Registrado>) => t.current.fase.current === 'aberto' && t.current.alterado();

/** Fechar o formulário `parte` agora perderia algum texto? */
export const temTextoNaoSalvo = (parte: string) => [...abertos].some((t) => t.current.parte === parte && emRisco(t));

/** Onde está cada texto que se perderia agora, como a pergunta o chama. */
export const textosNaoSalvos = (): string[] => [...abertos].filter(emRisco).map((t) => t.current.onde);

/** Roda `acao` já ou, se algum destes textos se perderia, só depois de "Descartar". */
function perguntarAntes(textos: RefObject<Registrado>[], acao: () => void, aoContinuar?: () => void) {
  const perdidos = textos.filter(emRisco);
  if (perdidos.length === 0) acao();
  else if (!pergunta) {
    mostrar({ textos: perdidos, onde: perdidos.map((t) => t.current.onde), aoDescartar: acao, aoContinuar });
  }
}

/** Uma ação que tira o texto do formulário `parte` (fechar, abrir outro no lugar) ou, sem `parte`, de todos (Sair). */
export const antesDeDescartar = (acao: () => void, parte?: string) =>
  perguntarAntes(
    [...abertos].filter((t) => parte === undefined || t.current.parte === parte),
    acao,
  );

/** Sair da conta. Com texto não salvo e arquivos por enviar (`faltam`), a pergunta é uma só. */
export function antesDeSair(acao: () => void, faltam: number) {
  if (faltam === 0) {
    antesDeDescartar(acao);
    return;
  }
  if (pergunta) return;
  const textos = [...abertos].filter(emRisco);
  const nova: Pergunta = { textos, onde: textos.map((t) => t.current.onde), aoDescartar: acao, comEnvios: true };
  mostrar(nova);
  // A sessão acabou antes da resposta: a pergunta não fica para quem entrar.
  const fechar = () => {
    if (pergunta === nova) mostrar(null);
  };
  sinalDaSessao().addEventListener('abort', fechar, { once: true });
}

/** A pessoa pediu para ir a `endereco`. O que o app faz sozinho usa `navegar`, que nunca pergunta. */
export function irPara(endereco: string, acao: () => void = () => navegar(endereco)) {
  const destino = interpretar(new URL(endereco, window.location.href).pathname);
  perguntarAntes(
    [...abertos].filter((t) => !t.current.continuaEm(destino)),
    acao,
  );
}

const descartar = (textos: RefObject<Registrado>[]) => textos.forEach((t) => t.current.descartar());

/** De outra seção, abre algo no lugar do formulário `parte`. "Descartar" o fecha antes; `aoContinuar` leva até ele. */
export function abrirNoLugar(parte: string, acao: () => void, aoContinuar: () => void) {
  const perdidos = [...abertos].filter((t) => t.current.parte === parte && emRisco(t));
  perguntarAntes(
    perdidos,
    () => {
      flushSync(() => descartar(perdidos));
      acao();
    },
    aoContinuar,
  );
}

vigiarVolta({
  temTexto: () => [...abertos].some(emRisco),
  segurar: (destino, { mesmoCaminho, soDetalhe }, seguir) => {
    // O mesmo caminho é a cópia da primeira entrada, ou um `#`: a volta seguinte já sairia da página.
    // Abrir ou fechar só o detalhe da reserva não tira da tela o que está fora do painel dele.
    const sePerde = ({ noPainel, continuaEm }: TextoAberto) =>
      soDetalhe ? noPainel === true : mesmoCaminho || !continuaEm(destino);
    const perdidos = [...abertos].filter((t) => emRisco(t) && sePerde(t.current));
    if (perdidos.length === 0) return false;
    perguntarAntes(perdidos, () => {
      // Antes de sair: a volta pode deixar a página, ou não ter para onde ir.
      flushSync(() => descartar(perdidos));
      seguir();
    });
    return true;
  },
});

// ---- Respostas à pergunta ----

const ouvintesDeContinuar = new Set<() => void>();

/** `f` fecha o que está por cima do formulário (a folha da conta, a barra lateral), para a pessoa voltar a ele. */
export function aoContinuarEditando(f: () => void): () => void {
  ouvintesDeContinuar.add(f);
  return () => {
    ouvintesDeContinuar.delete(f);
  };
}

/** flushSync: ao fechar, cada camada devolve o foco a quem a abriu. O do campo vem depois. */
export function continuarEditando() {
  const p = pergunta;
  if (!p) return;
  flushSync(() => {
    mostrar(null);
    // Só com arquivos por enviar, não há formulário a que voltar.
    if (p.textos.length > 0) ouvintesDeContinuar.forEach((f) => f());
  });
  if (p.aoContinuar) flushSync(p.aoContinuar);
  // Com mais de um, vale o que está à vista: num campo de uma seção escondida, o foco não entra.
  p.textos.forEach((t) => t.current.focar());
}

/** O texto só sai com a ação: se ela falhar (ex.: Sair sem internet), ele continua no formulário. */
export function confirmarDescarte() {
  const p = pergunta;
  if (!p) return;
  flushSync(() => mostrar(null));
  p.aoDescartar();
}

// ---- Registro ----

// Tocar num telefone não sai da página, mas o Chrome pergunta como se saísse (P396). Só a pergunta desse toque é calada: a
// marca vale para uma, e some logo depois.
let ligando = false;
function aoTocar(e: MouseEvent) {
  if (e.defaultPrevented || !(e.target as Element).closest?.('a[href^="tel:"]')) return;
  ligando = true;
  setTimeout(() => (ligando = false));
}

// Recarregar, fechar a aba, ou várias voltas seguidas que passem da primeira entrada do app antes de ele poder desfazê-las:
// aí só o navegador consegue perguntar. Durante o salvamento também: a página levaria o pedido junto.
function aoDescarregar(e: BeforeUnloadEvent) {
  if (ligando) {
    ligando = false;
    return;
  }
  const comTexto = [...abertos].some((t) => t.current.fase.current !== 'resolvido' && t.current.alterado());
  if (!comTexto && !enviando) return;
  e.preventDefault();
  e.returnValue = true;
}

let enviando = false;
let vigiandoAba = false;

/** O navegador só pergunta ao fechar a aba enquanto há algo a perder: um formulário aberto ou um envio. */
function vigiarAba() {
  const precisa = abertos.size > 0 || enviando;
  if (precisa === vigiandoAba) return;
  vigiandoAba = precisa;
  if (precisa) {
    window.addEventListener('beforeunload', aoDescarregar);
    window.addEventListener('click', aoTocar);
  } else {
    window.removeEventListener('beforeunload', aoDescarregar);
    window.removeEventListener('click', aoTocar);
  }
}

/** Com arquivos sendo enviados, fechar a aba também pergunta. */
export function perguntarAoFecharAba(sim: boolean) {
  enviando = sim;
  vigiarAba();
}

const CAMPOS = 'input, select, textarea';

/** Uma data ou hora digitada pela metade: o valor do campo é vazio, e o que a pessoa digitou está à vista. */
const pelaMetade = (form: HTMLElement | null) =>
  [...(form?.querySelectorAll('input') ?? [])].some((campo) => campo.validity.badInput);

/**
 * A fase de um formulário que se salva com a trava da tela em volta (`ocupado`). `comecar`: chame ao enviar. `salvando`: os
 * campos não aceitam digitação. Se a ação terminar com o formulário ainda aberto, o texto volta a ser só da tela.
 */
export function useFaseDoTexto(ocupado: boolean) {
  const fase = useRef<FaseDoTexto>('aberto');
  const [salvando, setSalvando] = useState(false);
  useLayoutEffect(() => {
    if (ocupado) return;
    if (fase.current === 'salvando') fase.current = 'aberto';
    setSalvando(false);
  }, [ocupado]);
  function comecar() {
    fase.current = 'salvando';
    setSalvando(true);
  }
  return { fase, salvando, comecar };
}

/**
 * Registra o formulário enquanto ele está na tela. `form`: onde estão os campos; `salvando`: a `fase`, para redesenhar.
 * Devolve se há algo diferente de quando ele abriu, na hora em que se pergunta.
 */
export function useTextoAberto(
  texto: TextoAberto & { alterado: boolean },
  form: RefObject<HTMLElement | null>,
  salvando: boolean,
): () => boolean {
  const campo = useRef<HTMLElement | null>(null);
  const alterado = () => texto.alterado || pelaMetade(form.current);
  const atual = useRef<Registrado>({ ...texto, alterado, focar: () => campo.current?.focus() });
  useLayoutEffect(() => {
    atual.current = { ...texto, alterado, focar: atual.current.focar };
  });
  useLayoutEffect(() => {
    const raiz = form.current;
    const aoFocar = (e: FocusEvent) => {
      if ((e.target as Element).matches(CAMPOS)) campo.current = e.target as HTMLElement;
    };
    raiz?.addEventListener('focusin', aoFocar);
    // A data pela metade não dispara `input` nem redesenha: a tecla é o que chega.
    const aoTeclar = () => {
      if (emRisco(atual)) criarPiso();
    };
    raiz?.addEventListener('keyup', aoTeclar);
    // O foco inicial chega antes deste registro.
    if (raiz?.contains(document.activeElement) && document.activeElement?.matches(CAMPOS)) {
      campo.current = document.activeElement as HTMLElement;
    }
    abertos.add(atual);
    vigiarAba();
    return () => {
      raiz?.removeEventListener('focusin', aoFocar);
      raiz?.removeEventListener('keyup', aoTeclar);
      abertos.delete(atual);
      vigiarAba();
      // O formulário saiu por outro motivo (ex.: a sessão venceu): não há mais o que perguntar.
      if (!pergunta?.comEnvios && pergunta?.textos.every((t) => !abertos.has(t))) mostrar(null);
    };
  }, [form]);
  const emPerigo = texto.alterado && !salvando;
  useLayoutEffect(() => {
    if (emPerigo) criarPiso();
  }, [emPerigo]);
  return alterado;
}
