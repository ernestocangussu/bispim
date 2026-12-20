import { useEffect, useRef, useState, type RefObject } from 'react';
import { textos } from '../shared/textos';
import type { Viagem } from './api';
import praia from './capas/praia.webp';
import { hojeLocal, periodoPorExtenso } from './datas';
import { contagem, type Contagem } from './roteiro';
import { Avatar } from './ui';
import { useAgora } from './useAgora';

const tr = textos.roteiro;
const AVATARES_MAX = 4;

function textoDaContagem(c: Contagem) {
  if (c.tipo === 'encerrada') return tr.encerrada;
  const [antes, numero, depois] = c.tipo === 'faltam' ? tr.faltam(c.dias) : tr.diaDeTotal(c.n, c.total);
  return (
    <>
      {antes}
      <b>{numero}</b>
      {depois}
    </>
  );
}

interface Props {
  viagem: Viagem;
  /** O nome da viagem, que recebe o foco quando a tela abre ou um controle some. */
  titulo: RefObject<HTMLHeadingElement | null>;
}

/** Alto do Roteiro: a foto, por baixo dos botões do topo, com o nome, o período, a contagem e o grupo. */
export function Capa({ viagem: v, titulo }: Props) {
  const el = useRef<HTMLElement>(null);
  const hoje = hojeLocal(useAgora());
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

  const sobra = v.membros.length - AVATARES_MAX;
  return (
    <>
      {passou && <div className="veu" />}
      <header ref={el} data-testid="capa-viagem" className="capa">
        <img src={praia} alt="" />
        <div className="capa-texto">
          <h1 ref={titulo} data-testid="titulo-viagem" tabIndex={-1} className="serifa">
            {v.nome}
          </h1>
          <p>{periodoPorExtenso(v.dataInicio, v.dataFim)}</p>
          <div className="capa-pe">
            <p data-testid="contagem" className="contagem">
              {textoDaContagem(contagem(v, hoje))}
            </p>
            <div role="img" aria-label={tr.grupo(textos.viagens.quantasPessoas(v.membros.length))} className="avatares">
              {v.membros.slice(0, AVATARES_MAX).map((m) => (
                <Avatar key={m.id} pessoa={m} />
              ))}
              {sobra > 0 && <span className="avatar avatar-mais">{tr.mais(sobra)}</span>}
            </div>
          </div>
        </div>
      </header>
    </>
  );
}
