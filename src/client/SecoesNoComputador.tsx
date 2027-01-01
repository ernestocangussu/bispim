import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Viagem } from './api';
import { abrirNoLugar } from './guarda';
import { FORMULARIO_DA_RESERVA, Reservas, type AcoesDoFormulario } from './Reservas';
import { caminhoDaReserva, caminhoDaSecao, navegar, type Secao } from './rota';
import { RoteiroNoComputador } from './RoteiroNoComputador';
import { SecaoChecklist } from './SecaoChecklist';
import { SecaoLugares } from './SecaoLugares';
import { useChecklist } from './useChecklist';
import { useOrdem } from './useOrdem';
import { useLugares, useReservas, type LeituraReservas } from './useReservas';
import { useTempos } from './useTempos';
import { VisaoGeral } from './VisaoGeral';

type Leitura = Pick<LeituraReservas, 'ref' | 'aoLer'>;

interface Props extends Pick<LeituraReservas, 'conta' | 'aoPerderViagem'> {
  secao: Secao;
  viagem: Viagem;
  /** O nome da viagem, que na Visão geral fica sobre a capa. */
  titulo: RefObject<HTMLHeadingElement | null>;
  /** O botão das opções da viagem, para a Visão geral. */
  opcoes: ReactNode;
  leituraDasReservas: Leitura;
  leituraDosLugares: Leitura;
  leituraDaOrdem: Leitura;
  leituraDoChecklist: Leitura;
  /** A viagem está sendo lida: a seção à vista também a mostra. */
  lendoViagem: boolean;
  /** Relê a viagem (datas e papel); null se não deu. */
  relerViagem: () => Promise<Viagem | null>;
  /** Relê tudo o que está na tela; true se veio tudo; 'sumiu' se a viagem não existe mais para a pessoa. */
  relerTudo: () => Promise<boolean | 'sumiu'>;
}

/**
 * As seções da viagem no computador, menos Gastos e o Grupo. As leituras ficam aqui: a Visão geral e o Roteiro mostram as mesmas
 * reservas e os mesmos lugares das outras duas.
 */
export function SecoesNoComputador(props: Props) {
  const { secao, viagem, conta, aoPerderViagem, relerViagem, relerTudo } = props;
  const viagemId = viagem.id;
  const comum = { viagemId, conta, membros: viagem.membros, aoPerderViagem };
  const reservas = useReservas({ ...comum, ...props.leituraDasReservas });
  const lugares = useLugares({ ...comum, ...props.leituraDosLugares });
  const checklist = useChecklist({ ...comum, ...props.leituraDoChecklist }, viagem.nome);
  // A ordem só é lida quando o Roteiro abre pela primeira vez; daí em diante, é relida com o resto.
  const noRoteiro = secao === 'roteiro';
  const [roteiroAberto, setRoteiroAberto] = useState(noRoteiro);
  if (noRoteiro && !roteiroAberto) setRoteiroAberto(true);
  const ordem = useOrdem({ ...comum, ...props.leituraDaOrdem, ligada: roteiroAberto }, viagem.nome, relerTudo);
  const tempos = useTempos(conta, viagemId);

  // ---- Da Visão geral às outras seções ----

  const formulario = useRef<AcoesDoFormulario>(null);
  const irAoDia = useRef<string | null>(null);
  // Saiu do Roteiro antes de os dias aparecerem: o salto não vale para a próxima vez.
  useEffect(() => {
    if (!noRoteiro) irAoDia.current = null;
  }, [noRoteiro]);

  const emReservas = caminhoDaSecao(viagemId, 'reservas', true);
  /** Mostra algo no painel de Reservas. Com texto não salvo nele, pergunta antes; continuar editando leva até o texto. */
  const noPainel = (acao: () => void) => abrirNoLugar(FORMULARIO_DA_RESERVA, acao, () => navegar(emReservas));

  return (
    <>
      {secao === 'geral' && (
        <VisaoGeral
          viagem={viagem}
          usuarioId={conta}
          aoSumirCapa={() => void relerViagem()}
          titulo={props.titulo}
          opcoes={props.opcoes}
          reservas={reservas}
          lugares={lugares}
          checklist={checklist}
          aoAbrirDia={(dia) => {
            irAoDia.current = dia;
            navegar(caminhoDaSecao(viagemId, 'roteiro', true), { foco: true });
          }}
          aoAbrirReserva={(id) => noPainel(() => navegar(caminhoDaReserva(viagemId, id), { foco: true }))}
          aoCriarReserva={() =>
            noPainel(() => {
              navegar(emReservas);
              formulario.current?.nova();
            })
          }
        />
      )}
      {noRoteiro && (
        <RoteiroNoComputador
          viagem={viagem}
          reservas={reservas}
          lugares={lugares}
          ordem={ordem}
          tempos={tempos}
          irAoDia={irAoDia}
        />
      )}
      {/* Fecha ao sair, como no iPhone: a pergunta do texto não salvo vem antes. */}
      {secao === 'checklist' && (
        <SecaoChecklist
          noComputador
          viagem={viagem}
          conta={conta}
          lendoViagem={props.lendoViagem}
          checklist={checklist}
        />
      )}
      {/* Fora da vista, e não desmontadas: ver outra seção não apaga o que está sendo digitado nem corta um envio. */}
      <div hidden={secao !== 'reservas'}>
        <Reservas
          acoes={formulario}
          visivel={secao === 'reservas'}
          viagemId={viagemId}
          conta={conta}
          membros={viagem.membros}
          leitura={reservas}
          viagem={viagem}
          relerViagem={relerViagem}
        />
      </div>
      <div hidden={secao !== 'lugares'}>
        <SecaoLugares viagemId={viagemId} conta={conta} leitura={lugares} viagem={viagem} relerViagem={relerViagem} />
      </div>
    </>
  );
}
