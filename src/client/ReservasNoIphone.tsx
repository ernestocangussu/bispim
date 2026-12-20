import { useEffect, useRef, useState } from 'react';
import { textos } from '../shared/textos';
import type { Reserva } from './api';
import { DetalheReserva, nomeNaReserva, trajetoDe } from './DetalheReserva';
import { FILTROS, reservasPorTipo, type FiltroReservas } from './filtros';
import { diaCurto } from './datas';
import { horarioDaReserva } from './horarioReserva';
import { Icone, IconeDoTipo } from './icones';
import { abrirReserva, fecharReserva, useLocal } from './rota';
import { RoteiroNoIphone, type MemoriaDoRoteiro } from './RoteiroNoIphone';
import { Botao, seletorDe, useFoco, useTrava } from './ui';
import { useReservas, type LeituraReservas } from './useReservas';

const tr = textos.reservas;

function Linha({ reserva: r }: { reserva: Reserva }) {
  const trajeto = trajetoDe(r);
  return (
    <li data-testid={`reserva-${r.id}`}>
      {/* O `tabIndex` explícito faz o Safari dar o foco ao botão tocado: é para ele que o foco volta. */}
      <button
        type="button"
        tabIndex={0}
        data-testid={`abrir-reserva-${r.id}`}
        aria-haspopup="dialog"
        className="linha linha-reserva"
        onClick={() => abrirReserva(r.id)}
      >
        <IconeDoTipo tipo={r.tipo} />
        <span className="linha-texto">
          <span className="reserva-alto">
            <strong className="linha-titulo">{r.titulo}</strong>
            {r.anexos.length > 0 && (
              <span role="img" aria-label={tr.anexos.quantos(r.anexos.length)} className="clipe">
                <Icone nome="paperclip" />
                {r.anexos.length}
              </span>
            )}
            <Icone nome="chevron-right" />
          </span>
          <span className="linha-sub quando">
            <span>{diaCurto(r.inicio.local.slice(0, 10))}</span>{' '}
            <span data-testid={`horario-${r.id}`} className="horario">
              {horarioDaReserva(r)}
            </span>
          </span>
          {trajeto && <span className="linha-sub">{trajeto}</span>}
          {r.pessoas.length > 0 && (
            <span className="linha-sub para-quem">
              <Icone nome="users" />
              <span data-testid={`para-quem-${r.id}`}>{tr.para(r.pessoas.map(nomeNaReserva).join(', '))}</span>
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

interface Props extends LeituraReservas {
  /** A aba à vista. No Grupo, nada da lista aparece, mas ela e o que a pessoa escolheu nas outras continuam guardados. */
  aba: 'roteiro' | 'reservas' | 'grupo';
  viagem: { dataInicio: string; dataFim: string };
  /** A viagem está sendo lida: a aba à vista também a mostra. */
  lendoViagem: boolean;
}

/**
 * As reservas no iPhone, lidas uma vez para as duas abas: o Roteiro, dia a dia, e Reservas, por tipo e com filtros. O
 * detalhe abre pelo `?reserva=` do endereço. Só para ler: criar, editar, anexar e excluir são do computador.
 */
export function ReservasNoIphone({ aba, viagem, lendoViagem, ...leitura }: Props) {
  const raiz = useRef<HTMLElement>(null);
  const pedirFoco = useFoco(raiz);
  const { ocupado, rodar } = useTrava();
  const { lista, falhou, desatualizada, lendo, reler } = useReservas(leitura);
  const [filtro, setFiltro] = useState<FiltroReservas>('todas');
  const [anterioresAbertos, setAnterioresAbertos] = useState(false);
  const tocado = useRef<MemoriaDoRoteiro['tocado']['current']>(null);
  const [tentativas] = useState(() => new Map<string, number>());
  const aberta = useLocal().reserva;
  const reserva = lista?.find((r) => r.id === aberta);

  // Não existe, ou deixou de existir com o detalhe aberto (B5).
  const sumiu = aberta !== null && lista !== null && !reserva;
  useEffect(() => {
    if (sumiu) fecharReserva(textos.errosApi.nao_encontrado);
  }, [sumiu]);

  // O detalhe fechou: o navegador devolve o foco ao cartão que o abriu. Sem ele (link direto, reserva que sumiu), o foco
  // vai ao cartão da reserva ou ao título.
  const anterior = useRef(aberta);
  useEffect(() => {
    const de = anterior.current;
    anterior.current = aberta;
    if (de !== null && aberta === null)
      pedirFoco([seletorDe(`abrir-reserva-${de}`), seletorDe('titulo-viagem'), 'main']);
  }, [aberta, pedirFoco]);

  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-reservas"
      ocupado={ocupado}
      onClick={() =>
        void rodar(async () => {
          await reler();
        })
      }
    >
      {tr.carregarDeNovo}
    </Botao>
  );

  function conteudo() {
    if (!lista) {
      return falhou ? (
        <div className="pilha-curta">
          <p>{tr.naoCarregou}</p>
          {carregarDeNovo}
        </div>
      ) : (
        <p className="leve">{tr.carregando}</p>
      );
    }
    const grupos = aba === 'reservas' ? reservasPorTipo(lista, filtro) : [];
    return (
      <>
        {desatualizada && (
          <div role="status" className="cartao pilha-curta">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}
        {lista.length === 0 ? (
          <div className="nada">
            <Icone nome="tickets" />
            <p className="nada-titulo">{tr.nenhuma}</p>
            <p>{tr.criadasNoComputador}</p>
          </div>
        ) : aba === 'roteiro' ? (
          <RoteiroNoIphone
            viagem={viagem}
            usuarioId={leitura.conta}
            reservas={lista}
            memoria={{ anterioresAbertos, abrirAnteriores: () => setAnterioresAbertos(true), tocado }}
          />
        ) : (
          <>
            <div role="group" aria-label={tr.filtrar} className="filtros">
              {FILTROS.map((f) => (
                <button
                  key={f}
                  type="button"
                  tabIndex={0}
                  data-testid={`filtro-${f}`}
                  aria-pressed={filtro === f}
                  onClick={() => setFiltro(f)}
                >
                  {tr.filtros[f]}
                </button>
              ))}
            </div>
            {grupos.length === 0 && (
              <div className="nada">
                <Icone nome="tickets" />
                <p className="nada-titulo">{tr.nadaNoFiltro}</p>
              </div>
            )}
            {grupos.map(({ tipo, reservas }) => (
              <section key={tipo} aria-labelledby={`tipo-${tipo}`}>
                <h3 id={`tipo-${tipo}`} className="titulo-secao titulo-bloco">
                  {tr.tipos[tipo]}
                </h3>
                <ul className="grupo linhas">
                  {reservas.map((r) => (
                    <Linha key={r.id} reserva={r} />
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </>
    );
  }

  return (
    <>
      {/* Só a aba à vista existe na página: as duas mostram as mesmas reservas. */}
      {aba !== 'grupo' && (
        <section
          key={aba}
          ref={raiz}
          data-testid={aba}
          aria-label={textos.viagem.secoes[aba]}
          aria-busy={lendoViagem || lendo || undefined}
          className={aba === 'roteiro' ? 'roteiro' : 'pilha lista-reservas'}
        >
          {conteudo()}
        </section>
      )}
      {/* Fora da seção: vale também com a aba Grupo à vista (`/grupo?reserva=`). */}
      {reserva && (
        <DetalheReserva
          key={reserva.id}
          reserva={reserva}
          conta={leitura.conta}
          viagemId={leitura.viagemId}
          tentativas={tentativas}
          reler={reler}
          aoFechar={() => fecharReserva()}
        />
      )}
    </>
  );
}
