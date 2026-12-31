import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { textos } from '../shared/textos';
import type { Lugar, Reserva, Viagem } from './api';
import { CapaNoComputador } from './Capa';
import { diaCurto, hojeLocal, semanaCurta } from './datas';
import { nomeNaReserva } from './DetalheReserva';
import { horarioDaReserva } from './horarioReserva';
import { Icone, IconeDoTipo } from './icones';
import {
  contagem,
  diasDoRoteiro,
  hospedagensNoMeio,
  noitesSemHospedagem,
  proximasReservas,
  reservasForaDaViagem,
  type DiaDoRoteiro,
} from './roteiro';
import { checklistAResolver, LinhaDoChecklist } from './SecaoChecklist';
import { tituloDoDiaPorExtenso } from './textos-roteiro';
import { Avatar, Botao, useFoco, useTrava } from './ui';
import { useAgora } from './useAgora';
import type { Checklist } from './useChecklist';
import type { ParteDaViagem } from './useReservas';

const t = textos.geral;
const tres = textos.reservas;
const PROXIMAS_MAX = 4;
const ICONES_POR_DIA = 2;

interface Props {
  viagem: Viagem;
  usuarioId: string;
  aoSumirCapa: () => void;
  /** O nome da viagem, sobre a capa. */
  titulo: RefObject<HTMLHeadingElement | null>;
  /** O botão das opções da viagem. */
  opcoes: ReactNode;
  reservas: ParteDaViagem<Reserva[]>;
  lugares: ParteDaViagem<Lugar[]>;
  checklist: Checklist;
  /** Abre o Roteiro neste dia. */
  aoAbrirDia: (dia: string) => void;
  /** Abre a reserva no painel, em Reservas. */
  aoAbrirReserva: (id: string) => void;
  /** Abre o formulário da reserva nova, em Reservas. */
  aoCriarReserva: () => void;
}

// ---- Dia a dia ----

/** O que o leitor de tela diz do dia. */
function rotuloDoDia(d: DiaDoRoteiro, hoje: string, semCama: boolean): string {
  const { dia, reservas, lugares } = d;
  const tipos = [...new Set(reservas.map((r) => tres.tipos[r.tipo]))];
  const nele = [
    ...(reservas.length > 0 ? [t.reservasDoDia(reservas.length, tipos)] : []),
    ...(lugares.length > 0 ? [t.lugaresDoDia(lugares.length)] : []),
    ...hospedagensNoMeio(d).map((r) => t.hospedagemDoDia(r.titulo)),
  ];
  const titulo = tituloDoDiaPorExtenso(dia);
  return t.dia(dia === hoje ? textos.roteiro.hoje(titulo) : titulo, nele, semCama);
}

interface PropsDias {
  dias: DiaDoRoteiro[];
  hoje: string;
  /** Os dias cuja noite está sem hospedagem. */
  noites: Set<string>;
  aoAbrir: (dia: string) => void;
}

/** Um botão por dia. Quando não cabem, só esta faixa rola para o lado. */
function DiaADia({ dias, hoje, noites, aoAbrir }: PropsDias) {
  const faixa = useRef<HTMLDivElement>(null);
  // Com a viagem em andamento, hoje já aparece, no meio da faixa.
  useLayoutEffect(() => {
    const el = faixa.current!;
    const atual = el.querySelector<HTMLElement>('[aria-current]');
    if (atual) el.scrollLeft = atual.offsetLeft + atual.offsetWidth / 2 - el.clientWidth / 2;
  }, [hoje]);

  return (
    <div ref={faixa} className="geral-dias">
      {dias.map((d) => {
        const { dia, reservas, lugares } = d;
        const semCama = noites.has(dia);
        return (
          <button
            key={dia}
            type="button"
            tabIndex={0}
            data-testid={`dia-geral-${dia}`}
            aria-current={dia === hoje ? 'date' : undefined}
            aria-label={rotuloDoDia(d, hoje, semCama)}
            onClick={() => aoAbrir(dia)}
          >
            <span className="mini">{semanaCurta(dia)}</span>
            <b>{Number(dia.slice(8))}</b>
            {reservas.slice(0, ICONES_POR_DIA).map((r) => (
              <IconeDoTipo key={r.id} tipo={r.tipo} />
            ))}
            {reservas.length > ICONES_POR_DIA && (
              <span className="mini">{textos.roteiro.mais(reservas.length - ICONES_POR_DIA)}</span>
            )}
            {lugares.length > 0 && (
              <span className="mini geral-lugares">
                <Icone nome="map-pin" />
                {lugares.length}
              </span>
            )}
            {semCama && (
              <span data-testid={`noite-aberta-${dia}`} title={t.noiteAberta} className="noite-aberta">
                <Icone nome="bed-double" />
                <Icone nome="circle-alert" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---- Próximas reservas ----

function Proxima({ reserva: r, aoAbrir }: { reserva: Reserva; aoAbrir: () => void }) {
  return (
    <button type="button" tabIndex={0} data-testid={`proxima-${r.id}`} className="linha" onClick={aoAbrir}>
      <IconeDoTipo tipo={r.tipo} />
      <span className="linha-texto">
        <strong className="linha-titulo">{r.titulo}</strong>{' '}
        <span className="linha-sub quando">
          <span>{diaCurto(r.inicio.local.slice(0, 10))}</span> <span className="horario">{horarioDaReserva(r)}</span>
        </span>{' '}
        {r.pessoas.length > 0 && (
          <span className="linha-sub">{tres.para(r.pessoas.map(nomeNaReserva).join(', '))}</span>
        )}
      </span>
      <Icone nome="chevron-right" />
    </button>
  );
}

// ---- A tela ----

/** Seção "Visão geral" do computador: quanto falta, como está cada dia e o que falta resolver. Não grava nada. */
export function VisaoGeral(props: Props) {
  const { viagem: v, titulo, reservas, lugares } = props;
  const agora = useAgora();
  const hoje = hojeLocal(agora);
  const pedirFoco = useFoco();
  const { ocupado, rodar } = useTrava(() => pedirFoco([titulo, 'main']));
  const partes = [reservas, lugares];

  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-geral"
      ocupado={ocupado}
      onClick={() =>
        void rodar(async () => {
          await Promise.all(partes.filter((p) => p.lista === null || p.desatualizada).map((p) => p.reler()));
        })
      }
    >
      {t.carregarDeNovo}
    </Botao>
  );

  // Só com as duas listas: antes disso, a tela não sabe o que falta.
  const listas = reservas.lista && lugares.lista ? { reservas: reservas.lista, lugares: lugares.lista } : null;
  const noites = listas ? noitesSemHospedagem(v, listas.reservas, hoje) : [];
  const fora = listas ? reservasForaDaViagem(v, listas.reservas) : [];
  const dias =
    listas && (listas.reservas.length > 0 || listas.lugares.length > 0)
      ? diasDoRoteiro(v, listas.reservas, hoje, listas.lugares)
      : [];
  const proximas = listas ? proximasReservas(listas.reservas, agora, hoje, PROXIMAS_MAX) : [];

  /** Sem as duas listas: a leitura em curso ou a falha dela. */
  function leituraDasListas(): ReactNode {
    if (listas) return null;
    return partes.some((p) => p.lista === null && p.falhou) ? (
      <div className="cartao pilha-curta">
        <p>{t.naoCarregou}</p>
        {carregarDeNovo}
      </div>
    ) : (
      <p role="status" className="cartao leve">
        {t.carregando}
      </p>
    );
  }

  /** O que falta resolver. O checklist não depende das reservas nem dos lugares: sem eles, a linha dele aparece sozinha. */
  function aResolver(): ReactNode {
    if (contagem(v, hoje).tipo === 'encerrada') return null;
    const { checklist } = props;
    // Tudo ainda a caminho: o quadro sumiria logo depois, se não faltar nada.
    if (!listas && !checklist.itens && !checklist.velho) return null;
    const doChecklist = checklistAResolver(checklist, props.usuarioId);
    if (noites.length === 0 && fora.length === 0 && doChecklist === null) return null;
    return (
      <section data-testid="a-resolver" aria-labelledby="titulo-a-resolver" className="grupo">
        <h2 id="titulo-a-resolver">{t.aResolver}</h2>
        <ul className="linhas">
          {noites.length > 0 && (
            <li>
              <button
                type="button"
                tabIndex={0}
                data-testid="noites-sem-hospedagem"
                className="linha"
                onClick={() => props.aoAbrirDia(noites[0]!)}
              >
                <IconeDoTipo tipo="hospedagem" />
                <span className="linha-texto linha-titulo">
                  {t.semHospedagem(noites.length, tituloDoDiaPorExtenso(noites[0]!))}
                </span>
                <Icone nome="chevron-right" />
              </button>
            </li>
          )}
          {fora.length > 0 && (
            <li>
              <button
                type="button"
                tabIndex={0}
                data-testid="reservas-fora"
                className="linha"
                onClick={() => props.aoAbrirReserva(fora[0]!.id)}
              >
                <span className="ladrilho tipo-outro">
                  <Icone nome="ticket" />
                </span>
                <span className="linha-texto linha-titulo">{t.foraDasDatas(fora.length)}</span>
                <Icone nome="chevron-right" />
              </button>
            </li>
          )}
          {doChecklist !== null && (
            <li>
              <LinhaDoChecklist viagemId={v.id} texto={doChecklist} />
            </li>
          )}
        </ul>
      </section>
    );
  }

  const leitura = leituraDasListas();
  const pendencias = aResolver();
  const temLado = leitura !== null || pendencias !== null;
  return (
    <section data-testid="secao-geral" aria-label={textos.viagem.secoes.geral} className="geral">
      <div className="geral-topo">
        <p>{textos.viagem.secoes.geral}</p>
        {props.opcoes}
      </div>
      <div className="geral-grade">
        <CapaNoComputador
          conta={props.usuarioId}
          viagem={v}
          titulo={titulo}
          aoSumirCapa={props.aoSumirCapa}
          larga={!temLado}
        />
        {temLado && (
          <div className="geral-lado">
            {leitura}
            {pendencias}
          </div>
        )}

        {listas && partes.some((p) => p.desatualizada) && (
          <div role="status" className="cartao pilha-curta geral-largo">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}

        {dias.length > 0 && (
          <section aria-labelledby="titulo-dia-a-dia" className="grupo geral-largo">
            <h2 id="titulo-dia-a-dia">{t.diaADia}</h2>
            <DiaADia dias={dias} hoje={hoje} noites={new Set(noites)} aoAbrir={props.aoAbrirDia} />
          </section>
        )}

        {listas && (
          <section data-testid="proximas-reservas" aria-labelledby="titulo-proximas" className="grupo">
            <h2 id="titulo-proximas">{t.proximas}</h2>
            {listas.reservas.length === 0 ? (
              <div className="nada">
                <Icone nome="tickets" />
                <p className="nada-titulo">{tres.nenhuma}</p>
                <Botao curto icone="plus" onClick={props.aoCriarReserva}>
                  {tres.nova}
                </Botao>
              </div>
            ) : proximas.length === 0 ? (
              <p className="leve geral-nada">{t.semProximas}</p>
            ) : (
              <ul className="linhas">
                {proximas.map((r) => (
                  <li key={r.id}>
                    <Proxima reserva={r} aoAbrir={() => props.aoAbrirReserva(r.id)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section
          data-testid="grupo-geral"
          aria-labelledby="titulo-grupo"
          className={`grupo ${listas ? '' : 'geral-largo'}`}
        >
          <h2 id="titulo-grupo">{textos.viagem.secoes.grupo}</h2>
          <ul className="membros">
            {v.membros.map((m) => (
              <li key={m.id} className="item">
                <Avatar pessoa={m} />
                <p>
                  {m.nome}
                  {m.id === props.usuarioId && ` (${textos.viagem.voce})`}
                  <span className="mini block">{textos.viagens.papelNaLista[m.papel]}</span>
                </p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </section>
  );
}
