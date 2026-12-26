import { useLayoutEffect, useRef, useState } from 'react';
import { soDeQuemPagou, type Acerto, type Gasto, type Moeda } from '../shared/gasto';
import { textos } from '../shared/textos';
import {
  criarAcerto,
  criarGasto,
  desfazerAcerto,
  ErroApi,
  ErroRespostaPerdida,
  ErroSemConexao,
  ESPERA_DO_GASTO_MS,
  excluirGasto,
  listarGastos,
  mensagemDe,
  type GastosDaViagem,
  type NovoAcerto,
  type NovoGasto,
} from './api';
import { Camada, Confirmacao } from './camadas';
import { DialogoAcerto, type DividaDoPar } from './DialogoAcerto';
import { DialogoGasto, type FimDoGasto } from './DialogoGasto';
import { diaPorExtensoComAno, hojeLocal } from './datas';
import {
  comAcerto,
  comGasto,
  contasDoPar,
  convertido,
  diaEMes,
  dinheiro,
  fraseDoSaldo,
  minhaParte,
  nomeNaLista,
  paresAbertos,
  separarGastos,
  tituloDoDiaDeGasto,
  type Lancamento,
} from './gastos';
import { Icone } from './icones';
import { Avatar, Botao, seletorDe, useFoco, useMensagens, type DestinoDeFoco } from './ui';
import { telaSemConta, useParteDaViagem, type LeituraReservas } from './useReservas';
import { useSalvamento } from './useSalvamento';

const t = textos.gastos;
const tp = t.pagamento;

interface Props extends Omit<LeituraReservas, 'ligada'> {
  /** A aba Gastos está à vista. Fora dela, a lista continua guardada. */
  visivel: boolean;
  nomeDaViagem: string;
  /** A viagem está sendo lida: a aba também a mostra. */
  lendoViagem: boolean;
}

type Pedido =
  /** `chave`: uma por folha aberta. O fim de um salvamento só fecha a folha que o pediu. */
  | { tipo: 'novo'; chave: number }
  | { tipo: 'ver'; id: string }
  | { tipo: 'excluir'; gasto: Gasto }
  /** As contas com uma pessoa. */
  | { tipo: 'par'; outro: string }
  | ({ tipo: 'acertar'; chave: number; outro: string } & DividaDoPar)
  | { tipo: 'verAcerto'; id: string }
  | { tipo: 'desfazer'; acerto: Acerto };

/** O que a confirmação aberta tira das contas. */
const alvoDe = (p: Pedido | null) => (p?.tipo === 'excluir' ? p.gasto.id : p?.tipo === 'desfazer' ? p.acerto.id : null);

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

/** O acerto gravado é o que a folha mandou? */
const mesmoAcerto = (a: Acerto, novo: NovoAcerto) => a.de === novo.de && a.para === novo.para && a.valor === novo.valor;

/** Diz que o servidor respondeu: daí em diante, só falta a releitura. */
type Chegou = () => void;

/** Algo novo que uma folha manda gravar (um gasto, um pagamento). */
interface Envio<T> {
  /** A da folha. */
  chave: number;
  id: string;
  oQue: string;
  mandar: () => Promise<T>;
  naLista: (lida: GastosDaViagem) => T[];
  igual: (gravado: T) => boolean;
  /** O id já existe com outros dados. */
  jaSalvo: (gravado: T) => void;
  recusado: (e: unknown) => Promise<void>;
  /** Não gravou: a pessoa manda de novo. */
  semResposta: string;
}

/**
 * Aba Gastos do iPhone (F05): quem deve a quem, os gastos em que a pessoa está e os pagamentos dela, por dia, e as folhas
 * para lançar e para marcar um pagamento. Quem lançou e quem pagou excluem; os outros não veem o botão, e a proteção de
 * verdade é o servidor.
 */
export function GastosNoIphone({ visivel, nomeDaViagem, lendoViagem, ...leitura }: Props) {
  const { conta, viagemId } = leitura;
  const { erro, aviso } = useMensagens();
  // Só é lida quando a aba abre pela primeira vez; daí em diante, é relida com o resto.
  const [aberta, setAberta] = useState(visivel);
  if (visivel && !aberta) setAberta(true);
  const { lista, ultimaLida, falhou, desatualizada, setDesatualizada, lendo, carregar, reler, ajustar, aoPerder } =
    useParteDaViagem<GastosDaViagem>(listarGastos, { ...leitura, ligada: aberta });
  const raiz = useRef<HTMLElement>(null);
  const pedirFoco = useFoco(raiz);
  const depoisDaAcao: DestinoDeFoco[] = [seletorDe('cancelar'), seletorDe('novo-gasto'), seletorDe('titulo-viagem')];
  const onde = { raiz, conta, viagemId, nomeDaViagem, listar: listarGastos };
  const { ocupado, rodar, gravar, seSair, vivo } = useSalvamento(onde, () => pedirFoco(depoisDaAcao));
  const [liberado, setLiberado] = useState(false);
  /** O que estava aberto quando a escrita passou dos 10 s sem resposta. */
  const [semResposta, setSemResposta] = useState<Pedido | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const folhas = useRef(0);
  const naTela = useRef(pedido);
  useLayoutEffect(() => {
    naTela.current = pedido;
  });
  /** Depois dos 10 s do salvamento, a pessoa pode ter fechado aquela folha e aberto outra. */
  const folhaAberta = (chave: number) =>
    (naTela.current?.tipo === 'novo' || naTela.current?.tipo === 'acertar') && naTela.current.chave === chave;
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
    // O que foi descartado pode estar gravado: até a releitura dar certo, a lista não vale.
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

  /** Depois de uma escrita que valeu: avisa e relê. `mudar` já põe na lista o que foi gravado. */
  async function terminar(mensagem: string, mudar?: (lista: GastosDaViagem) => GastosDaViagem) {
    if (!vivo.current) return;
    aviso(mensagem);
    if (mudar) ajustar(mudar);
    if ((await reler()) === 'velha') aviso(t.gravouSemAtualizar(mensagem));
  }

  /**
   * A trava de uma escrita, que solta a folha ou a confirmação depois de 10 s, contando a releitura. Se até lá o servidor
   * não respondeu, ela diz que ainda está conferindo.
   */
  const escrever = (acao: (chegou: Chegou) => Promise<void>) =>
    rodar(async () => {
      limparMensagens();
      setLiberado(false);
      const aberto = naTela.current;
      let respondeu = false;
      const relogio = window.setTimeout(() => {
        setLiberado(true);
        if (!respondeu) setSemResposta(aberto);
      }, ESPERA_DO_GASTO_MS);
      try {
        await acao(() => {
          respondeu = true;
          setSemResposta(null);
        });
      } finally {
        window.clearTimeout(relogio);
        setSemResposta(null);
      }
    });

  const nomeDe = (id: string) => nomeNaLista((ultimaLida.current ?? lista)?.pessoas ?? [], id);
  const nomeOuVoce = (id: string) => (id === conta ? textos.viagem.voce : nomeDe(id));

  /**
   * Manda gravar e devolve o que o servidor gravou, mesmo que a resposta tenha se perdido. null: não gravou, ou não deu
   * para saber; a folha continua aberta, e a mensagem já está na tela.
   */
  async function enviar<T extends { id: string }>(chegou: Chegou, envio: Envio<T>): Promise<T | null> {
    const { chave, oQue } = envio;
    const antes = incerta.current;
    // Desde o envio: depois dos 10 s, a folha pode ser descartada antes do fim.
    incerta.current = chave;
    try {
      const gravado = await gravar(envio.mandar, oQue);
      chegou();
      return gravado;
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return null;
      if (!incerto(e)) {
        chegou();
        // Um envio anterior desta folha continua incerto.
        if (incerta.current === chave) incerta.current = antes;
        await envio.recusado(e);
        return null;
      }
      const lida = await lerGastos();
      if (!vivo.current) return null;
      const achado = lida && envio.naLista(lida).find((x) => x.id === envio.id);
      if (!achado) {
        if (folhaAberta(chave)) erro(lida ? envio.semResposta : textos.viagem.semRespostaSemAtualizar);
        else if (!lida) erro(textos.viagem.confiraSeSalvou(oQue, nomeDaViagem));
        return null;
      }
      seSair(null);
      if (envio.igual(achado)) return achado;
      envio.jaSalvo(achado);
      return null;
    }
  }

  function salvar(chave: number, novo: NovoGasto, responder: (fim: FimDoGasto) => void): Promise<void> {
    return escrever(async (chegou) => {
      const gravado = await enviar<Gasto>(chegou, {
        chave,
        id: novo.id,
        oQue: t.oGasto(novo.descricao),
        mandar: async () => (await criarGasto(conta, viagemId, novo)).gasto,
        naLista: (lida) => lida.gastos,
        igual: (g) => mesmoGasto(g, novo),
        jaSalvo: (g) => jaSalvo(g, responder),
        recusado: (e) => recusado(e, responder),
        semResposta: t.semRespostaCriar,
      });
      if (!gravado) return;
      incerta.current = null;
      responder('salvo');
      if (!vivo.current) return;
      if (folhaAberta(chave)) setPedido(null);
      if (!gravado.excluido) {
        await terminar(t.salvo, (l) => comGasto(l, gravado));
        return;
      }
      await lerGastos();
      if (vivo.current) aviso(t.salvoEExcluido(nomeOuVoce(gravado.excluido.por)));
    });
  }

  function marcar(folha: { chave: number; outro: string } & DividaDoPar, novo: NovoAcerto): Promise<void> {
    const { chave, outro, moeda } = folha;
    const fechar = () => {
      if (folhaAberta(chave)) setPedido(null);
    };
    /** O valor novo não entrou: mostra o que já estava gravado, e as contas de agora. */
    const jaMarcado = (gravado: Acerto | undefined) => {
      fechar();
      erro(gravado ? tp.jaMarcado(dinheiro(gravado.valor, gravado.moeda)) : textos.errosApi.acerto_ja_salvo);
    };
    return escrever(async (chegou) => {
      const gravado = await enviar<Acerto>(chegou, {
        chave,
        id: novo.id,
        oQue: tp.oPagamento(dinheiro(novo.valor, moeda)),
        mandar: async () => (await criarAcerto(conta, viagemId, novo)).acerto,
        naLista: (lida) => lida.acertos,
        igual: (a) => mesmoAcerto(a, novo),
        jaSalvo: jaMarcado,
        recusado: async (e) => {
          const { codigo, corpo } = e instanceof ErroApi ? e : { codigo: null, corpo: {} };
          if (codigo === 'saldo_mudou') {
            // A moeda do grupo também pode ter mudado; sem nenhuma, ninguém deve nada.
            const { divida, moeda: agora } = corpo as { divida: number; moeda: Moeda | null };
            fechar();
            erro(tp.saldoMudou(fraseDoSaldo(novo.de === conta ? -divida : divida, nomeDe(outro), agora ?? moeda)));
          } else if (codigo === 'acerto_ja_salvo') jaMarcado((corpo as { acerto?: Acerto }).acerto);
          else erro(mensagemDe(e));
          if (codigo === 'saldo_mudou' || codigo === 'acerto_ja_salvo' || codigo === 'nao_encontrado')
            await lerGastos();
        },
        semResposta: tp.semResposta,
      });
      if (!gravado) return;
      incerta.current = null;
      if (!vivo.current) return;
      fechar();
      if (!gravado.cancelado) {
        await terminar(tp.marcado, (l) => comAcerto(l, gravado));
        return;
      }
      await lerGastos();
      if (vivo.current) aviso(tp.marcadoEDesfeito(nomeOuVoce(gravado.cancelado.por)));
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

  /** Tira das contas o que está na confirmação aberta: exclui um gasto, ou desfaz um pagamento. */
  function tirar(o: {
    id: string;
    oQue: string;
    mandar: () => Promise<void>;
    /** Já está fora das contas? null: não está mais na lista. */
    fora: (lida: GastosDaViagem) => boolean | null;
    feito: string;
    naoExiste: string;
  }) {
    // Depois dos 10 s, a pessoa pode ter fechado a confirmação e aberto outra coisa.
    const fecharConfirmacao = () => {
      if (alvoDe(naTela.current) === o.id) setPedido(null);
    };
    void escrever(async (chegou) => {
      try {
        await gravar(o.mandar, o.oQue);
        chegou();
      } catch (e) {
        if (!vivo.current || telaSemConta(e)) return;
        if (e instanceof ErroSemConexao) {
          erro(mensagemDe(e));
          return;
        }
        if (!incerto(e)) chegou();
        const lida = await lerGastos();
        if (!vivo.current) return;
        const fora = lida && o.fora(lida);
        if (!fora) {
          const sumiu = lida !== null && fora === null;
          // Com a resposta perdida, dá para tentar de novo daqui; nas recusas, a tela estava velha.
          if (!incerto(e) || sumiu) fecharConfirmacao();
          if (sumiu) erro(o.naoExiste);
          else erro(!lida && incerto(e) ? textos.viagem.semRespostaSemAtualizar : mensagemDe(e));
          return;
        }
        seSair(null);
      }
      if (!vivo.current) return;
      fecharConfirmacao();
      await terminar(o.feito);
    });
  }

  const excluir = (g: Gasto) =>
    tirar({
      id: g.id,
      oQue: t.oGasto(g.descricao),
      mandar: () => excluirGasto(conta, viagemId, g.id, g.rev),
      fora: (lida) => {
        const agora = lida.gastos.find((x) => x.id === g.id);
        return agora ? agora.excluido !== null : null;
      },
      feito: t.excluido,
      naoExiste: t.naoExiste,
    });

  const desfazer = (a: Acerto) =>
    tirar({
      id: a.id,
      oQue: tp.oPagamento(dinheiro(a.valor, a.moeda)),
      mandar: () => desfazerAcerto(conta, viagemId, a.id),
      fora: (lida) => {
        const agora = lida.acertos.find((x) => x.id === a.id);
        return agora ? agora.cancelado !== null : null;
      },
      feito: tp.desfeito,
      naoExiste: tp.naoExiste,
    });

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

  const tituloDoAcerto = (a: Acerto) => (a.de === conta ? tp.a(nomeDe(a.para)) : tp.de(nomeDe(a.de)));

  function textoDoAcerto(a: Acerto) {
    return (
      <span className="linha-texto">
        <span className="gasto-alto">
          <strong className="linha-titulo">{tituloDoAcerto(a)}</strong>
          <span className="gasto-pago">{dinheiro(a.valor, a.moeda)}</span>
        </span>
        <span className="linha-sub">
          {a.criadoPor === conta ? tp.marcadoPorVoce : tp.marcadoPor(nomeDe(a.criadoPor))}
        </span>
        {a.cancelado && (
          <span className="linha-sub">
            {a.cancelado.por === conta ? tp.desfeitoPorVoce : tp.desfeitoPor(nomeDe(a.cancelado.por))}
          </span>
        )}
      </span>
    );
  }

  function linhaDe({ gasto: g, acerto: a }: Lancamento) {
    if (a?.cancelado) {
      return (
        <li key={a.id} data-testid={`acerto-${a.id}`} className="linha gasto-excluido">
          {textoDoAcerto(a)}
        </li>
      );
    }
    const id = (g ?? a).id;
    return (
      <li key={id}>
        <button
          type="button"
          tabIndex={0}
          data-testid={g ? `gasto-${id}` : `acerto-${id}`}
          aria-haspopup="dialog"
          className="linha"
          onClick={() => abrir({ tipo: g ? 'ver' : 'verAcerto', id })}
        >
          {g ? textoDoGasto(g) : textoDoAcerto(a)}
          <Icone nome="chevron-right" />
        </button>
      </li>
    );
  }

  /** Uma pessoa por linha; quem está quite não aparece. */
  function saldos({ moeda }: GastosDaViagem, pares: ReturnType<typeof paresAbertos>) {
    return (
      <section data-testid="meu-saldo" aria-label={t.contas}>
        {pares.length === 0 || !moeda ? (
          <p className="cartao tudo-certo">
            <Icone nome="check" />
            {t.tudoCerto}
          </p>
        ) : (
          <ul className="grupo linhas saldos">
            {pares.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  tabIndex={0}
                  data-testid={`par-${p.id}`}
                  aria-haspopup="dialog"
                  className="linha"
                  onClick={() => abrir({ tipo: 'par', outro: p.id })}
                >
                  <Avatar pessoa={p} />
                  <span className="linha-texto linha-titulo">{fraseDoSaldo(p.saldo, p.nome, moeda)}</span>
                  <Icone nome="chevron-right" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  /** O que forma o saldo com uma pessoa, e o botão de marcar o pagamento. */
  function folhaDoPar({ moeda, gastos, acertos }: GastosDaViagem, outro: string) {
    if (!moeda) return null;
    const contas = contasDoPar({ gastos, acertos }, conta, outro);
    const saldo = contas.reduce((soma, c) => soma + c.valor, 0);
    const [de, para] = saldo < 0 ? [conta, outro] : [outro, conta];
    const nome = nomeDe(outro);
    /** Quem pagou e de quem é a parte. */
    const deQuem = (g: Gasto) => `${pagou(g)} · ${g.pagador === conta ? t.par.parteDe(nome) : t.par.suaParte}`;
    return (
      <Camada
        tipo="folha"
        alca
        titulo={t.par.titulo(nome)}
        testid="detalhe-par"
        aoFechar={fechar}
        pe={
          saldo !== 0 && (
            <Botao
              data-testid={`marcar-pago-${outro}`}
              ocupado={ocupado}
              onClick={() =>
                abrir({
                  tipo: 'acertar',
                  chave: ++folhas.current,
                  outro,
                  ...{ de, para, divida: Math.abs(saldo), moeda },
                })
              }
            >
              {tp.marcar}
            </Botao>
          )
        }
      >
        <div className="pilha">
          <p data-testid="par-saldo" className="titulo-secao">
            {fraseDoSaldo(saldo, nome, moeda)}
          </p>
          <section aria-labelledby="contas-do-par">
            <h3 id="contas-do-par" className="titulo-lista titulo-bloco">
              {t.par.formam}
            </h3>
            <ul className="grupo linhas">
              {contas.map(({ gasto: g, acerto: a, valor }) => {
                const quanto = dinheiro(Math.abs(valor), moeda);
                return (
                  <li key={(g ?? a).id} data-testid={`par-item-${(g ?? a).id}`} className="linha">
                    <span className="linha-texto">
                      <span className="gasto-alto">
                        <strong className="linha-titulo">{g ? g.descricao : tituloDoAcerto(a)}</strong>
                        {/* O que diminui a dívida vai com o sinal de menos: a soma das linhas é o total. */}
                        <span className="gasto-pago">{valor < 0 === saldo < 0 ? quanto : t.par.menos(quanto)}</span>
                      </span>
                      <span className="linha-sub">
                        {diaEMes(g ? g.dia : hojeLocal(a.criadoEm))}
                        {g && ` · ${deQuem(g)}`}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </Camada>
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
    const { dias, excluidos } = separarGastos(lista);
    const pares = paresAbertos(lista, conta);
    const hoje = hojeLocal();
    return (
      <>
        {desatualizada && (
          <div role="status" className="cartao pilha-curta">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}
        {/* Uma lista que pode estar velha não diz que está tudo certo. */}
        {(pares.length > 0 || !desatualizada) && saldos(lista, pares)}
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
        {dias.map(({ dia, lancamentos }) => (
          <section key={dia} data-testid={`gastos-${dia}`} aria-labelledby={`gastos-${dia}`}>
            <h3 id={`gastos-${dia}`} className="titulo-secao titulo-bloco titulo-do-dia">
              {tituloDoDiaDeGasto(dia, hoje)}
            </h3>
            <ul className="grupo linhas">{lancamentos.map(linhaDe)}</ul>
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
  const acertoVisto =
    pedido?.tipo === 'verAcerto' ? lista?.acertos.find((a) => a.id === pedido.id && !a.cancelado) : undefined;
  /** Só na camada de onde a escrita saiu. */
  const espera = semResposta !== null && semResposta === pedido ? t.semRespostaConferindo : null;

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
          espera={espera}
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
          espera={espera}
          aoConfirmar={() => excluir(pedido.gasto)}
          aoCancelar={fechar}
        />
      )}

      {pedido?.tipo === 'par' && lista && folhaDoPar(lista, pedido.outro)}

      {pedido?.tipo === 'acertar' && (
        <DialogoAcerto
          key={pedido.chave}
          de={pedido.de}
          para={pedido.para}
          divida={pedido.divida}
          moeda={pedido.moeda}
          conta={conta}
          nome={nomeDe(pedido.outro)}
          ocupado={ocupado}
          liberado={liberado}
          espera={espera}
          aoMarcar={(novo) => marcar(pedido, novo)}
          aoFechar={fechar}
          aoLimparErro={() => erro(null)}
        />
      )}

      {acertoVisto && (
        <Camada
          tipo="folha"
          alca
          titulo={tituloDoAcerto(acertoVisto)}
          testid="detalhe-acerto"
          aoFechar={fechar}
          pe={
            <Botao
              tipo="perigo"
              data-testid="desfazer-acerto"
              onClick={() => abrir({ tipo: 'desfazer', acerto: acertoVisto })}
            >
              {tp.desfazer}
            </Botao>
          }
        >
          <div className="pilha">
            <div>
              <p className="titulo-grande">{dinheiro(acertoVisto.valor, acertoVisto.moeda)}</p>
              <p className="leve">{diaPorExtensoComAno(hojeLocal(acertoVisto.criadoEm))}</p>
            </div>
            <p className="leve">
              {acertoVisto.criadoPor === conta ? tp.marcadoPorVoce : tp.marcadoPor(nomeDe(acertoVisto.criadoPor))}
            </p>
          </div>
        </Camada>
      )}

      {pedido?.tipo === 'desfazer' && (
        <Confirmacao
          titulo={tp.confirmarDesfazer(dinheiro(pedido.acerto.valor, pedido.acerto.moeda))}
          texto={tp.efeitoDesfazer}
          rotulo={tp.botaoDesfazer}
          ocupado={ocupado}
          liberada={liberado}
          espera={espera}
          aoConfirmar={() => desfazer(pedido.acerto)}
          aoCancelar={fechar}
        />
      )}
    </section>
  );
}
