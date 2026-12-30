// O gasto aberto (F05): os valores, a divisão, o histórico e, para quem pode, corrigir, excluir ou restaurar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Gasto, VersaoDoGasto } from '../shared/gasto';
import { textos } from '../shared/textos';
import { ErroApi, lerVersoes, type GastosDaViagem, type HistoricoDoGasto } from './api';
import { Camada } from './camadas';
import { diaPorExtensoComAno } from './datas';
import { convertido, dinheiro, editouSemMudar, nomeNaLista, oQueMudou, quando } from './gastos';
import { Botao } from './ui';
import { telaSemConta } from './useReservas';

const t = textos.gastos;
const th = t.historico;

interface Props {
  gasto: Gasto;
  conta: string;
  viagemId: string;
  pessoas: GastosDaViagem['pessoas'];
  aoFechar: () => void;
  aoEditar: () => void;
  aoExcluir: () => void;
  aoRestaurar: () => void;
  /** O servidor não mostra mais este gasto à pessoa. */
  aoSumir: () => void;
}

function Historico({
  gasto,
  conta,
  viagemId,
  pessoas,
  aoSumir,
}: Pick<Props, 'gasto' | 'conta' | 'viagemId' | 'pessoas' | 'aoSumir'>) {
  const { id, rev } = gasto;
  const [lido, setLido] = useState<HistoricoDoGasto | 'falhou' | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const sumir = useRef(aoSumir);
  useLayoutEffect(() => {
    sumir.current = aoSumir;
  });
  // Se o gasto muda com a folha aberta, o histórico também mudou.
  useEffect(() => {
    let vale = true;
    lerVersoes(conta, viagemId, id).then(
      (h) => vale && setLido(h),
      (e: unknown) => {
        if (!vale || telaSemConta(e)) return;
        setLido('falhou');
        if (e instanceof ErroApi && e.status === 404) sumir.current();
      },
    );
    return () => {
      vale = false;
    };
  }, [conta, viagemId, id, rev, tentativa]);

  function nomeDe(quem: string): string {
    if (quem === conta) return textos.viagem.voce;
    const naLista = pessoas.some((p) => p.id === quem) || lido === null || lido === 'falhou';
    const nome = naLista ? undefined : lido.pessoas.find((p) => p.id === quem)?.nome;
    if (nome === undefined) return nomeNaLista(pessoas, quem);
    // A lista traz os membros e quem está no gasto: quem só está no histórico já saiu da viagem. Quem está no gasto e falta
    // nela entrou depois da última leitura.
    const noGasto = [gasto.pagador, gasto.criadoPor, gasto.excluido?.por, ...Object.keys(gasto.partes)].includes(quem);
    return noGasto ? nome : textos.reservas.exMembro(nome);
  }
  const acaoDe = ({ acao, antes, depois }: VersaoDoGasto) =>
    !antes ? th.incluiu : !depois ? th.tirou : th.acoes[acao];

  return (
    <section data-testid="gasto-historico" aria-labelledby="historico-do-gasto">
      <h3 id="historico-do-gasto" className="titulo-lista titulo-bloco">
        {th.titulo}
      </h3>
      {lido === null ? (
        <p className="leve" role="status">
          {th.carregando}
        </p>
      ) : lido === 'falhou' ? (
        <div className="pilha-curta">
          <p role="alert">{th.falhou}</p>
          <Botao
            tipo="suave"
            curto
            className="self-start"
            data-testid="carregar-historico"
            onClick={() => {
              setLido(null);
              setTentativa((n) => n + 1);
            }}
          >
            {th.deNovo}
          </Botao>
        </div>
      ) : lido.versoes.length === 0 ? (
        <p className="leve">{th.nenhuma}</p>
      ) : (
        <ul className="grupo linhas">
          {lido.versoes.map((v) => (
            <li key={v.rev} data-testid={`versao-${v.rev}`} className="linha">
              <span className="linha-texto">
                <strong className="linha-titulo">
                  {v.por === conta ? th.voce : nomeDe(v.por)} {acaoDe(v)}
                </strong>
                <span className="linha-sub">
                  {quando(v.em)}
                  {editouSemMudar(v) && ` · ${th.semMudanca}`}
                </span>
                {oQueMudou(v.antes, v.depois, conta, nomeDe, id).map(({ campo, texto }) => (
                  <span key={campo} className="linha-sub mudanca-do-gasto">
                    {th.campos[campo]}: <b>{texto}</b>
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DetalheDoGasto({
  gasto,
  conta,
  viagemId,
  pessoas,
  aoFechar,
  aoEditar,
  aoExcluir,
  aoRestaurar,
  aoSumir,
}: Props) {
  const nomeDe = (id: string) => nomeNaLista(pessoas, id);
  const { excluido } = gasto;
  // A proteção de verdade é o servidor.
  const posso = gasto.criadoPor === conta || gasto.pagador === conta;
  return (
    <Camada
      tipo="folha"
      alca
      titulo={gasto.descricao}
      testid="detalhe-gasto"
      aoFechar={aoFechar}
      pe={
        posso &&
        (excluido ? (
          <Botao data-testid="restaurar-gasto" onClick={aoRestaurar}>
            {t.restaurar}
          </Botao>
        ) : (
          <>
            <Botao tipo="perigo" data-testid="excluir-gasto" onClick={aoExcluir}>
              {t.excluir}
            </Botao>
            <Botao data-testid="editar-gasto" onClick={aoEditar}>
              {t.editar}
            </Botao>
          </>
        ))
      }
    >
      <div className="pilha">
        <div>
          <p className="titulo-grande">{dinheiro(gasto.valor, gasto.moeda)}</p>
          {convertido(gasto) && <p>{convertido(gasto)}</p>}
          <p className="leve">
            {gasto.pagador === conta ? t.vocePagou : t.pagou(nomeDe(gasto.pagador))} · {diaPorExtensoComAno(gasto.dia)}
          </p>
          {excluido && (
            <p className="leve">
              {excluido.por === conta ? t.excluidoPorVoce : t.excluidoPor(nomeDe(excluido.por))} · {quando(excluido.em)}
            </p>
          )}
        </div>
        <section aria-labelledby="divisao-do-gasto">
          <h3 id="divisao-do-gasto" className="titulo-lista titulo-bloco">
            {t.divisao}
          </h3>
          <ul className="grupo linhas">
            {Object.entries(gasto.partes).map(([id, valor]) => (
              <li key={id} className="linha parte-do-gasto">
                <span className="linha-texto">
                  {nomeDe(id)}
                  {id === conta && ` (${textos.viagem.voce})`}
                </span>
                <span className="gasto-pago">{dinheiro(valor, gasto.moedaTotal)}</span>
              </li>
            ))}
          </ul>
        </section>
        <Historico gasto={gasto} conta={conta} viagemId={viagemId} pessoas={pessoas} aoSumir={aoSumir} />
        <p className="leve">{gasto.criadoPor === conta ? t.lancadoPorVoce : t.lancadoPor(nomeDe(gasto.criadoPor))}</p>
      </div>
    </Camada>
  );
}
