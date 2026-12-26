import { useLayoutEffect, useRef, useState } from 'react';
import { soDeQuemPagou, type Gasto } from '../shared/gasto';
import { textos } from '../shared/textos';
import {
  criarGasto,
  ErroApi,
  ErroRespostaPerdida,
  ErroSemConexao,
  ESPERA_DO_GASTO_MS,
  excluirGasto,
  listarGastos,
  mensagemDe,
  type GastosDaViagem,
  type NovoGasto,
} from './api';
import { Camada, Confirmacao } from './camadas';
import { DialogoGasto, type FimDoGasto } from './DialogoGasto';
import { diaPorExtensoComAno, hojeLocal } from './datas';
import { convertido, dinheiro, minhaParte, separarGastos, tituloDoDiaDeGasto } from './gastos';
import { Icone } from './icones';
import { Botao, seletorDe, useFoco, useMensagens, type DestinoDeFoco } from './ui';
import { telaSemConta, useParteDaViagem, type LeituraReservas } from './useReservas';
import { useSalvamento } from './useSalvamento';

const t = textos.gastos;

interface Props extends Omit<LeituraReservas, 'ligada'> {
  /** A aba Gastos está à vista. Fora dela, a lista continua guardada. */
  visivel: boolean;
  nomeDaViagem: string;
  /** A viagem está sendo lida: a aba também a mostra. */
  lendoViagem: boolean;
}

type Pedido =
  /** `chave`: uma por folha aberta. O fim de um salvamento só fecha a folha que o pediu. */
  { tipo: 'novo'; chave: number } | { tipo: 'ver'; id: string } | { tipo: 'excluir'; gasto: Gasto };

/** O servidor pode ter gravado: a resposta se perdeu, ou o erro não veio do app. */
const incerto = (e: unknown) => e instanceof ErroRespostaPerdida || (e instanceof ErroApi && e.status >= 500);

/** O gasto gravado é o que a folha mandou? */
const mesmoGasto = (g: Gasto, novo: NovoGasto) =>
  g.descricao === novo.descricao &&
  g.dia === novo.dia &&
  g.moeda === novo.moeda &&
  g.valor === novo.valor &&
  g.pagador === novo.pagador &&
  g.total === novo.total &&
  (novo.moedaGrupo === null || g.moedaTotal === novo.moedaGrupo) &&
  Object.keys(g.partes).sort().join() === [...novo.pessoas].sort().join();

/**
 * Aba Gastos do iPhone (F05): os gastos em que a pessoa está, por dia, e a folha para lançar. Quem lançou e quem pagou
 * excluem; os outros não veem o botão, e a proteção de verdade é o servidor.
 */
export function GastosNoIphone({ visivel, nomeDaViagem, lendoViagem, ...leitura }: Props) {
  const { conta, viagemId } = leitura;
  const { erro, aviso } = useMensagens();
  // Só é lida quando a aba abre pela primeira vez; daí em diante, é relida com o resto.
  const [aberta, setAberta] = useState(visivel);
  if (visivel && !aberta) setAberta(true);
  const { lista, ultimaLida, falhou, desatualizada, setDesatualizada, lendo, carregar, reler, aoPerder } =
    useParteDaViagem<GastosDaViagem>(listarGastos, { ...leitura, ligada: aberta });
  const raiz = useRef<HTMLElement>(null);
  const pedirFoco = useFoco(raiz);
  const depoisDaAcao: DestinoDeFoco[] = [seletorDe('cancelar'), seletorDe('novo-gasto'), seletorDe('titulo-viagem')];
  const onde = { raiz, conta, viagemId, nomeDaViagem, listar: listarGastos };
  const { ocupado, rodar, gravar, seSair, vivo } = useSalvamento(onde, () => pedirFoco(depoisDaAcao));
  const [liberado, setLiberado] = useState(false);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const folhas = useRef(0);
  const naTela = useRef(pedido);
  useLayoutEffect(() => {
    naTela.current = pedido;
  });
  /** Depois dos 10 s do salvamento, a pessoa pode ter fechado aquela folha e aberto outra. */
  const folhaAberta = (chave: number) => naTela.current?.tipo === 'novo' && naTela.current.chave === chave;
  /** A folha cujo salvamento pode ter gravado sem a tela saber. */
  const incerta = useRef<number | null>(null);
  const [verExcluidos, setVerExcluidos] = useState(false);

  function limparMensagens() {
    erro(null);
    aviso(null);
  }

  function abrir(p: Pedido) {
    limparMensagens();
    setPedido(p);
  }

  function fechar() {
    erro(null);
    setPedido(null);
    if (incerta.current === null || !folhaAberta(incerta.current)) return;
    // O gasto descartado pode estar gravado: até a releitura dar certo, a lista não vale.
    incerta.current = null;
    setDesatualizada(true);
    void reler();
  }

  // ---- Escritas ----

  /** Relê os gastos; null se não deu (e, se a viagem sumiu, avisa quem a abriu). */
  async function lerGastos(): Promise<GastosDaViagem | null> {
    const antes = ultimaLida.current;
    try {
      return await carregar();
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return null;
      if (e instanceof ErroApi && e.status === 404) aoPerder.current();
      // Se outra leitura, mais nova, já deu certo (a do descarte), a lista vale.
      else if (ultimaLida.current === antes) setDesatualizada(true);
      return null;
    }
  }

  /** Depois de uma escrita que valeu: avisa e relê. */
  async function terminar(mensagem: string) {
    if (!vivo.current) return;
    aviso(mensagem);
    if ((await reler()) === 'velha') aviso(t.gravouSemAtualizar(mensagem));
  }

  /** A trava de uma escrita, que solta a folha ou a confirmação depois de 10 s, contando a releitura. */
  const escrever = (acao: () => Promise<void>) =>
    rodar(async () => {
      limparMensagens();
      setLiberado(false);
      const relogio = window.setTimeout(() => setLiberado(true), ESPERA_DO_GASTO_MS);
      try {
        await acao();
      } finally {
        window.clearTimeout(relogio);
      }
    });

  const nomeDe = (id: string) => {
    const pessoa = (ultimaLida.current ?? lista)?.pessoas.find((p) => p.id === id);
    if (!pessoa) return textos.convites.exMembro;
    return pessoa.ativo ? pessoa.nome : textos.reservas.exMembro(pessoa.nome);
  };

  function salvar(chave: number, novo: NovoGasto, responder: (fim: FimDoGasto) => void): Promise<void> {
    return escrever(async () => {
      let gravado: Gasto;
      const antes = incerta.current;
      // Desde o envio: depois dos 10 s, a folha pode ser descartada antes do fim.
      incerta.current = chave;
      try {
        gravado = (await gravar(() => criarGasto(conta, viagemId, novo), t.oGasto(novo.descricao))).gasto;
      } catch (e) {
        if (!vivo.current || telaSemConta(e)) return;
        if (!incerto(e)) {
          // Um envio anterior desta folha continua incerto.
          if (incerta.current === chave) incerta.current = antes;
          await recusado(e, responder);
          return;
        }
        const lida = await lerGastos();
        if (!vivo.current) return;
        const achado = lida?.gastos.find((g) => g.id === novo.id);
        if (!achado) {
          if (folhaAberta(chave)) erro(lida ? t.semRespostaCriar : textos.viagem.semRespostaSemAtualizar);
          else if (!lida) erro(textos.viagem.confiraSeSalvou(t.oGasto(novo.descricao), nomeDaViagem));
          return;
        }
        seSair(null);
        if (!mesmoGasto(achado, novo)) {
          jaSalvo(achado, responder);
          return;
        }
        gravado = achado;
      }
      incerta.current = null;
      responder('salvo');
      if (!vivo.current) return;
      if (folhaAberta(chave)) setPedido(null);
      if (!gravado.excluido) {
        await terminar(t.salvo);
        return;
      }
      await lerGastos();
      if (!vivo.current) return;
      const { por } = gravado.excluido;
      aviso(t.salvoEExcluido(por === conta ? textos.viagem.voce : nomeDe(por)));
    });
  }

  function jaSalvo(gravado: Gasto | undefined, responder: (fim: FimDoGasto) => void) {
    responder('ja_salvo');
    erro(
      gravado
        ? t.jaSalvoComo(gravado.descricao, dinheiro(gravado.valor, gravado.moeda))
        : textos.errosApi.gasto_ja_salvo,
    );
  }

  /** O servidor recusou: a folha continua com o texto e, no que der, já mostra o que mudou. */
  async function recusado(e: unknown, responder: (fim: FimDoGasto) => void) {
    const { codigo, corpo } = e instanceof ErroApi ? e : { codigo: null, corpo: {} };
    const mensagem = mensagemDe(e);
    if (codigo === 'sem_cotacao') {
      // A folha pede o valor convertido e diz por quê.
      responder('sem_cotacao');
    } else if (codigo === 'total_mudou') {
      const { total, taxaDia } = corpo as { total: number; taxaDia: string | null };
      responder({ total, taxaDia });
      erro(mensagem);
    } else if (codigo === 'moeda_do_grupo_mudou') {
      const { moeda } = corpo as Pick<Gasto, 'moeda'>;
      responder({ moeda });
      erro(t.moedaMudou(t.moedas[moeda]));
      await lerGastos();
    } else if (codigo === 'gasto_ja_salvo') {
      jaSalvo((corpo as { gasto?: Gasto }).gasto, responder);
      await lerGastos();
    } else if (codigo === 'descricao_invalida') responder({ campo: 'descricao', mensagem });
    else if (codigo === 'valor_invalido') responder({ campo: 'valor', mensagem });
    else if (codigo === 'dia_invalido') responder({ campo: 'dia', mensagem: t.form.diaInvalido });
    else {
      erro(mensagem);
      // Alguém saiu, ou a própria pessoa deixou de ver a viagem.
      if (codigo === 'pessoa_saiu' || codigo === 'nao_encontrado') await lerGastos();
    }
  }

  function excluir(g: Gasto) {
    // Depois dos 10 s, a pessoa pode ter fechado a confirmação e aberto outra coisa.
    const fecharConfirmacao = () => {
      if (naTela.current?.tipo === 'excluir' && naTela.current.gasto.id === g.id) setPedido(null);
    };
    void escrever(async () => {
      try {
        await gravar(() => excluirGasto(conta, viagemId, g.id, g.rev), t.oGasto(g.descricao));
      } catch (e) {
        if (!vivo.current || telaSemConta(e)) return;
        if (e instanceof ErroSemConexao) {
          erro(mensagemDe(e));
          return;
        }
        const lida = await lerGastos();
        if (!vivo.current) return;
        const agora = lida?.gastos.find((x) => x.id === g.id);
        if (!agora?.excluido) {
          // Com a resposta perdida, dá para tentar de novo daqui; nas recusas, a tela estava velha.
          if (!incerto(e) || (lida && !agora)) fecharConfirmacao();
          if (lida && !agora) erro(t.naoExiste);
          else erro(!lida && incerto(e) ? textos.viagem.semRespostaSemAtualizar : mensagemDe(e));
          return;
        }
        seSair(null);
      }
      if (!vivo.current) return;
      fecharConfirmacao();
      await terminar(t.excluido);
    });
  }

  // ---- Tela ----

  if (!visivel) return null;

  const pagou = (g: Gasto) => (g.pagador === conta ? t.vocePagou : t.pagou(nomeDe(g.pagador)));

  function textoDoGasto(g: Gasto) {
    const total = convertido(g);
    return (
      <span className="linha-texto">
        <span className="gasto-alto">
          <strong className="linha-titulo">{g.descricao}</strong>
          <span className="gasto-pago">{dinheiro(g.valor, g.moeda)}</span>
        </span>
        <span className="linha-sub">
          {pagou(g)} · {minhaParte(g, conta)}
        </span>
        {total && <span className="linha-sub">{total}</span>}
        {g.excluido && (
          <span className="linha-sub">
            {g.excluido.por === conta ? t.excluidoPorVoce : t.excluidoPor(nomeDe(g.excluido.por))}
          </span>
        )}
      </span>
    );
  }

  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-gastos"
      ocupado={ocupado}
      onClick={() => void rodar(async () => void (await reler()))}
    >
      {t.carregarDeNovo}
    </Botao>
  );

  function conteudo() {
    if (!lista) {
      return falhou ? (
        <div className="pilha-curta">
          <p>{t.naoCarregou}</p>
          {carregarDeNovo}
        </div>
      ) : (
        <p className="leve">{t.carregando}</p>
      );
    }
    const { dias, excluidos } = separarGastos(lista.gastos);
    const hoje = hojeLocal();
    return (
      <>
        {desatualizada && (
          <div role="status" className="cartao pilha-curta">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}
        <Botao icone="plus" data-testid="novo-gasto" onClick={() => abrir({ tipo: 'novo', chave: ++folhas.current })}>
          {t.novo}
        </Botao>
        {dias.length === 0 && !desatualizada && (
          <div data-testid="sem-gastos" className="nada">
            <Icone nome="wallet" />
            <p className="nada-titulo">{t.nenhum}</p>
            <p>{t.soEnvolvidos}</p>
          </div>
        )}
        {dias.map(({ dia, gastos }) => (
          <section key={dia} data-testid={`gastos-${dia}`} aria-labelledby={`gastos-${dia}`}>
            <h3 id={`gastos-${dia}`} className="titulo-secao titulo-bloco titulo-do-dia">
              {tituloDoDiaDeGasto(dia, hoje)}
            </h3>
            <ul className="grupo linhas">
              {gastos.map((g) => (
                <li key={g.id}>
                  <button
                    type="button"
                    tabIndex={0}
                    data-testid={`gasto-${g.id}`}
                    aria-haspopup="dialog"
                    className="linha"
                    onClick={() => abrir({ tipo: 'ver', id: g.id })}
                  >
                    {textoDoGasto(g)}
                    <Icone nome="chevron-right" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {excluidos.length > 0 && (
          <section className="pilha-curta">
            <Botao
              tipo="texto"
              curto
              className="self-start"
              icone={verExcluidos ? 'chevron-up' : 'chevron-down'}
              data-testid="gastos-excluidos"
              aria-expanded={verExcluidos}
              onClick={() => setVerExcluidos((v) => !v)}
            >
              {t.excluidos(excluidos.length)}
            </Botao>
            {verExcluidos && (
              <ul className="grupo linhas">
                {excluidos.map((g) => (
                  <li key={g.id} data-testid={`gasto-${g.id}`} className="linha gasto-excluido">
                    {textoDoGasto(g)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </>
    );
  }

  const visto = pedido?.tipo === 'ver' ? lista?.gastos.find((g) => g.id === pedido.id && !g.excluido) : undefined;

  return (
    <section
      ref={raiz}
      data-testid="gastos"
      aria-label={textos.viagem.secoes.gastos}
      aria-busy={lendoViagem || lendo || undefined}
      className="pilha lista-reservas"
    >
      {conteudo()}

      {pedido?.tipo === 'novo' && lista && (
        <DialogoGasto
          key={pedido.chave}
          conta={conta}
          viagemId={viagemId}
          dados={lista}
          ocupado={ocupado}
          liberado={liberado}
          aoSalvar={(novo, responder) => salvar(pedido.chave, novo, responder)}
          aoFechar={fechar}
          aoLimparErro={() => erro(null)}
          aoPerderViagem={() => aoPerder.current()}
        />
      )}

      {visto && (
        <Camada
          tipo="folha"
          alca
          titulo={visto.descricao}
          testid="detalhe-gasto"
          aoFechar={fechar}
          pe={
            (visto.criadoPor === conta || visto.pagador === conta) && (
              <Botao tipo="perigo" data-testid="excluir-gasto" onClick={() => abrir({ tipo: 'excluir', gasto: visto })}>
                {t.excluir}
              </Botao>
            )
          }
        >
          <div className="pilha">
            <div>
              <p className="titulo-grande">{dinheiro(visto.valor, visto.moeda)}</p>
              {convertido(visto) && <p>{convertido(visto)}</p>}
              <p className="leve">
                {pagou(visto)} · {diaPorExtensoComAno(visto.dia)}
              </p>
            </div>
            <section aria-labelledby="divisao-do-gasto">
              <h3 id="divisao-do-gasto" className="titulo-lista titulo-bloco">
                {t.divisao}
              </h3>
              <ul className="grupo linhas">
                {Object.entries(visto.partes).map(([id, valor]) => (
                  <li key={id} className="linha parte-do-gasto">
                    <span className="linha-texto">
                      {nomeDe(id)}
                      {id === conta && ` (${textos.viagem.voce})`}
                    </span>
                    <span className="gasto-pago">{dinheiro(valor, visto.moedaTotal)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <p className="leve">
              {visto.criadoPor === conta ? t.lancadoPorVoce : t.lancadoPor(nomeDe(visto.criadoPor))}
            </p>
          </div>
        </Camada>
      )}

      {pedido?.tipo === 'excluir' && (
        <Confirmacao
          titulo={t.confirmarExcluir(pedido.gasto.descricao)}
          texto={
            soDeQuemPagou(pedido.gasto.pagador, Object.keys(pedido.gasto.partes))
              ? t.efeitoExcluirSoSeu
              : t.efeitoExcluir
          }
          rotulo={t.excluir}
          ocupado={ocupado}
          liberada={liberado}
          aoConfirmar={() => excluir(pedido.gasto)}
          aoCancelar={fechar}
        />
      )}
    </section>
  );
}
