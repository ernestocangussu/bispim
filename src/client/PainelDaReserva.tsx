import {
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { foraDasDatas, type Periodo } from '../shared/datas-da-viagem';
import { TIPOS_ARQUIVO } from '../shared/reserva';
import { textos } from '../shared/textos';
import type { AnexoReserva, Reserva } from './api';
import { Mensagens, useLugarDasMensagens } from './camadas';
import { ComoChegar } from './ComoChegar';
import { DadosDoTransporte } from './DadosDoTransporte';
import { datasDaReserva, diaCurto } from './datas';
import { nomeNaReserva, trajetoDe } from './DetalheReserva';
import { horarioDaReserva, tituloDoDia } from './horarioReserva';
import { Icone, IconeDoTipo } from './icones';
import { painelAoLado } from './painel';
import { Botao, BotaoRedondo, useLargo } from './ui';

const tr = textos.reservas;
const ta = textos.reservas.anexos;

const ACEITOS = Object.values(TIPOS_ARQUIVO)
  .flatMap((t) => t.extensoes.map((x) => `.${x}`))
  .join(',');

const paraQuem = (r: Reserva) =>
  r.pessoas.length === 0 ? tr.grupoTodo : tr.para(r.pessoas.map(nomeNaReserva).join(', '));

// ---- Lugar ----

/** A reserva que não pode sair do lugar quando a lista muda de largura: a aberta ou, fora da vista, a primeira à vista. */
function ancoraDa(meio: HTMLElement, aberta: string | null): Element | undefined {
  // No alto da página, ela continua no alto.
  if (meio.scrollTop === 0) return undefined;
  const aVista = [...meio.querySelectorAll<HTMLElement>('[data-testid^="abrir-reserva-"]')].filter((e) => {
    const c = e.getBoundingClientRect();
    return c.height > 0 && c.bottom > 0 && c.top < window.innerHeight;
  });
  return aVista.find((e) => e.dataset.testid === `abrir-reserva-${aberta}`) ?? aVista[0];
}

/**
 * Põe o painel ao lado da lista ou, sem largura, por cima dela. O modo vai no `data-painel` de `.meio`, que é quem dá lugar
 * a ele: o painel não muda de lugar na página, e nada do que foi digitado se perde. Chame antes de `useFoco`: a lista
 * precisa voltar à vista para receber o foco.
 */
export function useLugarDoPainel(raiz: RefObject<HTMLElement | null>, aberto: boolean, reserva: string | null) {
  const largo = useLargo();
  const [cabe, setCabe] = useState(false);
  useLayoutEffect(() => {
    const meio = raiz.current!.closest<HTMLElement>('.meio')!;
    const corpo = meio.querySelector('.meio-corpo')!;
    const medir = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(corpo);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      // Com a barra de rolagem: ela aparece e some com o tamanho da lista, e o painel ficaria trocando de modo.
      setCabe(painelAoLado(meio.offsetWidth - parseFloat(paddingLeft) - parseFloat(paddingRight), rem));
    };
    medir();
    // As margens, em rem, dizem quando a letra muda.
    const observador = new ResizeObserver(medir);
    observador.observe(meio);
    observador.observe(corpo);
    return () => {
      observador.disconnect();
      delete meio.dataset.painel;
    };
  }, [raiz]);

  // Ao fechar, a reserva já saiu do endereço: vale a que estava aberta.
  const ultima = useRef(reserva);
  const modo = !aberto ? null : largo && cabe ? 'ao-lado' : 'cobre';
  useLayoutEffect(() => {
    const meio = raiz.current!.closest<HTMLElement>('.meio')!;
    const ancora = ancoraDa(meio, reserva ?? ultima.current);
    const antes = ancora?.getBoundingClientRect().top ?? 0;
    if (modo) meio.dataset.painel = modo;
    else delete meio.dataset.painel;
    if (ancora) meio.scrollTop += ancora.getBoundingClientRect().top - antes;
    // Só o modo muda a largura da lista.
  }, [raiz, modo]);
  useLayoutEffect(() => {
    ultima.current = reserva;
  }, [reserva]);
}

// ---- Painel ----

interface PropsPainel {
  ref: Ref<HTMLElement>;
  /** A seção Reservas está à vista: as mensagens aparecem aqui. */
  visivel: boolean;
  titulo: string;
  idDoTitulo: string;
  /** Com ele, o painel tem X, e Esc o fecha. O formulário tem o próprio Cancelar. */
  aoFechar?: () => void;
  children: ReactNode;
}

/** À direita da lista de reservas do computador: o detalhe ou o formulário. */
export function PainelDaReserva({ ref, visivel, titulo, idDoTitulo, aoFechar, children }: PropsPainel) {
  const lugar = useLugarDasMensagens(visivel);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      data-testid="painel-reserva"
      aria-labelledby={idDoTitulo}
      className="painel"
      onKeyDown={(e) => {
        if (!aoFechar || e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        aoFechar();
      }}
    >
      <header className="painel-topo">
        <h3 id={idDoTitulo}>{titulo}</h3>
        {aoFechar && (
          <BotaoRedondo rotulo={textos.botoes.fechar} data-testid="fechar-detalhe" onClick={aoFechar}>
            <Icone nome="x" />
          </BotaoRedondo>
        )}
      </header>
      <Mensagens camada={lugar} />
      {children}
    </aside>
  );
}

// ---- Envio ----

export interface Envio {
  reservaId: string;
  nome: string;
  i: number;
  n: number;
  enviados: number;
  total: number;
}

function Progresso({ envio }: { envio: Envio }) {
  const rotulo = ta.enviando(envio.nome, envio.i, envio.n);
  return (
    <div role="status">
      <p className="mini">{rotulo}</p>
      <progress
        data-testid="progresso-envio"
        aria-label={rotulo}
        max={envio.total || 1}
        value={envio.enviados}
        className="w-full"
      />
    </div>
  );
}

// ---- Detalhe ----

interface PropsDetalhe {
  reserva: Reserva;
  viagem: Periodo;
  ocupado: boolean;
  /** O envio em curso, se for para esta reserva. */
  envio: Envio | null;
  /** Arquivos sendo arrastados por cima. */
  recebendo: boolean;
  soltar: HTMLAttributes<HTMLElement>;
  aoEscolher: (arquivos: File[]) => void;
  aoBaixar: (a: AnexoReserva) => void;
  aoApagar: (a: AnexoReserva) => void;
  aoEditar: () => void;
  aoExcluir: () => void;
}

/** Tudo de uma reserva. Quem não pode editá-la não vê os botões; a proteção de verdade é o servidor. */
export function DetalheNoPainel(props: PropsDetalhe) {
  const { reserva: r, ocupado, envio } = props;
  const trajeto = trajetoDe(r);
  return (
    <div {...props.soltar} className={`painel-conteudo ${props.recebendo ? 'recebendo' : ''}`}>
      <div className="painel-corpo pilha-curta">
        <div className="reserva">
          <IconeDoTipo tipo={r.tipo} />
          <div>
            <h4>{r.titulo}</h4>
            <p>{tituloDoDia(r.inicio.local.slice(0, 10))}</p>
            <p className="horario">{horarioDaReserva(r)}</p>
            {foraDasDatas(props.viagem, datasDaReserva(r)) && <p className="leve">{textos.lugares.foraDaViagem}</p>}
            {trajeto && <p>{trajeto}</p>}
          </div>
        </div>
        <div>
          <DadosDoTransporte reserva={r} />
          {r.localizador && <p>{tr.localizador(r.localizador)}</p>}
          {r.detalhes && <p className="whitespace-pre-wrap">{r.detalhes}</p>}
          <p className="leve">{paraQuem(r)}</p>
          <p className="mini">{tr.cadastradaPor(nomeNaReserva(r.criadoPor))}</p>
        </div>
        <ComoChegar reserva={r} />

        {r.anexos.length > 0 && (
          <ul className="anexos">
            {r.anexos.map((a) => (
              <li key={a.id} data-testid={`anexo-${a.id}`}>
                <Icone nome="file-text" />
                <p>
                  {a.nome} <span className="mini">{ta.tamanho(a.tamanho)}</span>
                </p>
                <div className="acoes">
                  <Botao
                    tipo="suave"
                    curto
                    data-testid={`baixar-${a.id}`}
                    aria-label={ta.baixarA(a.nome)}
                    ocupado={ocupado}
                    onClick={() => props.aoBaixar(a)}
                  >
                    {ta.baixar}
                  </Botao>
                  {r.podeEditar && (
                    <Botao
                      tipo="perigo"
                      curto
                      data-testid={`apagar-anexo-${a.id}`}
                      aria-label={ta.apagarA(a.nome)}
                      ocupado={ocupado}
                      onClick={() => props.aoApagar(a)}
                    >
                      {ta.apagar}
                    </Botao>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {envio && <Progresso envio={envio} />}

        {r.podeEditar && (
          <>
            <div className="acoes">
              {/* O campo cobre o botão inteiro, transparente: continua um campo de verdade, para o teclado e para soltar
                  arquivos. */}
              <label className={`bt bt-suave bt-arquivo ${ocupado ? 'opacity-50' : ''}`}>
                <Icone nome="paperclip" />
                {ta.escolher}
                <input
                  type="file"
                  multiple
                  accept={ACEITOS}
                  data-testid={`anexar-${r.id}`}
                  aria-label={ta.anexar(r.titulo)}
                  // O WebKit não leva o Tab a campos de arquivo por padrão; tabIndex 0 o põe na ordem do teclado (C19).
                  tabIndex={0}
                  onChange={(e) => {
                    const arquivos = Array.from(e.target.files ?? []);
                    // Limpo: escolher o mesmo arquivo de novo dispara outra vez.
                    e.target.value = '';
                    props.aoEscolher(arquivos);
                  }}
                />
              </label>
            </div>
            <p className="mini">{ta.arrastar}</p>
          </>
        )}
      </div>

      {r.podeEditar && (
        <footer className="painel-pe">
          <div className="acoes">
            <Botao
              tipo="suave"
              curto
              icone="pencil"
              data-testid={`editar-reserva-${r.id}`}
              aria-label={tr.editarA(r.titulo)}
              ocupado={ocupado}
              onClick={props.aoEditar}
            >
              {tr.editar}
            </Botao>
            <Botao
              tipo="perigo"
              curto
              icone="trash-2"
              data-testid={`excluir-reserva-${r.id}`}
              aria-label={tr.excluirA(r.titulo)}
              ocupado={ocupado}
              onClick={props.aoExcluir}
            >
              {tr.excluir}
            </Botao>
          </div>
        </footer>
      )}
    </div>
  );
}

// ---- Lista ----

interface PropsLinha {
  reserva: Reserva;
  viagem: Periodo;
  /** Está no painel. */
  aberta: boolean;
  /** O formulário está sendo salvo: o painel não muda até o fim. */
  parada: boolean;
  envio: Envio | null;
  recebendo: boolean;
  soltar: HTMLAttributes<HTMLElement>;
  aoAbrir: () => void;
}

/** Uma reserva na lista do computador: abre no painel e aceita arquivos soltos nela. */
export function LinhaDaReserva({ reserva: r, viagem, aberta, parada, envio, recebendo, soltar, aoAbrir }: PropsLinha) {
  const trajeto = trajetoDe(r);
  return (
    <li data-testid={`reserva-${r.id}`} {...soltar} className={`grupo ${recebendo ? 'recebendo' : ''}`}>
      {/* O `tabIndex` explícito faz o Safari dar o foco ao botão tocado: é para ele que o foco volta. */}
      <button
        type="button"
        tabIndex={0}
        data-testid={`abrir-reserva-${r.id}`}
        aria-current={aberta || undefined}
        aria-disabled={parada || undefined}
        className="linha linha-reserva"
        onClick={() => !parada && aoAbrir()}
      >
        <IconeDoTipo tipo={r.tipo} />
        <span className="linha-texto">
          <span className="mini block">{tr.tipos[r.tipo]}</span>
          <span className="reserva-alto">
            <strong className="linha-titulo">{r.titulo}</strong>
            {r.anexos.length > 0 && (
              <span role="img" aria-label={ta.quantos(r.anexos.length)} className="clipe">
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
          {foraDasDatas(viagem, datasDaReserva(r)) && (
            <span data-testid={`fora-da-viagem-${r.id}`} className="linha-sub">
              {textos.lugares.foraDaViagem}
            </span>
          )}
          {trajeto && <span className="linha-sub">{trajeto}</span>}
          {r.localizador && <span className="linha-sub">{tr.localizador(r.localizador)}</span>}
          <span data-testid={`para-quem-${r.id}`} className="linha-sub">
            {paraQuem(r)}
          </span>
        </span>
      </button>
      {envio && (
        <div className="linha-envio">
          <Progresso envio={envio} />
        </div>
      )}
    </li>
  );
}
