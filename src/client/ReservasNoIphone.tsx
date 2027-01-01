import { useEffect, useRef, useState, type ReactNode } from 'react';
import { textos } from '../shared/textos';
import { lerOrdem, type OrdemDaViagem, type Reserva, type Viagem } from './api';
import { DetalheReserva, nomeNaReserva, trajetoDe } from './DetalheReserva';
import { FILTROS, reservasPorTipo, type FiltroReservas } from './filtros';
import { diaCurto, hojeLocal } from './datas';
import { BotaoGuardados, useDemorou } from './TelaGuardados';
import { conferirLista } from './guardar-anexos';
import { horarioDaReserva } from './horarioReserva';
import { Icone, IconeDoTipo } from './icones';
import { LugaresNoIphone } from './LugaresNoIphone';
import { abrirReserva, fecharReserva, useLocal } from './rota';
import { RoteiroNoIphone, type MemoriaDoRoteiro } from './RoteiroNoIphone';
import { CartaoDoChecklist, SecaoChecklist } from './SecaoChecklist';
import { Botao, seletorDe, useFoco, useTrava } from './ui';
import { useAgora } from './useAgora';
import { useChecklist } from './useChecklist';
import { useLugares, useParteDaViagem, useReservas, type LeituraReservas } from './useReservas';
import { useTempos } from './useTempos';

const tr = textos.reservas;
const tl = textos.lugares;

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
  /** A aba à vista. Em Gastos e no Grupo, nada daqui aparece, mas a lista e o que a pessoa escolheu continuam guardados. */
  aba: 'roteiro' | 'reservas' | 'lugares' | 'gastos' | 'grupo' | 'checklist';
  viagem: Viagem;
  /** O que é só da leitura dos lugares; o resto é igual ao das reservas. */
  leituraDosLugares: Pick<LeituraReservas, 'ref' | 'aoLer'>;
  /** Idem, da ordem de cada dia do Roteiro (F12). */
  leituraDaOrdem: Pick<LeituraReservas, 'ref' | 'aoLer'>;
  /** Idem, do checklist (F19). */
  leituraDoChecklist: Pick<LeituraReservas, 'ref' | 'aoLer'>;
  /** A viagem está sendo lida: a aba à vista também a mostra. */
  lendoViagem: boolean;
  /** A primeira leitura das reservas terminou, com ou sem sucesso. */
  aoTerminarDeLer?: () => void;
}

/**
 * As reservas e os lugares no iPhone, lidos uma vez para as três abas: o Roteiro, dia a dia, Reservas, por tipo e com
 * filtros, e Lugares. O detalhe da reserva abre pelo `?reserva=` do endereço. Só para ler: criar, editar, anexar e
 * excluir são do `/admin`.
 */
export function ReservasNoIphone({
  aba,
  viagem,
  lendoViagem,
  leituraDosLugares,
  leituraDaOrdem,
  leituraDoChecklist,
  aoTerminarDeLer,
  ...leitura
}: Props) {
  const raiz = useRef<HTMLElement>(null);
  const pedirFoco = useFoco(raiz);
  const { ocupado, rodar } = useTrava();
  const { lista, falhou, desatualizada, lendo, reler } = useReservas(leitura);
  const terminou = lista !== null || falhou;
  useEffect(() => {
    if (terminou) aoTerminarDeLer?.();
  }, [terminou, aoTerminarDeLer]);
  const demorou = useDemorou(!terminou);
  const { id, dataInicio, dataFim } = viagem;
  useEffect(() => {
    if (lista) conferirLista(leitura.conta, { id, dataInicio, dataFim }, lista);
  }, [lista, leitura.conta, id, dataInicio, dataFim]);
  const lugares = useLugares({ ...leitura, ...leituraDosLugares });
  const lugaresVelhos = lugares.falhou || lugares.desatualizada;
  // Se falhar na abertura, o Roteiro mostra as reservas e depois os lugares; numa releitura, fica a última ordem lida. Sem mensagem.
  const ordem = useParteDaViagem<OrdemDaViagem>(lerOrdem, { ...leitura, ...leituraDaOrdem });
  const ordemVelha = ordem.falhou || ordem.desatualizada;
  // Na abertura, os lugares esperam a ordem: apareceriam no fim do dia e mudariam de posição debaixo do dedo.
  const lugaresNoRoteiro = ordem.lista || ordemVelha ? lugares.lista : null;
  const lugaresACaminho = !lugaresNoRoteiro && !lugares.falhou && lugares.lista?.length !== 0;
  const checklist = useChecklist({ ...leitura, ...leituraDoChecklist }, viagem.nome);
  // Até o fim do primeiro dia, logo abaixo da capa; depois, no fim, para o dia de hoje ficar no alto.
  const checklistNoAlto = hojeLocal(useAgora()) <= viagem.dataInicio;
  const tempos = useTempos(leitura.conta, leitura.viagemId);
  const [filtro, setFiltro] = useState<FiltroReservas>('todas');
  const [anterioresAbertos, setAnterioresAbertos] = useState(false);
  const tocado = useRef<MemoriaDoRoteiro['tocado']['current']>(null);
  const [tentativas] = useState(() => new Map<string, number>());
  const aberta = useLocal().reserva;
  const reserva = lista?.find((r) => r.id === aberta);

  // Não existe, ou deixou de existir com o detalhe aberto (B5).
  const sumiu = aberta !== null && lista !== null && !reserva;
  useEffect(() => {
    if (sumiu) fecharReserva({ erro: textos.errosApi.nao_encontrado });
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

  // Voltar do checklist tira da tela o botão que tinha o foco: ele vai ao cartão que o abre.
  const abaAnterior = useRef(aba);
  useEffect(() => {
    const de = abaAnterior.current;
    abaAnterior.current = aba;
    if (de === 'checklist' && aba === 'roteiro') pedirFoco([seletorDe('cartao-checklist')]);
  }, [aba, pedirFoco]);

  /** Só as leituras que falharam. */
  const carregarDeNovo = (reservas: boolean, osLugares: boolean) => (
    <Botao
      tipo="suave"
      data-testid={reservas ? 'carregar-reservas' : 'carregar-lugares'}
      ocupado={ocupado}
      onClick={() =>
        void rodar(async () => {
          await Promise.all([reservas && reler(), osLugares && lugares.reler(), ordemVelha && ordem.reler()]);
        })
      }
    >
      {reservas ? tr.carregarDeNovo : tl.carregarDeNovo}
    </Botao>
  );

  const avisoDeVelha = (reservas: boolean, osLugares: boolean) =>
    (reservas || osLugares) && (
      <div role="status" className="cartao pilha-curta">
        <p>{textos.viagem.desatualizada}</p>
        {carregarDeNovo(reservas, osLugares)}
      </div>
    );

  /** A lista ainda não está na tela: a caminho, ou a primeira leitura falhou. */
  const semLista = (falha: boolean, t: { naoCarregou: string; carregando: string }, botao: ReactNode) =>
    falha ? (
      <div className="pilha-curta">
        <p>{t.naoCarregou}</p>
        {botao}
      </div>
    ) : (
      <p className="leve">{t.carregando}</p>
    );

  // Não depende das reservas: aparece também com a viagem vazia, e com elas carregando ou com erro.
  const cartaoDoChecklist = aba === 'roteiro' && (
    <CartaoDoChecklist viagemId={leitura.viagemId} conta={leitura.conta} checklist={checklist} />
  );

  function conteudo() {
    if (aba === 'lugares') {
      if (!lugares.lista) return semLista(lugares.falhou, tl, carregarDeNovo(false, true));
      return (
        <>
          {avisoDeVelha(false, lugaresVelhos)}
          <LugaresNoIphone viagem={viagem} lugares={lugares.lista} />
        </>
      );
    }
    const noRoteiro = aba === 'roteiro';
    if (!lista) return semLista(falhou, tr, carregarDeNovo(true, noRoteiro && lugaresVelhos));
    // Sem reservas, só os lugares dizem se a viagem está vazia.
    if (noRoteiro && lista.length === 0 && !lugaresNoRoteiro && !lugares.falhou)
      return (
        <p data-testid="lugares-a-caminho" className="leve">
          {tl.carregando}
        </p>
      );
    const grupos = aba === 'reservas' ? reservasPorTipo(lista, filtro) : [];
    return (
      <>
        {avisoDeVelha(desatualizada, noRoteiro && lugaresVelhos)}
        {lista.length === 0 && !(noRoteiro && lugaresNoRoteiro?.length) ? (
          <div className="nada">
            <Icone nome="tickets" />
            <p className="nada-titulo">{tr.nenhuma}</p>
            <p>{tr.criadasNoComputador}</p>
          </div>
        ) : noRoteiro ? (
          <RoteiroNoIphone
            viagem={viagem}
            usuarioId={leitura.conta}
            reservas={lista}
            lugares={lugaresNoRoteiro}
            lugaresACaminho={lugaresACaminho}
            ordem={ordem.lista}
            tempos={tempos}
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
      {/* Só a aba à vista existe na página: elas mostram as mesmas reservas e os mesmos lugares. */}
      {aba !== 'grupo' && aba !== 'gastos' && aba !== 'checklist' && (
        <section
          key={aba}
          ref={raiz}
          data-testid={aba}
          aria-label={textos.viagem.secoes[aba]}
          aria-busy={
            lendoViagem ||
            (aba !== 'lugares' && lendo) ||
            (aba !== 'reservas' && lugares.lendo) ||
            (aba === 'roteiro' && ordem.lendo) ||
            undefined
          }
          className={aba === 'roteiro' ? 'roteiro' : 'pilha lista-reservas'}
        >
          {checklistNoAlto && cartaoDoChecklist}
          {conteudo()}
          {aba !== 'lugares' && (falhou || desatualizada || demorou) && <BotaoGuardados conta={leitura.conta} />}
          {!checklistNoAlto && cartaoDoChecklist}
        </section>
      )}
      {aba === 'checklist' && (
        <SecaoChecklist
          noComputador={false}
          viagem={viagem}
          conta={leitura.conta}
          lendoViagem={lendoViagem}
          checklist={checklist}
        />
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
