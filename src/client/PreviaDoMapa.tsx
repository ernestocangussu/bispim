import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Enquadramento } from '../shared/capa';
import { textos } from '../shared/textos';
import { recorteDa, useTema } from './imagens-da-capa';
import type { Previa } from './mapa/mapa';

const t = textos.capa;
/** Quanto cada seta move, em parte da largura da prévia. */
const PASSO = 0.08;
const SETAS: Record<string, [x: number, y: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Medidas da capa em cada tela, em px: a do iPhone, com a letra padrão, e a do computador, se ela não está à vista. */
const NO_IPHONE = { largura: 393, altura: 374 };
const NO_COMPUTADOR = { largura: 640, altura: 288 };

function capaNaTela() {
  const medida = document.querySelector('.capa-cartao')?.getBoundingClientRect();
  return medida ? { largura: medida.width, altura: medida.height } : NO_COMPUTADOR;
}

interface Props {
  cidade: string;
  enquadramento: Enquadramento;
  /** Salvando: o mapa não se mexe. */
  travada: boolean;
  aoMover: (centro: { lat: number; lng: number }) => void;
  aoAproximar: () => void;
  aoAfastar: () => void;
  /** Um pedaço do mapa falhou, ou ele não terminou em 20 s. Para tentar de novo, monte outra prévia. */
  aoFalhar: () => void;
}

/** O mapa no tema do computador, com o recorte de cada tela. Arrastar ou as setas movem. */
export function PreviaDoMapa(props: Props) {
  const { cidade, enquadramento, travada, aoMover } = props;
  const tema = useTema();
  const [pronta, setPronta] = useState(false);
  const [computador] = useState(capaNaTela);
  const caixa = useRef<HTMLDivElement>(null);
  const previa = useRef<Previa>(null);
  const dedo = useRef<{ id: number; x: number; y: number } | null>(null);
  const atual = useRef({ enquadramento, aoFalhar: props.aoFalhar });
  useLayoutEffect(() => {
    atual.current = { enquadramento, aoFalhar: props.aoFalhar };
  });

  useEffect(() => {
    let ativo = true;
    const falhar = () => ativo && atual.current.aoFalhar();
    setPronta(false);
    // A biblioteca de mapas só é baixada aqui.
    import('./mapa/mapa')
      .then(({ abrirPrevia }) => {
        if (!ativo) return;
        previa.current = abrirPrevia(caixa.current!, atual.current.enquadramento, tema, (ok) =>
          ok ? setPronta(true) : falhar(),
        );
      })
      .catch(falhar);
    return () => {
      ativo = false;
      previa.current?.fechar();
      previa.current = null;
    };
  }, [tema]);

  useEffect(() => previa.current?.enquadrar(enquadramento), [enquadramento]);

  function mover(dx: number, dy: number) {
    if (travada || !previa.current) return;
    const centro = previa.current.mover(dx, dy);
    // flushSync: com o computador ocupado, o efeito acima atrasaria, e devolveria o mapa a um centro de movimentos atrás.
    flushSync(() => aoMover(centro));
  }

  function aoTeclar(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const seta = SETAS[e.key];
    const passo = e.currentTarget.clientWidth * PASSO;
    if (seta) mover(seta[0] * passo, seta[1] * passo);
    else if (e.key === '+' || e.key === '=') props.aoAproximar();
    else if (e.key === '-') props.aoAfastar();
    else return;
    e.preventDefault();
  }

  function aoArrastar(e: PointerEvent<HTMLDivElement>) {
    const d = dedo.current;
    if (d?.id !== e.pointerId) return;
    mover(d.x - e.clientX, d.y - e.clientY);
    dedo.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }

  const soltar = () => {
    dedo.current = null;
  };

  return (
    <div
      data-testid="previa-capa"
      role="application"
      aria-label={t.previa(cidade)}
      aria-busy={!pronta || undefined}
      tabIndex={0}
      className="previa-capa"
      onKeyDown={aoTeclar}
      onPointerDown={(e) => {
        if (e.button !== 0 || dedo.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dedo.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }}
      onPointerMove={aoArrastar}
      onPointerUp={soltar}
      onPointerCancel={soltar}
    >
      <div ref={caixa} className="previa-mapa" />
      <div aria-hidden="true" className="recorte" style={recorteDa(computador)}>
        <span>{t.noComputador}</span>
      </div>
      <div aria-hidden="true" className="recorte recorte-iphone" style={recorteDa(NO_IPHONE)}>
        <span>{t.noIphone}</span>
      </div>
    </div>
  );
}
