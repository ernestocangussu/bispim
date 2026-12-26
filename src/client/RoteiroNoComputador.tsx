import { Fragment, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import { textos } from '../shared/textos';
import type { Lugar, Reserva, Viagem } from './api';
import { CreditoOsm } from './CreditoOsm';
import { hojeLocal } from './datas';
import { nomeNaReserva, trajetoDe } from './DetalheReserva';
import { HorarioDoLugar } from './HorarioDoLugar';
import { horarioDaReserva, tituloDoDia } from './horarioReserva';
import { Icone, IconeDoLugar, IconeDoTipo } from './icones';
import { LinhaDoTrecho } from './LinhaDoTrecho';
import { foraDaViagem, horarioDoLugar, ondeEsta } from './lugares';
import { diasDoRoteiro, idDoItem, moverLugar, ordenarDia, type DiaDoRoteiro, type ItemDoDia } from './roteiro';
import { textoDaHospedagem } from './textos-roteiro';
import { trechosAPedir, trechosNaTela, type TrechoNaTela } from './trechos';
import { Botao, BotaoRedondo, seletorDe, useFoco, useMensagens, useTrava } from './ui';
import type { useOrdem } from './useOrdem';
import type { ParteDaViagem } from './useReservas';
import { usePedirTempos, type Tempos } from './useTempos';

const t = textos.roteiro;
const tres = textos.reservas;

interface Props {
  viagem: Viagem;
  reservas: ParteDaViagem<Reserva[]>;
  lugares: ParteDaViagem<Lugar[]>;
  ordem: ReturnType<typeof useOrdem>;
  tempos: Tempos;
  /** O dia tocado na Visão geral, que ainda não foi mostrado. */
  irAoDia: RefObject<string | null>;
}

/** O lugar que está sendo arrastado e, com o ponteiro sobre o dia dele, a posição em que cairia. */
interface Arrasto {
  dia: string;
  lugarId: string;
  para: number | null;
}

/**
 * Onde o lugar da posição `de` cai com o ponteiro na altura `y`: passa cada item em que o ponteiro entra, descendo ou
 * subindo. Assim, soltar sobre um item toma o lugar dele, e soltar entre dois fica entre os dois.
 */
function posicaoEm(lista: Element, y: number, de: number): number {
  // Só os itens: as linhas dos trechos ficam entre eles.
  const caixas = [...lista.querySelectorAll(':scope > .cartao')].map((e) => e.getBoundingClientRect());
  const abaixo = caixas.filter((c, i) => i > de && y >= c.top).length;
  const acima = caixas.filter((c, i) => i < de && y <= c.bottom).length;
  return de + abaixo - acima;
}

/**
 * Seção "Roteiro" da viagem aberta no computador (F12): cada dia com as reservas e os lugares juntos. O criador da viagem
 * muda a posição de um lugar no dia, arrastando ou pelas setas; a proteção de verdade é o servidor.
 */
export function RoteiroNoComputador({ viagem, reservas, lugares, ordem, tempos, irAoDia }: Props) {
  const souCriador = viagem.papel === 'criador';
  const { erro, aviso } = useMensagens();
  const { raiz } = ordem;
  const titulo = useRef<HTMLHeadingElement>(null);
  const pedirFoco = useFoco(raiz);
  const { ocupado, rodar } = useTrava(() => pedirFoco([titulo, 'main']));
  const [arrasto, setArrasto] = useState<Arrasto | null>(null);
  const [anuncio, setAnuncio] = useState('');

  // Um movimento não valeu, e o botão usado pode ter saído da tela (a viagem foi transferida, o lugar foi excluído).
  const { descartes } = ordem;
  const descartesVistos = useRef(descartes);
  useLayoutEffect(() => {
    if (descartesVistos.current === descartes) return;
    descartesVistos.current = descartes;
    setAnuncio('');
    pedirFoco([titulo, 'main']);
  }, [descartes, pedirFoco]);

  const idDoTitulo = (dia: string) => `roteiro-${viagem.id}-${dia}`;
  const hoje = hojeLocal();
  /** null: falta ler alguma das três listas. */
  const dias =
    reservas.lista && lugares.lista && ordem.leitura.lista
      ? diasDoRoteiro(viagem, reservas.lista, hoje, lugares.lista).map((d) => {
          const itens = ordenarDia(d.reservas, d.lugares, ordem.listaDe(d.dia));
          return { d, itens, trechos: trechosNaTela(itens, d.hospedagens, tempos.tempos) };
        })
      : null;
  usePedirTempos(
    tempos,
    trechosAPedir(
      (dias ?? []).map(({ d, trechos }) => ({ dia: d.dia, trechos })),
      hoje,
    ),
  );

  // Espera os dias aparecerem, e vale uma vez. useEffect: a tela volta ao alto, num useLayoutEffect, ao trocar de seção.
  useEffect(() => {
    const dia = irAoDia.current;
    if (!dias || dia === null) return;
    irAoDia.current = null;
    // Viagem longa não mostra os dias vazios: vale o seguinte ou, sem ele, o último.
    const alvo = dias.find(({ d }) => d.dia >= dia) ?? dias.at(-1);
    const cabeca = alvo && document.getElementById(idDoTitulo(alvo.d.dia));
    (cabeca ?? titulo.current)?.focus({ preventScroll: true });
    cabeca?.closest('section')?.scrollIntoView({ block: 'start' });
  });

  function mover(dia: string, itens: ItemDoDia[], lugar: Lugar, para: number) {
    const novos = moverLugar(itens, lugar.id, para);
    const posicao = novos.findIndex((i) => idDoItem(i) === lugar.id);
    if (ordem.conferindo || posicao === itens.findIndex((i) => idDoItem(i) === lugar.id)) return;
    erro(null);
    aviso(null);
    ordem.mover(dia, novos.map(idDoItem));
    setAnuncio(t.posicao(lugar.nome, posicao + 1, novos.length));
  }

  // ---- Arrastar ----

  function comecar(e: DragEvent<HTMLElement>, dia: string, lugar: Lugar) {
    // Sem dados, o navegador não começa o arrasto.
    e.dataTransfer.setData('text/plain', lugar.nome);
    e.dataTransfer.effectAllowed = 'move';
    const cartao = e.currentTarget.closest('li')!;
    const c = cartao.getBoundingClientRect();
    e.dataTransfer.setDragImage(cartao, e.clientX - c.left, e.clientY - c.top);
    setArrasto({ dia, lugarId: lugar.id, para: null });
  }

  /** O que o dia faz com o lugar arrastado; nada, se ele é de outro dia. */
  function receber(dia: string, itens: ItemDoDia[]) {
    const de = arrasto?.dia === dia ? itens.findIndex((i) => idDoItem(i) === arrasto.lugarId) : -1;
    const item = itens[de];
    if (!arrasto || item?.tipo !== 'lugar') return {};
    const posicao = (e: DragEvent<HTMLElement>) => posicaoEm(e.currentTarget.querySelector('ol')!, e.clientY, de);
    const mudar = (para: number | null) => {
      if (para !== arrasto.para) setArrasto({ ...arrasto, para });
    };
    const passar = (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      mudar(posicao(e));
    };
    return {
      onDragEnter: passar,
      onDragOver: passar,
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        // Passar de um item a outro também dispara este evento, e o Safari não diz para onde o ponteiro foi.
        const c = e.currentTarget.getBoundingClientRect();
        const dentro = e.clientX > c.left && e.clientX < c.right && e.clientY > c.top && e.clientY < c.bottom;
        if (!dentro) mudar(null);
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        setArrasto(null);
        mover(dia, itens, item.lugar, posicao(e));
      },
    };
  }

  // ---- Tela ----

  function itemDaReserva(r: Reserva, classe: string) {
    const trajeto = trajetoDe(r);
    return (
      <li key={r.id} data-testid={`reserva-${r.id}`} className={`cartao reserva ${classe}`}>
        <IconeDoTipo tipo={r.tipo} />
        <div>
          <p className="mini">{tres.tipos[r.tipo]}</p>
          <h4>{r.titulo}</h4>
          <p data-testid={`horario-${r.id}`} className="horario">
            {horarioDaReserva(r)}
          </p>
          {trajeto && <p>{trajeto}</p>}
          {r.pessoas.length > 0 && <p className="leve">{tres.para(r.pessoas.map(nomeNaReserva).join(', '))}</p>}
        </div>
      </li>
    );
  }

  function itemDoLugar(l: Lugar, dia: string, itens: ItemDoDia[], posicao: number, classe: string) {
    const outros = l.dias.filter((d) => d !== dia);
    const seta = (acao: 'subir' | 'descer', para: number) => {
      const testid = `${acao}-${l.id}-${dia}`;
      const parado = ordem.conferindo || para < 0 || para >= itens.length;
      return (
        <BotaoRedondo
          rotulo={t[acao](l.nome)}
          data-testid={testid}
          // E não `disabled`, que perderia o foco de quem chegou à ponta pelo teclado.
          aria-disabled={parado || undefined}
          onClick={() => {
            if (parado) return;
            mover(dia, itens, l, para);
            pedirFoco([seletorDe(testid)], true);
          }}
        >
          <Icone nome={acao === 'subir' ? 'chevron-up' : 'chevron-down'} />
        </BotaoRedondo>
      );
    };
    return (
      <li key={l.id} data-testid={`lugar-${l.id}-${dia}`} className={`cartao reserva ${classe}`}>
        <IconeDoLugar tipo={l.tipoLugar} testid={`tipo-lugar-${l.id}-${dia}`} />
        <div className="lugar-movel">
          <div>
            <h4>{l.nome}</h4>
            <HorarioDoLugar lugar={l} dia={dia} />
            {outros.length > 0 && <p className="leve">{textos.lugares.tambemEm(ondeEsta(outros))}</p>}
          </div>
          {souCriador && (
            <div className="mover">
              {seta('subir', posicao - 1)}
              {seta('descer', posicao + 1)}
              {/* Só para o ponteiro: o teclado e o leitor de tela usam as setas. */}
              <span
                draggable={!ordem.conferindo}
                aria-hidden="true"
                title={t.arraste}
                data-testid={`mover-${l.id}-${dia}`}
                className="alca"
                onDragStart={(e) => comecar(e, dia, l)}
                // Também depois de Esc ou de soltar fora: nada muda.
                onDragEnd={() => setArrasto(null)}
              >
                <Icone nome="alca" />
              </span>
            </div>
          )}
        </div>
      </li>
    );
  }

  function blocoDoDia({ d, itens, trechos }: { d: DiaDoRoteiro; itens: ItemDoDia[]; trechos: TrechoNaTela[] }) {
    const { dia } = d;
    const id = idDoTitulo(dia);
    const de = arrasto?.dia === dia ? itens.findIndex((i) => idDoItem(i) === arrasto.lugarId) : -1;
    const para = de < 0 ? null : arrasto!.para;
    /** A linha que mostra onde o lugar cai, e o próprio lugar mais claro. */
    const classeDe = (i: number) => {
      if (i === de) return 'arrastado';
      if (i !== para) return '';
      return i > de ? 'cai-depois' : 'cai-antes';
    };
    return (
      <section
        key={dia}
        data-testid={`dia-${dia}`}
        aria-labelledby={id}
        className="pilha-curta dia-do-roteiro"
        {...receber(dia, itens)}
      >
        <h3 id={id} tabIndex={-1} className="serifa titulo-dia">
          {tituloDoDia(dia)}
        </h3>
        {foraDaViagem(dia, viagem) && <p className="leve">{textos.lugares.foraDaViagem}</p>}
        {d.hospedagens.length > 0 && (
          <ul data-testid={`hospedagem-${dia}`} className="dia-hospedagens">
            {d.hospedagens.map((r) => (
              <li key={r.id}>
                <Icone nome="bed-double" />
                <p>
                  {textoDaHospedagem(r, dia)}
                  {r.pessoas.length > 0 && (
                    <span className="mini block"> {tres.para(r.pessoas.map(nomeNaReserva).join(', '))}</span>
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
        {itens.length === 0 ? (
          <p className="leve">{t.nadaNoDia}</p>
        ) : (
          <ol className="pilha-curta">
            {itens.map((item, i) => {
              const id = idDoItem(item);
              const trecho = trechos.find((x) => x.antesDe === id);
              return (
                <Fragment key={id}>
                  {trecho && <LinhaDoTrecho trecho={trecho} dia={dia} />}
                  {item.tipo === 'reserva'
                    ? itemDaReserva(item.reserva, classeDe(i))
                    : itemDoLugar(item.lugar, dia, itens, i, classeDe(i))}
                </Fragment>
              );
            })}
          </ol>
        )}
      </section>
    );
  }

  const partes = [reservas, lugares, ordem.leitura];
  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-roteiro"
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

  function conteudo() {
    if (!dias) {
      return partes.some((p) => p.lista === null && p.falhou) ? (
        <div className="pilha-curta">
          <p>{t.naoCarregou}</p>
          {carregarDeNovo}
        </div>
      ) : (
        <p className="leve">{t.carregando}</p>
      );
    }
    const comLugar = dias.flatMap(({ d }) => d.lugares);
    return (
      <>
        {partes.some((p) => p.desatualizada) && (
          <div role="status" className="cartao pilha-curta">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}
        {souCriador && comLugar.length > 0 && <p className="leve">{t.comoMover}</p>}
        {dias.length === 0 ? <p className="vazio">{t.semDias}</p> : dias.map(blocoDoDia)}
        <CreditoOsm
          lugares={comLugar}
          comHorario={dias.some(({ d }) => d.lugares.some((l) => horarioDoLugar(l, d.dia)))}
          comEstimativa={dias.some((x) => x.trechos.some((y) => y.usaAproximado))}
          comTransporte={dias.some((x) => x.trechos.some((y) => y.modo === 'transporte'))}
        />
      </>
    );
  }

  return (
    <section ref={raiz} data-testid="roteiro" aria-labelledby={`roteiro-${viagem.id}`} className="pilha">
      <h2 ref={titulo} id={`roteiro-${viagem.id}`} tabIndex={-1} className="titulo-secao">
        {t.titulo}
      </h2>
      <p role="status" data-testid="posicao-anunciada" className="so-leitor">
        {anuncio}
      </p>
      {conteudo()}
    </section>
  );
}
