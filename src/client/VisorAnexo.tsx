import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { textos } from '../shared/textos';
import { Camada } from './camadas';
import { Icone } from './icones';
import { soltarCanvas, type DocumentoPdf, type MedidaDaPagina, type PaginaDesenhada } from './leitorPdf';
import { BotaoRedondo, useMensagens, useTrava } from './ui';

const ta = textos.reservas.anexos;

/**
 * Um anexo pronto para aparecer. Quem abriu chama `fechar` ao tirá-lo da tela. `arquivo`: os bytes abertos, com o nome e o
 * tipo do anexo, prontos para o menu de compartilhar.
 */
export type ConteudoDoVisor = { nome: string; arquivo: File; fechar: () => void } & (
  { tipo: 'imagem'; imagem: HTMLImageElement } | { tipo: 'pdf'; documento: DocumentoPdf }
);

/** A imagem já decodificada, e não outra com o mesmo endereço: aparece de uma vez. */
function Imagem({ imagem }: { imagem: HTMLImageElement }) {
  const lugar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    lugar.current!.replaceChildren(imagem);
  }, [imagem]);
  return <div ref={lugar} className="visor-imagem" />;
}

interface PaginaProps {
  documento: DocumentoPdf;
  n: number;
  medida: MedidaDaPagina;
  /** Largura na tela, em pixels de CSS. */
  largura: number;
}

/**
 * Embaixo de uma página a que faltou uma parte. Entra e sai com a pessoa lendo: se a página já passou da metade da tela,
 * a rolagem acompanha a altura do aviso, e o que vem depois não sai do lugar. O Safari não faz isso sozinho.
 */
function AvisoIncompleta() {
  const aviso = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = aviso.current!;
    const corpo = el.closest('.camada-corpo')!;
    const acompanhar = (sentido: 1 | -1) => {
      const { top, height } = el.getBoundingClientRect();
      const tela = corpo.getBoundingClientRect();
      if (top < tela.top + tela.height / 2) corpo.scrollTop += sentido * Math.round(height);
    };
    acompanhar(1);
    // O React roda isto antes de tirar o aviso da tela.
    return () => acompanhar(-1);
  }, []);
  return (
    <p ref={aviso} className="visor-aviso" data-testid="pagina-incompleta">
      {ta.paginaIncompleta}
    </p>
  );
}

/** Guarda o lugar da página; o desenho só existe com ela perto da tela. */
function Pagina({ documento, n, medida, largura }: PaginaProps) {
  const lugar = useRef<HTMLDivElement>(null);
  const [perto, setPerto] = useState(n === 1);
  const [estado, setEstado] = useState<'inteira' | 'incompleta' | 'falhou'>('inteira');

  useEffect(() => {
    const el = lugar.current!;
    // Uma tela para cima e uma para baixo.
    const observador = new IntersectionObserver((vistos) => setPerto(vistos.at(-1)!.isIntersecting), {
      root: el.closest('.camada-corpo'),
      rootMargin: '100% 0px',
    });
    observador.observe(el);
    return () => observador.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!perto || largura === 0) return;
    const el = lugar.current!;
    const controle = new AbortController();
    let atual: HTMLCanvasElement | null = null;
    const mostrar = ({ canvas, incompleta }: PaginaDesenhada) => {
      if (atual) soltarCanvas(atual);
      atual = canvas;
      el.prepend(canvas);
      // O aviso de antes fica até a resposta, para não sair e voltar. Fora de vista ou redesenhada, ela não vale mais.
      setEstado((antes) => (antes === 'falhou' ? 'inteira' : antes));
      void incompleta.then((falta) => {
        if (!controle.signal.aborted) setEstado(falta ? 'incompleta' : 'inteira');
      });
    };
    const pronta = n === 1 ? documento.tomarPrimeira() : null;
    if (pronta) mostrar(pronta);
    else
      documento.desenhar(n, largura, controle.signal).then(
        (desenhada) => {
          if (controle.signal.aborted) soltarCanvas(desenhada.canvas);
          else mostrar(desenhada);
        },
        () => {
          if (!controle.signal.aborted) setEstado('falhou');
        },
      );
    return () => {
      controle.abort();
      if (atual) soltarCanvas(atual);
    };
  }, [perto, documento, n, largura]);

  return (
    <div className="visor-folha">
      <div
        ref={lugar}
        role="img"
        aria-label={ta.pagina(n, documento.medidas.length)}
        data-testid={`pagina-pdf-${n}`}
        className="visor-pagina"
        // Pelo React, o estilo vai por script, o que a política de segurança aceita.
        style={{ aspectRatio: `${medida.largura} / ${medida.altura}` }}
      >
        {estado === 'falhou' &&
          (n === 1 ? <p>{ta.paginaNaoAbriu}</p> : <p data-testid="pagina-sem-imagem">{ta.paginaSemImagem}</p>)}
      </div>
      {estado === 'incompleta' && <AvisoIncompleta />}
    </div>
  );
}

function Paginas({ documento }: { documento: DocumentoPdf }) {
  const lista = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(0);
  useLayoutEffect(() => {
    const el = lista.current!;
    const medir = () => setLargura(el.clientWidth);
    // Ao abrir, a Camada ainda não mostrou o visor, e a largura só existe na primeira chamada, antes de o navegador
    // pintar. flushSync: a primeira página entra nesse mesmo quadro. Depois, é o iPhone que girou.
    const observador = new ResizeObserver(() => flushSync(medir));
    observador.observe(el);
    return () => observador.disconnect();
  }, []);
  return (
    <div ref={lista} className="visor-paginas">
      {documento.medidas.map((medida, i) => (
        <Pagina key={i} documento={documento} n={i + 1} medida={medida} largura={largura} />
      ))}
    </div>
  );
}

/** O aparelho abre o menu de compartilhar com este arquivo? */
const aceita = (arquivo: File) =>
  typeof navigator.share === 'function' &&
  typeof navigator.canShare === 'function' &&
  navigator.canShare({ files: [arquivo] });

/** Mostra um anexo na tela toda, por cima do detalhe da reserva. */
export function VisorAnexo({ conteudo, aoFechar }: { conteudo: ConteudoDoVisor; aoFechar: () => void }) {
  const { erro } = useMensagens();
  // Um segundo toque com o menu aberto não faz nada.
  const { rodar, vivo } = useTrava();
  const { arquivo } = conteudo;
  const podeCompartilhar = useMemo(() => aceita(arquivo), [arquivo]);
  const falhou = useRef(false);

  // O menu precisa abrir direto no toque, sem esperar nada antes: é a regra do iPhone.
  function compartilhar() {
    void rodar(async () => {
      falhou.current = false;
      erro(null);
      try {
        await navigator.share({ files: [arquivo] });
      } catch (e) {
        if (!vivo.current || (e instanceof Error && e.name === 'AbortError')) return;
        falhou.current = true;
        erro(textos.erros.naoCompartilhouAnexo);
      }
    });
  }

  function fechar() {
    // O erro é deste arquivo: não fica na tela de baixo.
    if (falhou.current) erro(null);
    aoFechar();
  }

  return (
    <Camada
      tipo="visor"
      titulo={conteudo.nome}
      testid="visor-anexo"
      testidFechar="fechar-visor"
      foraFecha={false}
      aoFechar={fechar}
      acao={
        podeCompartilhar && (
          <BotaoRedondo rotulo={ta.compartilhar} data-testid="compartilhar-anexo" onClick={compartilhar}>
            <Icone nome="share-ios" />
          </BotaoRedondo>
        )
      }
    >
      {conteudo.tipo === 'imagem' ? <Imagem imagem={conteudo.imagem} /> : <Paginas documento={conteudo.documento} />}
    </Camada>
  );
}
