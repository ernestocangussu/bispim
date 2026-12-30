import { useEffect, useRef, useState, type RefObject } from 'react';
import { textos } from '../shared/textos';
import type { Viagem } from './api';
import { useImagemDaCapa, useTema } from './imagens-da-capa';
import praia from './capas/praia.webp';
import { hojeLocal, periodoPorExtenso } from './datas';
import { CreditoDoMapa } from './DialogoCapa';
import { contagem } from './roteiro';
import { partesDaContagem } from './textos-roteiro';
import { Avatar } from './ui';
import { useAgora } from './useAgora';

const tr = textos.roteiro;
const AVATARES_MAX = 4;

interface Props {
  conta: string;
  viagem: Viagem;
  /** A capa não é mais esta: a viagem precisa ser relida. */
  aoSumirCapa: () => void;
  /** O nome da viagem, que recebe o foco quando a tela abre ou um controle some. */
  titulo: RefObject<HTMLHeadingElement | null>;
}

const PRAIA = 'praia';

/** O mapa no tema do aparelho, ou a foto padrão. Enquanto o mapa não chega, nada: o fundo escuro mantém o texto legível. */
function Imagem({ conta, viagem: { id, capa }, aoSumirCapa }: Omit<Props, 'titulo'>) {
  const tema = useTema();
  const imagem = useImagemDaCapa(conta, id, capa ?? null, tema, aoSumirCapa);
  if (!capa) return <img src={praia} alt="" data-capa={PRAIA} data-tema={tema} />;
  return (
    imagem && <img src={imagem.endereco} alt="" data-capa={imagem.capa} data-tema={imagem.tema} className="capa-mapa" />
  );
}

/** A foto e, sobre ela, o nome, o período, a contagem e o grupo: igual no iPhone e no computador. */
function Miolo({ titulo, ...daImagem }: Props) {
  const v = daImagem.viagem;
  const hoje = hojeLocal(useAgora());
  const [antes, numero, depois] = partesDaContagem(contagem(v, hoje));
  const sobra = v.membros.length - AVATARES_MAX;
  return (
    <>
      <Imagem {...daImagem} />
      <div className="capa-texto">
        <h1 ref={titulo} data-testid="titulo-viagem" tabIndex={-1} className="serifa">
          {v.nome}
        </h1>
        <p>{periodoPorExtenso(v.dataInicio, v.dataFim)}</p>
        <div className="capa-pe">
          <p data-testid="contagem" className="contagem">
            {antes}
            {numero !== null && <b>{numero}</b>}
            {depois}
          </p>
          <div role="img" aria-label={tr.grupo(textos.viagens.quantasPessoas(v.membros.length))} className="avatares">
            {v.membros.slice(0, AVATARES_MAX).map((m) => (
              <Avatar key={m.id} pessoa={m} />
            ))}
            {sobra > 0 && <span className="avatar avatar-mais">{tr.mais(sobra)}</span>}
          </div>
        </div>
        {v.capa && (
          <p data-testid="credito-capa" className="capa-credito">
            <CreditoDoMapa />
          </p>
        )}
      </div>
    </>
  );
}

/** No computador, no alto da Visão geral: um cartão como os outros. */
export function CapaNoComputador({ larga, ...props }: Props & { larga: boolean }) {
  return (
    <header data-testid="capa-viagem" className={`capa-cartao ${larga ? 'geral-largo' : ''}`}>
      <Miolo {...props} />
    </header>
  );
}

/** Alto do Roteiro do iPhone, por baixo dos botões do topo. */
export function Capa(props: Props) {
  const el = useRef<HTMLElement>(null);
  // A foto já passou dos botões do topo: daí em diante, o que rola por baixo deles some atrás de um fundo.
  const [passou, setPassou] = useState(false);

  useEffect(() => {
    const capa = el.current!;
    const pagina = capa.closest('.k-page')!;
    const botoes = pagina.querySelector('.topo > *')!;
    const conferir = () => {
      const papel = parseFloat(getComputedStyle(capa, '::after').height);
      setPassou(capa.getBoundingClientRect().bottom - papel <= botoes.getBoundingClientRect().bottom);
    };
    conferir();
    pagina.addEventListener('scroll', conferir, { passive: true });
    return () => pagina.removeEventListener('scroll', conferir);
  }, []);

  return (
    <>
      {passou && <div className="veu" />}
      <header ref={el} data-testid="capa-viagem" className="capa">
        <Miolo {...props} />
      </header>
    </>
  );
}
