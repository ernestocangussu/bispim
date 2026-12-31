import { Fragment, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { diasEntre } from '../shared/reserva';
import { textos } from '../shared/textos';
import type { Lugar, OrdemDaViagem, Reserva } from './api';
import { CreditoOsm } from './CreditoOsm';
import { diaCurto, hojeLocal, semanaCurta, tempoAte } from './datas';
import { nomeNaReserva, trajetoDe } from './DetalheReserva';
import { horarioDaReserva } from './horarioReserva';
import { Icone, IconeDoTipo } from './icones';
import { LinhaDoTrecho } from './LinhaDoTrecho';
import { horarioDoLugar } from './lugares';
import { LinhaDoLugar } from './LugaresNoIphone';
import { abrirReserva } from './rota';
import { aSeguir, diasDoRoteiro, idDoItem, ordenarDia, type DiaDoRoteiro, type ItemDoDia } from './roteiro';
import { textoDaHospedagem, tituloDoDiaPorExtenso } from './textos-roteiro';
import { trechosAPedir, trechosNaTela, type TrechoNaTela } from './trechos';
import { Botao, useMensagens } from './ui';
import { useAgora } from './useAgora';
import { usePedirTempos, type Tempos } from './useTempos';

const tr = textos.roteiro;
const tres = textos.reservas;

const paraQuem = (r: Reserva) => (r.pessoas.length > 0 ? tres.para(r.pessoas.map(nomeNaReserva).join(', ')) : null);

/** O dia tocado na faixa e a rolagem em que ele ficou: vale até a pessoa rolar. */
type Tocado = { dia: string; y: number } | null;

/** O que a aba guarda enquanto a pessoa está na viagem, mesmo com outra aba à vista. */
export interface MemoriaDoRoteiro {
  anterioresAbertos: boolean;
  abrirAnteriores: () => void;
  tocado: RefObject<Tocado>;
}

// ---- Faixa de dias ----

interface PropsFaixa {
  dias: DiaDoRoteiro[];
  /** O primeiro dia da lista na tela: hoje, com os anteriores fechados. */
  primeiro: string;
  lista: RefObject<HTMLElement | null>;
  tocado: RefObject<Tocado>;
  /** Põe o dia na tela, se ele está entre os anteriores. */
  aoEscolher: (dia: string) => void;
}

const rotuloNaFaixa = ({ reservas, lugares }: DiaDoRoteiro) =>
  reservas.length === 0
    ? lugares.length === 0
      ? tr.semReservas
      : tr.comLugares
    : lugares.length === 0
      ? tr.comReservas
      : tr.comReservasELugares;

/** Um botão por dia. Guarda o dia à vista só aqui: rolar não redesenha a lista. */
function Faixa({ dias, primeiro, lista, tocado, aoEscolher }: PropsFaixa) {
  const { erro, aviso } = useMensagens();
  const el = useRef<HTMLElement>(null);
  const [aVista, setAVista] = useState(primeiro);

  const secaoDe = (dia: string) => lista.current?.querySelector<HTMLElement>(`[data-dia="${dia}"]`);

  /** O último dia que chegou ao alto da lista, logo abaixo da faixa. */
  const conferir = useRef(() => {});
  useEffect(() => {
    conferir.current = () => {
      if (tocado.current && secaoDe(tocado.current.dia)) {
        setAVista(tocado.current.dia);
        return;
      }
      const secoes = [...lista.current!.querySelectorAll<HTMLElement>('[data-dia]')];
      const pagina = el.current!.closest('.k-page')!;
      // Onde um dia tocado na faixa para. As medidas da tela podem ter fração de pixel.
      const alto =
        pagina.getBoundingClientRect().top +
        parseFloat(getComputedStyle(pagina).scrollPaddingTop) +
        parseFloat(getComputedStyle(secoes[0]!).scrollMarginTop);
      let dia = primeiro;
      for (const s of secoes) {
        if (s.getBoundingClientRect().top > alto + 4) break;
        dia = s.dataset.dia!;
      }
      setAVista(dia);
    };
    // Depois de cada desenho, e não só ao rolar: os dias na tela podem ter mudado.
    conferir.current();
  });

  useEffect(() => {
    const pagina = el.current!.closest('.k-page')!;
    const aoRolar = () => {
      if (tocado.current && Math.abs(pagina.scrollTop - tocado.current.y) > 1) tocado.current = null;
      conferir.current();
    };
    pagina.addEventListener('scroll', aoRolar, { passive: true });
    return () => pagina.removeEventListener('scroll', aoRolar);
  }, [tocado]);

  // O dia à vista fica no meio da faixa.
  useLayoutEffect(() => {
    const faixa = el.current!;
    const botao = faixa.querySelector<HTMLElement>('[aria-current]');
    if (botao) faixa.scrollLeft = botao.offsetLeft + botao.offsetWidth / 2 - faixa.clientWidth / 2;
  }, [aVista]);

  function irPara(dia: string) {
    // Uma mensagem de antes cobriria o título do dia.
    erro(null);
    aviso(null);
    aoEscolher(dia);
    const pagina = el.current!.closest('.k-page')!;
    secaoDe(dia)?.scrollIntoView({ block: 'start' });
    tocado.current = { dia, y: pagina.scrollTop };
    setAVista(dia);
  }

  return (
    <nav ref={el} aria-label={tr.faixa} className="faixa">
      {dias.map((d) => {
        const { dia, reservas, lugares } = d;
        return (
          <button
            key={dia}
            type="button"
            tabIndex={0}
            data-testid={`faixa-${dia}`}
            aria-current={dia === aVista ? 'true' : undefined}
            aria-label={rotuloNaFaixa(d)(tituloDoDiaPorExtenso(dia))}
            onClick={() => irPara(dia)}
          >
            <span>{semanaCurta(dia)}</span>
            <b>{Number(dia.slice(8))}</b>
            {(reservas.length > 0 || lugares.length > 0) && <i />}
          </button>
        );
      })}
    </nav>
  );
}

// ---- A seguir ----

function ASeguir({ reserva: r, agora, hoje }: { reserva: Reserva; agora: number; hoje: string }) {
  const dia = r.inicio.local.slice(0, 10);
  const trajeto = trajetoDe(r);
  return (
    <button
      type="button"
      tabIndex={0}
      data-testid="a-seguir"
      aria-haspopup="dialog"
      className="cartao a-seguir"
      onClick={() => abrirReserva(r.id)}
    >
      <IconeDoTipo tipo={r.tipo} />
      <span className="linha-texto">
        <span className="a-seguir-tempo">{tr.aSeguir(tempoAte(r.inicio.utc - agora))}</span>{' '}
        <strong className="linha-titulo">{r.titulo}</strong>{' '}
        <span className="linha-sub quando">
          {dia !== hoje && <span>{diaCurto(dia)}</span>} <span className="horario">{horarioDaReserva(r)}</span>
        </span>{' '}
        {trajeto && <span className="linha-sub">{trajeto}</span>}
      </span>
      <Icone nome="chevron-right" />
    </button>
  );
}

// ---- Um dia ----

function Cartao({ reserva: r }: { reserva: Reserva }) {
  const trajeto = trajetoDe(r);
  const [inicio, ...fim] = horarioDaReserva(r).split(/(?= → )/);
  const para = paraQuem(r);
  return (
    <li data-testid={`reserva-${r.id}`} className="dia-reserva">
      <IconeDoTipo tipo={r.tipo} />
      <button
        type="button"
        tabIndex={0}
        data-testid={`abrir-reserva-${r.id}`}
        aria-haspopup="dialog"
        className="cartao"
        onClick={() => abrirReserva(r.id)}
      >
        <span className="so-leitor">{tres.tipos[r.tipo]}</span>{' '}
        <span className="cartao-hora">
          <span data-testid={`horario-${r.id}`}>
            <b>{inicio}</b>
            {fim}
          </span>{' '}
          {r.tipo === 'hospedagem' && !r.fim && <span>{tr.semSaida}</span>}
        </span>{' '}
        <strong className="linha-titulo">{r.titulo}</strong>{' '}
        {trajeto && <span className="cartao-trajeto">{trajeto}</span>}{' '}
        {(para !== null || r.anexos.length > 0) && (
          <span className="cartao-pe">
            {para !== null && (
              <span className="para-quem">
                <Icone nome="users" />
                <span data-testid={`para-quem-${r.id}`}>{para}</span>
              </span>
            )}{' '}
            {r.anexos.length > 0 && (
              <span className="clipe">
                <Icone nome="paperclip" />
                {tres.anexos.quantos(r.anexos.length)}
              </span>
            )}
          </span>
        )}
      </button>
    </li>
  );
}

interface PropsDia {
  dia: DiaDoRoteiro;
  total: number;
  hoje: string;
  itens: ItemDoDia[];
  trechos: TrechoNaTela[];
  /** Os lugares da viagem são conhecidos: sem eles, não dá para dizer que não há nada no dia. */
  lugaresLidos: boolean;
}

function Dia({ dia: d, total, hoje, itens, trechos, lugaresLidos }: PropsDia) {
  const id = `titulo-dia-${d.dia}`;
  const posicao = d.numero !== null && tr.diaDeTotal(d.numero, total).join('');
  return (
    <section data-testid={`dia-${d.dia}`} data-dia={d.dia} aria-labelledby={id} className="dia">
      <header>
        <h2 id={id} tabIndex={-1} className="serifa">
          {tituloDoDiaPorExtenso(d.dia)}
        </h2>
        {posicao && <p className="leve">{d.dia === hoje ? tr.hoje(posicao) : posicao}</p>}
      </header>
      {d.hospedagens.length > 0 && (
        <ul data-testid={`hospedagem-${d.dia}`} className="dia-hospedagens">
          {d.hospedagens.map((r) => {
            const para = paraQuem(r);
            return (
              <li key={r.id}>
                <Icone nome="bed-double" />
                <p>
                  {textoDaHospedagem(r, d.dia)}
                  {para !== null && <span className="mini block"> {para}</span>}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {itens.length === 0 ? (
        <p className="dia-livre">{lugaresLidos ? tr.nadaNoDia : tr.semReservasNoDia}</p>
      ) : (
        <ol data-testid={d.lugares.length > 0 ? `lugares-do-dia-${d.dia}` : undefined} className="dia-itens">
          {itens.map((item) => {
            const id = idDoItem(item);
            const trecho = trechos.find((x) => x.antesDe === id);
            return (
              <Fragment key={id}>
                {trecho && <LinhaDoTrecho trecho={trecho} dia={d.dia} />}
                {item.tipo === 'reserva' ? (
                  <Cartao reserva={item.reserva} />
                ) : (
                  <LinhaDoLugar lugar={item.lugar} dia={d.dia} />
                )}
              </Fragment>
            );
          })}
        </ol>
      )}
    </section>
  );
}

// ---- A lista ----

interface Props {
  viagem: { dataInicio: string; dataFim: string };
  usuarioId: string;
  reservas: Reserva[];
  /** null: ainda não lidos, ou a leitura falhou. */
  lugares: Lugar[] | null;
  /** Os lugares ainda vão aparecer: estão sendo lidos, ou esperam a ordem. */
  lugaresACaminho: boolean;
  /** A ordem gravada de cada dia; null: não foi lida, e valem as reservas e depois os lugares. */
  ordem: OrdemDaViagem | null;
  tempos: Tempos;
  memoria: MemoriaDoRoteiro;
}

/** A viagem dia a dia, só para ler. Com ela em andamento, começa em hoje, e os dias anteriores abrem num toque. */
export function RoteiroNoIphone({
  viagem: v,
  usuarioId,
  reservas,
  lugares,
  lugaresACaminho,
  ordem,
  tempos,
  memoria,
}: Props) {
  const agora = useAgora();
  const hoje = hojeLocal(agora);
  const lista = useRef<HTMLDivElement>(null);
  const { anterioresAbertos, abrirAnteriores, tocado } = memoria;

  const dias = diasDoRoteiro(v, reservas, hoje, lugares ?? []);
  const fecha = !anterioresAbertos && v.dataInicio <= hoje && hoje <= v.dataFim;
  const todos = dias.map((dia) => {
    const itens = ordenarDia(dia.reservas, dia.lugares, ordem?.[dia.dia]?.itens ?? null);
    // Sem os lugares, um trecho pularia o que há entre duas reservas.
    return { dia, itens, trechos: lugares ? trechosNaTela(itens, dia.hospedagens, tempos.tempos) : [] };
  });
  const naTela = fecha ? todos.filter((d) => d.dia.dia >= hoje) : todos;
  usePedirTempos(
    tempos,
    trechosAPedir(
      todos.map(({ dia, trechos }) => ({ dia: dia.dia, trechos })),
      hoje,
    ),
  );
  const anteriores = dias.length - naTela.length;
  const proxima = aSeguir(v, reservas, usuarioId, agora, hoje);
  const total = diasEntre(v.dataInicio, v.dataFim) + 1;

  // Viagem com mais de 60 dias, sem reservas e só com lugares sem dia.
  if (naTela.length === 0) {
    return (
      <div className="nada">
        <Icone nome="route" />
        <p className="nada-titulo">{tr.semDias}</p>
        <p>{tr.lugaresNaAba}</p>
      </div>
    );
  }

  return (
    <>
      {proxima && <ASeguir reserva={proxima} agora={agora} hoje={hoje} />}
      <Faixa
        dias={dias}
        primeiro={naTela[0]!.dia.dia}
        lista={lista}
        tocado={tocado}
        aoEscolher={(dia) => {
          // Já na tela quando a faixa for rolar até ele.
          if (!naTela.some((d) => d.dia.dia === dia)) flushSync(abrirAnteriores);
        }}
      />
      {anteriores > 0 && (
        <Botao
          tipo="suave"
          curto
          data-testid="dias-anteriores"
          className="dias-anteriores"
          onClick={() => {
            tocado.current = null;
            flushSync(abrirAnteriores);
            // Os dias tomam o lugar do botão, que some com o foco.
            lista.current?.querySelector('h2')?.focus({ preventScroll: true });
          }}
        >
          {tr.anteriores(anteriores)}
        </Botao>
      )}
      {lugaresACaminho && (
        <p data-testid="lugares-a-caminho" className="leve lugares-a-caminho">
          {textos.lugares.carregando}
        </p>
      )}
      <div ref={lista} className="dias">
        {naTela.map((d) => (
          <Dia key={d.dia.dia} {...d} total={total} hoje={hoje} lugaresLidos={lugares !== null} />
        ))}
      </div>
      <CreditoOsm
        lugares={naTela.flatMap((d) => d.dia.lugares)}
        comHorario={naTela.some(({ dia }) => dia.lugares.some((l) => horarioDoLugar(l, dia.dia)))}
        comEstimativa={naTela.some((d) => d.trechos.some((x) => x.usaAproximado))}
        comTransporte={naTela.some((d) => d.trechos.some((x) => x.modo === 'transporte'))}
      />
    </>
  );
}
