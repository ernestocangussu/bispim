// Peças compartilhadas entre as duas cascas (iPhone em `/`, computador em `/admin`).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Button, ListInput } from 'konsta/react';
import { textos } from '../shared/textos';
import { navegar } from './rota';

/** Onde as telas mostram erro e aviso: um só lugar, em App.tsx. */
export interface Mensagens {
  erro: (mensagem: string | null) => void;
  aviso: (mensagem: string | null) => void;
}

export const MensagensContext = createContext<Mensagens>({ erro: () => {}, aviso: () => {} });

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
    alvo.focus();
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

/** Uma escrita por vez: o duplo toque não repete a chamada (a trava vale antes de a tela redesenhar). */
export function useTrava(aoTerminar?: () => void) {
  const travada = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  // A ação pode terminar depois de a pessoa sair da tela: aí, nada de mensagem nem de navegação.
  const vivo = useRef(true);
  // useLayoutEffect: a limpeza roda no mesmo commit que tira a tela. No useEffect ela vem depois do desenho, e uma
  // falha que chegasse nesse intervalo ainda mostrava mensagem (P114).
  useLayoutEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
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

type PropsBotao = ComponentProps<typeof Button> & {
  /** Durante uma ação: o botão continua com o foco, mas o toque não faz nada. */
  ocupado?: boolean;
};

/**
 * Botão do Konsta que, ocupado, fica com `aria-disabled` em vez de `disabled`: o toque é ignorado, e quem tem o
 * foco continua com ele. Os outros botões ocupados saem da ordem do Tab até a ação acabar, como um desabilitado:
 * o teclado não para num controle que ainda não responde.
 */
export function Botao({ ocupado = false, onClick, className, ...resto }: PropsBotao) {
  const el = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const b = el.current;
    if (!b) return;
    if (ocupado && document.activeElement !== b) b.tabIndex = -1;
    else if (!ocupado) b.tabIndex = 0;
  }, [ocupado]);
  return (
    <Button
      {...resto}
      ref={el}
      aria-disabled={ocupado || undefined}
      className={`${className ?? ''} ${ocupado ? 'opacity-50' : ''}`}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        if (ocupado) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    />
  );
}

interface LinkProps {
  para: string;
  children: ReactNode;
  className?: string;
  selecionado?: boolean;
  'data-testid'?: string;
}

/** Link interno: navega sem recarregar, e continua um link de verdade (teclado, abrir em outra aba). */
export function Link({ para, children, className, selecionado, ...resto }: LinkProps) {
  function aoClicar(e: MouseEvent<HTMLAnchorElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navegar(para);
  }
  return (
    <a
      href={para}
      onClick={aoClicar}
      aria-current={selecionado ? 'page' : undefined}
      className={className}
      data-testid={resto['data-testid']}
    >
      {children}
    </a>
  );
}

interface ConfirmacaoProps {
  titulo: string;
  texto: string;
  /** Informação ou botão extra entre o texto e os botões. */
  extra?: ReactNode;
  rotulo: string;
  ocupado: boolean;
  aoConfirmar: () => void;
  aoCancelar: () => void;
}

/** Confirmação na própria tela: diz o que acontece. O foco vai para ela; Esc cancela. */
export function Confirmacao({ titulo, texto, extra, rotulo, ocupado, aoConfirmar, aoCancelar }: ConfirmacaoProps) {
  const raiz = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    raiz.current?.focus();
  }, []);
  return (
    <div
      ref={raiz}
      tabIndex={-1}
      role="group"
      data-testid="confirmacao"
      aria-label={titulo}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !ocupado) aoCancelar();
      }}
      className="space-y-3 rounded-xl border-2 border-red-300 bg-white p-4 outline-none"
    >
      <p className="font-semibold break-words">{titulo}</p>
      <p className="text-base break-words">{texto}</p>
      {extra}
      <Botao large rounded data-testid="confirmar" ocupado={ocupado} onClick={aoConfirmar}>
        {rotulo}
      </Botao>
      <Botao large rounded tonal data-testid="cancelar" ocupado={ocupado} onClick={aoCancelar}>
        {textos.botoes.cancelar}
      </Botao>
    </div>
  );
}

interface CampoProps {
  rotulo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  testid: string;
  tipo?: 'text' | 'date';
  autoFocus?: boolean;
  aoTeclar?: (tecla: string) => void;
}

/** Campo de texto no estilo da lista do Konsta. Vai dentro de um `List`. */
export function Campo({ rotulo, valor, aoMudar, testid, tipo = 'text', autoFocus, aoTeclar }: CampoProps) {
  return (
    <ListInput
      label={rotulo}
      input={
        <input
          data-testid={testid}
          type={tipo}
          value={valor}
          autoFocus={autoFocus}
          aria-label={rotulo}
          autoComplete="off"
          onChange={(e) => aoMudar(e.target.value)}
          onKeyDown={(e) => aoTeclar?.(e.key)}
          className="block w-full min-h-11 bg-transparent text-[17px]"
        />
      }
    />
  );
}
