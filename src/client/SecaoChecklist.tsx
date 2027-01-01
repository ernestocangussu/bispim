// O checklist da viagem (F19): a tela, igual no iPhone e no computador, e o que leva a ela: o cartão no Roteiro do iPhone e a
// linha na Visão geral do computador.
import { useRef, useState } from 'react';
import { ALCANCES, type Alcance } from '../shared/checklist';
import { textos } from '../shared/textos';
import type { ItemDoChecklist, Membro, Viagem } from './api';
import { Confirmacao } from './camadas';
import { estaFeito, estaPronto, faltam, quemFalta } from './checklist';
import { DialogoItem } from './DialogoItem';
import { antesDeDescartar, irPara } from './guarda';
import { Icone } from './icones';
import { NovoItem, PARTE_DO_NOVO } from './NovoItem';
import { caminhoDaSecao, caminhoDaViagem, navegar, voltarSeVeioDe } from './rota';
import {
  Avatar,
  Botao,
  BotaoRedondo,
  enterUmaVezNosBotoes,
  Link,
  seletorDe,
  useFoco,
  useMensagens,
  useTrava,
} from './ui';
import type { Checklist } from './useChecklist';

const t = textos.checklist;
const noop = () => {};

function resumo(itens: ItemDoChecklist[], conta: string): string {
  if (itens.length === 0) return t.semItens;
  const { voce, grupo } = faltam(itens, conta);
  return voce + grupo === 0 ? t.tudoPronto : t.faltam(voce, grupo);
}

/** Aparece sempre no Roteiro. Com a leitura a caminho ou com falha, só o título: não se sabe o que falta. */
export function CartaoDoChecklist({
  viagemId,
  conta,
  checklist: { itens, velho },
}: {
  viagemId: string;
  conta: string;
  checklist: Checklist;
}) {
  return (
    <Link
      para={caminhoDaSecao(viagemId, 'checklist', false)}
      foco
      data-testid="cartao-checklist"
      className="cartao cartao-checklist"
    >
      <Icone nome="check-circle" />
      <span className="linha-texto">
        <span className="linha-titulo">{textos.viagem.secoes.checklist}</span>{' '}
        {!velho && (
          // Enquanto lê, a linha já ocupa o lugar: o Roteiro não desce quando ela chega.
          <span className="linha-sub">{itens ? resumo(itens, conta) : '\u00a0'}</span>
        )}
      </span>
      <Icone nome="chevron-right" />
    </Link>
  );
}

/**
 * O que dizer do checklist em "A resolver"; null: nada falta. Sem a leitura, a linha diz isso: a falta dela quer dizer que está
 * tudo pronto.
 */
export function checklistAResolver({ itens, velho }: Checklist, conta: string): string | null {
  if (velho) return t.naoCarregou;
  if (!itens) return t.carregando;
  const { voce, grupo } = faltam(itens, conta);
  return voce + grupo === 0 ? null : t.faltam(voce, grupo);
}

/** A linha do checklist em "A resolver". */
export function LinhaDoChecklist({ viagemId, texto }: { viagemId: string; texto: string }) {
  return (
    <Link para={caminhoDaSecao(viagemId, 'checklist', true)} foco data-testid="checklist-a-resolver" className="linha">
      <span className="ladrilho tipo-outro">
        <Icone nome="check-circle" />
      </span>
      <span className="linha-texto">
        <span className="linha-titulo">{textos.viagem.secoes.checklist}</span>{' '}
        <span className="linha-sub">{texto}</span>
      </span>
      <Icone nome="chevron-right" />
    </Link>
  );
}

export function VoltarAoRoteiro({ viagemId }: { viagemId: string }) {
  const para = caminhoDaViagem(viagemId, false);
  return (
    <a
      href={para}
      data-testid="voltar-ao-roteiro"
      className="voltar-ao-roteiro"
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (!voltarSeVeioDe(para)) irPara(para, () => navegar(para, { substituir: true, foco: true }));
      }}
    >
      <Icone nome="chevron-left" />
      {textos.viagem.secoes.roteiro}
    </a>
  );
}

const AVATARES_MAX = 3;

/** As primeiras pessoas e quantas mais. Os nomes vão escritos para o leitor de tela. */
function Pessoas({ pessoas }: { pessoas: { id: string; nome: string }[] }) {
  const cabem = pessoas.length > AVATARES_MAX + 1 ? AVATARES_MAX : pessoas.length;
  return (
    <span className="avatares">
      {pessoas.slice(0, cabem).map((p) => (
        <Avatar key={p.id} pessoa={p} />
      ))}
      {pessoas.length > cabem && (
        <span aria-hidden="true" className="avatar avatar-mais">
          {textos.roteiro.mais(pessoas.length - cabem)}
        </span>
      )}
      <span className="so-leitor">{t.pessoas(pessoas.map((p) => p.nome))}</span>
    </span>
  );
}

/** À direita do texto: quem ainda não fez ou, em "Basta um fazer", quem fez. */
function DeQuem({ item, membros }: { item: ItemDoChecklist; membros: Membro[] }) {
  if (item.alcance === 'cada' && membros.length > 1) {
    const faltando = quemFalta(item, membros);
    return (
      <span data-testid={`quem-falta-${item.id}`} className="de-quem">
        {faltando.length === 0 ? (
          t.todos
        ) : (
          <>
            {t.falta} <Pessoas pessoas={faltando} />
          </>
        )}
      </span>
    );
  }
  const fez = item.alcance === 'grupo' && item.feitoPor;
  if (!fez) return null;
  return (
    <span className="de-quem">
      <span className="so-leitor">{t.fez} </span>
      <Pessoas pessoas={[fez.ativo ? fez : { ...fez, nome: textos.reservas.exMembro(fez.nome) }]} />
    </span>
  );
}

interface PropsLinha {
  item: ItemDoChecklist;
  conta: string;
  membros: Membro[];
  /** Uma edição ou exclusão a caminho: a folha só abre de novo quando ela terminar. */
  ocupado: boolean;
  aoMarcar: () => void;
  aoAbrir: () => void;
}

function Linha({ item, conta, membros, ocupado, aoMarcar, aoAbrir }: PropsLinha) {
  return (
    <li data-testid={`item-${item.id}`} className="item-checklist">
      <button
        type="button"
        tabIndex={0}
        role="checkbox"
        aria-checked={estaFeito(item, conta)}
        data-testid={`marcar-${item.id}`}
        className="marcar"
        onClick={aoMarcar}
      >
        <span className="circulo">{estaFeito(item, conta) && <Icone nome="check" />}</span>
        <span className="item-miolo">
          <span className="item-texto">{item.texto}</span> <DeQuem item={item} membros={membros} />
        </span>
      </button>
      {item.podeEditar && (
        <BotaoRedondo
          rotulo={t.opcoesDe(item.texto)}
          data-testid={`opcoes-item-${item.id}`}
          aria-haspopup="dialog"
          aria-disabled={ocupado || undefined}
          onClick={() => !ocupado && aoAbrir()}
        >
          <Icone nome="ellipsis" />
        </BotaoRedondo>
      )}
    </li>
  );
}

interface Props {
  /** No `/admin`: com o título da seção, que no iPhone está no alto da tela. */
  noComputador: boolean;
  viagem: Viagem;
  conta: string;
  lendoViagem: boolean;
  checklist: Checklist;
}

/** A tela do checklist. As marcas continuam fora dela (marcas-do-checklist.ts); o item novo e a edição, em useSalvamento. */
export function SecaoChecklist({ noComputador, viagem, conta, lendoViagem, checklist }: Props) {
  const { itens, velho, lendo, lerDeNovo, marcar } = checklist;
  const { membros } = viagem;
  const { erro, aviso } = useMensagens();
  const raiz = useRef<HTMLElement>(null);
  const pedirFoco = useFoco(raiz);
  const { ocupado, rodar } = useTrava();
  const [novoEm, setNovoEm] = useState<Alcance | null>(null);
  /** Como estava ao abrir a folha: uma releitura não muda o texto em edição. */
  const [aberto, setAberto] = useState<ItemDoChecklist | null>(null);
  /** O item do grupo que outra pessoa fez, à espera da confirmação. */
  const [desmarcando, setDesmarcando] = useState<ItemDoChecklist | null>(null);

  function tocar(item: ItemDoChecklist) {
    erro(null);
    const { feitoPor } = item;
    if (feitoPor && feitoPor.id !== conta) setDesmarcando(item);
    else marcar(item, !estaFeito(item, conta), feitoPor?.id);
  }

  const abrirNovo = (alcance: Alcance) =>
    antesDeDescartar(() => {
      erro(null);
      setNovoEm(alcance);
    }, PARTE_DO_NOVO);

  function fecharNovo(alcance: Alcance) {
    setNovoEm(null);
    pedirFoco([seletorDe(`adicionar-${alcance}`)], true);
  }

  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-checklist"
      ocupado={ocupado}
      onClick={() => void rodar(() => lerDeNovo().then(noop, noop))}
    >
      {t.carregarDeNovo}
    </Botao>
  );

  return (
    <section
      ref={raiz}
      data-testid="secao-checklist"
      aria-label={textos.viagem.secoes.checklist}
      aria-busy={lendoViagem || lendo || undefined}
      className="pilha checklist"
      onKeyDownCapture={noComputador ? enterUmaVezNosBotoes : undefined}
    >
      {noComputador && <h2 className="titulo-secao">{textos.viagem.secoes.checklist}</h2>}
      {!itens ? (
        velho ? (
          <div className="pilha-curta">
            <p>{t.naoCarregou}</p>
            {carregarDeNovo}
          </div>
        ) : (
          <p className="leve">{t.carregando}</p>
        )
      ) : (
        <>
          {velho ? (
            <div role="status" className="cartao pilha-curta">
              <p>{textos.viagem.desatualizada}</p>
              {carregarDeNovo}
            </div>
          ) : (
            <p className="leve">{resumo(itens, conta)}</p>
          )}
          {ALCANCES.map((alcance) => {
            const daqui = itens.filter((i) => i.alcance === alcance);
            const prontos = daqui.filter((i) => estaPronto(i, conta, membros)).length;
            return (
              <section
                key={alcance}
                data-testid={`checklist-${alcance}`}
                aria-labelledby={`checklist-${alcance}-titulo`}
              >
                <header className="checklist-alto">
                  <h3 id={`checklist-${alcance}-titulo`} className="titulo-secao">
                    {t.secoes[alcance]}
                  </h3>
                  {daqui.length > 0 && <p className="mini">{t.prontos(prontos, daqui.length)}</p>}
                  {alcance === 'cada' && <p className="mini checklist-nota">{t.oGrupoVe}</p>}
                </header>
                <ul className="grupo linhas">
                  {daqui.length === 0 && <li className="leve checklist-vazia">{t.nenhumItem}</li>}
                  {daqui.map((item) => (
                    <Linha
                      key={item.id}
                      item={item}
                      conta={conta}
                      membros={membros}
                      ocupado={checklist.ocupado(item.id)}
                      aoMarcar={() => tocar(item)}
                      aoAbrir={() => {
                        erro(null);
                        aviso(null);
                        setAberto(item);
                      }}
                    />
                  ))}
                  <li>
                    {novoEm === alcance ? (
                      <NovoItem
                        key={alcance}
                        noComputador={noComputador}
                        alcance={alcance}
                        conta={conta}
                        viagem={viagem}
                        checklist={checklist}
                        aoFechar={() => fecharNovo(alcance)}
                      />
                    ) : (
                      <button
                        type="button"
                        tabIndex={0}
                        data-testid={`adicionar-${alcance}`}
                        aria-label={t.adicionarEm(t.secoes[alcance])}
                        className="linha adicionar"
                        onClick={() => abrirNovo(alcance)}
                      >
                        <Icone nome="plus" />
                        {t.adicionar}
                      </button>
                    )}
                  </li>
                </ul>
              </section>
            );
          })}
        </>
      )}

      {aberto && (
        <DialogoItem
          key={aberto.id}
          noComputador={noComputador}
          item={aberto}
          agora={itens?.find((i) => i.id === aberto.id) ?? null}
          conta={conta}
          viagem={viagem}
          checklist={checklist}
          aoFechar={() => {
            erro(null);
            setAberto(null);
          }}
          aoExcluir={() => {
            setAberto(null);
            aviso(t.excluido);
            pedirFoco([seletorDe(`adicionar-${aberto.alcance}`), 'main']);
          }}
        />
      )}
      {desmarcando?.feitoPor && (
        <Confirmacao
          titulo={t.desmarcarDe(desmarcando.feitoPor.nome)}
          texto={t.efeitoDesmarcar(desmarcando.texto)}
          rotulo={t.desmarcar}
          perigo={false}
          ocupado={false}
          aoConfirmar={() => {
            setDesmarcando(null);
            marcar(desmarcando, false, desmarcando.feitoPor?.id);
          }}
          aoCancelar={() => setDesmarcando(null)}
        />
      )}
    </section>
  );
}
