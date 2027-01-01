// Peças compartilhadas entre as duas cascas (iPhone em `/`, computador em `/admin`).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icone, type NomeIcone } from './icones';
import { irPara } from './guarda';
import { navegar } from './rota';

/** Onde as telas mostram erro e aviso: um só lugar por vez, em camadas.tsx. */
export interface Mensagens {
  erro: (mensagem: string | null) => void;
  aviso: (mensagem: string | null) => void;
  /** Só para a lista de viagens. null: ela carregou, e o erro dela sai; o de outra ação fica. */
  erroDaLista: (mensagem: string | null) => void;
}

export const MensagensContext = createContext<Mensagens>({ erro: () => {}, aviso: () => {}, erroDaLista: () => {} });

export function useMensagens(): Mensagens {
  return useContext(MensagensContext);
}

/** O testid do elemento com o foco agora (para devolver o foco a ele depois). */
export function focoAtual(): string | null {
  const e = document.activeElement as HTMLElement | null;
  return e && e !== document.body ? (e.dataset.testid ?? null) : null;
}

export const seletorDe = (testid: string) => `[data-testid="${testid}"]`;

// ---- Foco que não se perde ----
// Durante uma ação, os botões ficam com `aria-disabled` (o clique é ignorado), e não com `disabled`: um botão
// desabilitado perde o foco, e quem usa o teclado volta ao começo da página. Quando algo que tinha o foco some
// da tela (a confirmação fechou, o convite foi cancelado), o componente que o tirou leva o foco, depois do
// desenho, ao destino que ele escolhe: o botão que abriu, o título, a página.

/** O foco caiu no corpo da página, ou num elemento que saiu da tela. */
export function focoPerdido(): boolean {
  const e = document.activeElement;
  return !e || e === document.body || e === document.documentElement || !e.isConnected;
}

/** Um destino: seletor (procurado dentro de `raiz`, e depois na página) ou elemento. */
export type DestinoDeFoco = string | RefObject<HTMLElement | null>;

function levarFoco(destinos: DestinoDeFoco[], raiz: HTMLElement | null) {
  for (const d of destinos) {
    const alvo =
      typeof d === 'string'
        ? (raiz?.querySelector<HTMLElement>(d) ?? document.querySelector<HTMLElement>(d))
        : d.current;
    if (!alvo?.isConnected) continue;
    // Sem levar a tela até ele: um título só para o leitor de tela; com o Roteiro à vista, a capa, a lista e a página; e a
    // lista de reservas do computador, que fica na rolagem em que estava.
    alvo.focus({ preventScroll: alvo.matches('.so-leitor, .capa *, .roteiro *, main:has(.capa), .lista-ao-lado *') });
    if (document.activeElement === alvo) return;
  }
}

/**
 * Foco explícito, por componente: `pedir(destinos)` leva o foco ao primeiro destino que existir, logo depois do
 * próximo desenho deste componente. Sem `sempre`, só age se o foco se perdeu: não tira quem já está num controle.
 */
export function useFoco(raiz?: RefObject<HTMLElement | null>) {
  const pendente = useRef<{ destinos: DestinoDeFoco[]; sempre: boolean } | null>(null);
  const [, redesenhar] = useState(0);
  useLayoutEffect(() => {
    const p = pendente.current;
    if (!p) return;
    pendente.current = null;
    if (p.sempre || focoPerdido()) levarFoco(p.destinos, raiz?.current ?? null);
  });
  return useCallback((destinos: DestinoDeFoco[], sempre = false) => {
    pendente.current = { destinos, sempre };
    redesenhar((n) => n + 1);
  }, []);
}

/**
 * A tela ainda está aberta? Uma resposta pode chegar depois de a pessoa sair dela: aí, nada de mensagem nem de
 * navegação. useLayoutEffect: a limpeza roda no mesmo commit que tira a tela. No useEffect ela vem depois do desenho,
 * e uma falha que chegasse nesse intervalo ainda mostrava mensagem (P114).
 */
export function useVivo() {
  const vivo = useRef(true);
  useLayoutEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  return vivo;
}

/** Hook que diz se a condição do CSS vale agora. */
function condicao(css: string) {
  const consulta = window.matchMedia(css);
  const assinar = (f: () => void) => {
    consulta.addEventListener('change', f);
    return () => consulta.removeEventListener('change', f);
  };
  return () => useSyncExternalStore(assinar, () => consulta.matches);
}
const larguraMinima = (minima: number) => condicao(`(min-width: ${minima}px)`);

/** O aparelho está no modo escuro. */
export const useEscuro = condicao('(prefers-color-scheme: dark)');

/** 900 px ou mais: a barra lateral do computador cabe ao lado da tela. */
export const useLargo = larguraMinima(900);

/** Menos de 600 px: a tela de um iPhone. */
const useMedio = larguraMinima(600);
export const useTelaDeIphone = () => !useMedio();

/** Uma escrita por vez: o duplo toque não repete a chamada (a trava vale antes de a tela redesenhar). */
export function useTrava(aoTerminar?: () => void) {
  const travada = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const vivo = useVivo();
  const terminar = useRef(aoTerminar);
  useEffect(() => {
    terminar.current = aoTerminar;
  });
  async function rodar(acao: () => Promise<void>): Promise<void> {
    if (travada.current) return;
    travada.current = true;
    setOcupado(true);
    try {
      await acao();
    } finally {
      travada.current = false;
      setOcupado(false);
      if (vivo.current) terminar.current?.();
    }
  }
  return { ocupado, rodar, vivo };
}

/**
 * Para a conferência que mostra uma mensagem ao sair de um campo: chame o que ela devolve no `onBlur`. Se a pessoa saiu
 * clicando, `conferir` só roda depois do clique: a mensagem empurra o que está embaixo, e o botão apertado sairia do
 * lugar antes de o clique terminar.
 */
export function useAoSairDoCampo(conferir: () => void) {
  const atual = useRef(conferir);
  const apertado = useRef(false);
  const pendente = useRef(false);
  useEffect(() => {
    atual.current = conferir;
  });
  useEffect(() => {
    const apertar = () => {
      apertado.current = true;
    };
    // O clique vem logo depois de soltar, antes do setTimeout.
    const soltar = () => {
      setTimeout(() => {
        apertado.current = false;
        if (!pendente.current) return;
        pendente.current = false;
        atual.current();
      });
    };
    window.addEventListener('pointerdown', apertar, true);
    window.addEventListener('pointerup', soltar, true);
    window.addEventListener('pointercancel', soltar, true);
    return () => {
      window.removeEventListener('pointerdown', apertar, true);
      window.removeEventListener('pointerup', soltar, true);
      window.removeEventListener('pointercancel', soltar, true);
    };
  }, []);
  return useCallback(() => {
    if (apertado.current) pendente.current = true;
    else atual.current();
  }, []);
}

interface PropsBotao extends ComponentProps<'button'> {
  /** `cheio`: a ação principal da tela; `suave`: as outras; `perigo`: a que apaga ou tira; `texto`: sem fundo; `linha`: linha de um bloco. */
  tipo?: 'linha' | 'cheio' | 'suave' | 'perigo' | 'perigo-cheio' | 'texto';
  /** Só da largura do texto, para ficar ao lado de outros. */
  curto?: boolean;
  icone?: NomeIcone;
  /** Durante uma ação: o botão continua com o foco, mas o toque não faz nada. */
  ocupado?: boolean;
  /** `type` do elemento. */
  envia?: boolean;
}

/**
 * Botão que, ocupado, fica com `aria-disabled` em vez de `disabled`: o toque é ignorado, e quem tem o foco continua
 * com ele. Os outros botões ocupados saem da ordem do Tab até a ação acabar, como um desabilitado: o teclado não para
 * num controle que ainda não responde. O `tabIndex` explícito faz o Safari dar o foco ao botão tocado; sem isso, uma
 * folha ou confirmação não saberia para onde devolvê-lo.
 */
export function Botao({
  tipo = 'cheio',
  curto = false,
  icone,
  ocupado = false,
  envia = false,
  onClick,
  className = '',
  children,
  ...resto
}: PropsBotao) {
  const el = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const b = el.current;
    if (!b) return;
    if (ocupado && document.activeElement !== b) b.tabIndex = -1;
    else if (!ocupado) b.tabIndex = 0;
  }, [ocupado]);
  return (
    <button
      {...resto}
      ref={el}
      type={envia ? 'submit' : 'button'}
      tabIndex={0}
      aria-disabled={ocupado || undefined}
      className={`${tipo === 'linha' ? 'linha' : `bt bt-${tipo} ${curto ? '' : 'bt-largo'}`} ${className}`}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        if (ocupado) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {icone && <Icone nome={icone} />}
      {children}
    </button>
  );
}

interface PropsBotaoIcone extends Omit<ComponentProps<'button'>, 'aria-label'> {
  rotulo: string;
}

/** Botão redondo, só com um ícone ou o avatar. */
export function BotaoRedondo({ rotulo, className = '', children, ...resto }: PropsBotaoIcone) {
  return (
    <button {...resto} type="button" tabIndex={0} aria-label={rotulo} className={`redondo ${className}`}>
      {children}
    </button>
  );
}

const CORES_AVATAR = 4;

/**
 * Quem é a pessoa, num círculo: a inicial do nome, com uma cor que não muda quando o nome muda. Peça única, usada em
 * todas as telas. É enfeite: o nome vem sempre escrito ao lado, ou no rótulo do botão.
 */
export function Avatar({ pessoa }: { pessoa: { id: string; nome: string } }) {
  let soma = 0;
  for (const c of pessoa.id) soma = (soma * 31 + c.codePointAt(0)!) % 997;
  const inicial = [...new Intl.Segmenter('pt-BR').segment(pessoa.nome.trim())][0]?.segment ?? '';
  return (
    <span aria-hidden="true" className={`avatar avatar-${soma % CORES_AVATAR}`}>
      {inicial.toLocaleUpperCase('pt-BR')}
    </span>
  );
}

interface LinkProps {
  para: string;
  children: ReactNode;
  className?: string;
  /** `page`: é a página aberta; `true`: é o item a que ela pertence. */
  atual?: 'page' | 'true';
  /** Toma o lugar da entrada atual do histórico, em vez de criar outra. */
  substituir?: boolean;
  /** Durante uma ação: o toque não navega. */
  ocupado?: boolean;
  /** O link está numa camada, que fecha junto com a navegação; a tela nova recebe o foco. */
  aoNavegar?: () => void;
  /** O link sai da tela com a navegação: a tela nova recebe o foco. */
  foco?: boolean;
  'data-testid'?: string;
}

/** Link interno: navega sem recarregar, e continua um link de verdade (teclado, abrir em outra aba). */
export function Link({
  para,
  children,
  className,
  atual,
  substituir,
  ocupado = false,
  aoNavegar,
  foco = aoNavegar !== undefined,
  ...resto
}: LinkProps) {
  function aoClicar(e: MouseEvent<HTMLAnchorElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (ocupado) return;
    irPara(para, () => {
      navegar(para, { substituir, foco });
      aoNavegar?.();
    });
  }
  return (
    <a
      href={para}
      onClick={aoClicar}
      aria-current={atual}
      aria-disabled={ocupado || undefined}
      className={className}
      data-testid={resto['data-testid']}
    >
      {children}
    </a>
  );
}

/** As repetições do Enter que acabou de agir não acionam o botão que receber o foco, até a tecla ser solta. */
function ignorarRepeticoes() {
  const aoApertar = (e: globalThis.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    if (!e.repeat) {
      parar();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const aoSoltar = (e: globalThis.KeyboardEvent) => {
    if (e.key === 'Enter') parar();
  };
  const parar = () => {
    window.removeEventListener('keydown', aoApertar, true);
    window.removeEventListener('keyup', aoSoltar, true);
  };
  window.addEventListener('keydown', aoApertar, true);
  window.addEventListener('keyup', aoSoltar, true);
}

/** Para o `aoTeclar` de um campo de texto: Enter faz `acao`, uma vez por toque. */
export const comEnter = (acao: () => void) => (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  // Sem isto, a mesma tecla apertaria o botão que recebe o foco (ex.: o de cancelar, numa pergunta).
  e.preventDefault();
  if (e.repeat) return;
  ignorarRepeticoes();
  acao();
};

/**
 * Para o `onKeyDownCapture` de uma seção: nos botões dela, a tecla Enter mantida conta uma vez. As repetições não acionam o
 * botão que recebe o foco quando uma folha abre ou fecha, nem se o toque começou fora da seção (ex.: em Descartar).
 */
export function enterUmaVezNosBotoes(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' || !(e.target instanceof HTMLButtonElement)) return;
  if (e.repeat) e.preventDefault();
  else ignorarRepeticoes();
}

interface CampoProps {
  rotulo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  testid: string;
  tipo?: 'text' | 'date';
  autoFocus?: boolean;
  aoTeclar?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** Outros atributos do campo (nome, dica, preenchimento automático). */
  extras?: ComponentProps<'input'>;
}

/** Mensagem embaixo do campo; o `id` vai no `aria-describedby` dele. Sem mensagem, nada. */
export function ErroDoCampo({ id, testid, mensagem }: { id: string; testid: string; mensagem: string | null }) {
  if (!mensagem) return null;
  return (
    <div className="notas-do-campo">
      <p id={id} role="alert" data-testid={testid} className="erro-do-campo">
        {mensagem}
      </p>
    </div>
  );
}

/** Campo de texto com o rótulo em cima. */
export function Campo({ rotulo, valor, aoMudar, testid, tipo = 'text', autoFocus, aoTeclar, extras }: CampoProps) {
  return (
    <label className="campo">
      <span>{rotulo}</span>
      <input
        autoComplete="off"
        {...extras}
        data-testid={testid}
        type={tipo}
        value={valor}
        autoFocus={autoFocus}
        onChange={(e) => aoMudar(e.target.value)}
        onKeyDown={aoTeclar}
      />
    </label>
  );
}
