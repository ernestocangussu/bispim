import { useLayoutEffect, useRef, useState } from 'react';
import { soDeQuemPagou, type Acerto, type Gasto, type GastoTirado, type Moeda } from '../shared/gasto';
import { textos } from '../shared/textos';
import {
  criarAcerto,
  criarGasto,
  desfazerAcerto,
  editarGasto,
  ErroApi,
  erroDaResposta,
  ErroRespostaPerdida,
  ErroSemConexao,
  ESPERA_DO_GASTO_MS,
  excluirGasto,
  lerVersoes,
  listarGastos,
  mensagemDe,
  restaurarGasto,
  type GastosDaViagem,
  type NovoAcerto,
  type NovoGasto,
} from './api';
import { Camada, Confirmacao } from './camadas';
import { DetalheDoGasto } from './DetalheDoGasto';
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
  mesmoGasto,
  minhaParte,
  nomeNaLista,
  paresAbertos,
  quando,
  separarGastos,
  tituloDoDiaDeGasto,
  type Lancamento,
} from './gastos';
import { Icone } from './icones';
import { Avatar, Botao, enterUmaVezNosBotoes, seletorDe, useFoco, useMensagens, type DestinoDeFoco } from './ui';
import { telaSemConta, useParteDaViagem, type LeituraReservas } from './useReservas';
import { useSalvamento } from './useSalvamento';

const t = textos.gastos;
const tp = t.pagamento;

interface Props extends Omit<LeituraReservas, 'ligada'> {
  /** Gastos está à vista. Fora dali, a lista continua guardada. */
  visivel: boolean;
  /** No `/admin`. */
  noComputador: boolean;
  nomeDaViagem: string;
  /** A viagem está sendo lida: esta tela também o mostra. */
  lendoViagem: boolean;
}

type Pedido =
  /** `chave`: uma por folha aberta. O fim de um salvamento só fecha a folha que o pediu. */
  | { tipo: 'novo'; chave: number }
  | { tipo: 'ver'; id: string }
  | { tipo: 'editar'; chave: number; gasto: Gasto }
  | { tipo: 'excluir' | 'restaurar'; gasto: Gasto }
  /** As contas com uma pessoa. */
  | { tipo: 'par'; outro: string }
  | ({ tipo: 'acertar'; chave: number; outro: string } & DividaDoPar)
  | { tipo: 'verAcerto'; id: string }
  | { tipo: 'desfazer'; acerto: Acerto };

/** De que é a confirmação aberta. */
const alvoDe = (p: Pedido | null) =>
  p?.tipo === 'excluir' || p?.tipo === 'restaurar' ? p.gasto.id : p?.tipo === 'desfazer' ? p.acerto.id : null;

/** O servidor pode ter gravado: a resposta se perdeu, ou o erro não veio do app. */
const incerto = (e: unknown) => e instanceof ErroRespostaPerdida || (e instanceof ErroApi && e.status >= 500);

/** O acerto gravado é o que a folha mandou? */
const mesmoAcerto = (a: Acerto, novo: NovoAcerto) => a.de === novo.de && a.para === novo.para && a.valor === novo.valor;

/** Diz que o servidor respondeu: daí em diante, só falta a releitura. */
type Chegou = () => void;

/** O que uma folha manda gravar: um gasto, novo ou corrigido, ou um pagamento. */
interface Envio<T> {
  /** A da folha. */
  chave: number;
  id: string;
  oQue: string;
  mandar: () => Promise<T>;
  /** Onde procurar o que pode ter sido gravado. */
  naLista: (lida: GastosDaViagem) => T[];
  igual: (gravado: T) => boolean;
  /** O id já existe com outros dados. */
  jaSalvo: (gravado: T) => void | Promise<void>;
  /** Resposta perdida, e a releitura não traz o que se corrigia: devolve se cuidou disso. */
  sumiu?: (lida: GastosDaViagem) => boolean;
  recusado: (e: unknown) => Promise<void>;
  /** Não deu para saber se gravou; é dito antes da releitura. */
  incerto?: () => void;
  /** Não gravou: a pessoa manda de novo. */
  semResposta: string;
  /** No começo da falha, com a folha já fechada. */
  nome?: string;
  /** Sem `nome`: o que dizer do que foi descartado e não gravou. Sem os dois, não avisa nada. */
  descartado?: string;
}

/**
 * Gastos (F05), no iPhone e no computador: quem deve a quem, os gastos em que a pessoa está e os pagamentos dela, por dia, e as folhas
 * para lançar, corrigir e marcar um pagamento. Quem lançou e quem pagou corrigem, excluem e restauram; os outros não veem os
 * botões, e a proteção de verdade é o servidor.
 */
export function SecaoGastos({ visivel, noComputador, nomeDaViagem, lendoViagem, ...leitura }: Props) {
  const { conta, viagemId } = leitura;
  const { erro, aviso } = useMensagens();
  // Só é lida quando Gastos abre pela primeira vez; daí em diante, é relida com o resto.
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
    naTela.current !== null && 'chave' in naTela.current && naTela.current.chave === chave;
  /** Se a folha ou a confirmação de onde a escrita saiu já não está aberta, a mensagem diz do que é. */
  const mensagemSobre = (nome: string, mensagem: string, aberta: boolean) =>
    aberta ? mensagem : t.sobre(nome, mensagem);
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
      envio.incerto?.();
      const lida = await lerGastos();
      if (!vivo.current) return null;
      const achado = lida && envio.naLista(lida).find((x) => x.id === envio.id);
      if (!achado) {
        if (lida && envio.sumiu?.(lida)) return null;
        const mensagem = lida ? envio.semResposta : textos.viagem.semRespostaSemAtualizar;
        if (folhaAberta(chave)) erro(mensagem);
        else if (envio.nome) erro(t.sobre(envio.nome, mensagem));
        else if (!lida) erro(textos.viagem.confiraSeSalvou(oQue, nomeDaViagem));
        else if (envio.descartado) erro(envio.descartado);
        return null;
      }
      const igual = envio.igual(achado);
      // No computador, quem está em outra seção lê também de que viagem é.
      if (igual || !noComputador) seSair(null);
      if (igual) return achado;
      await envio.jaSalvo(achado);
      return null;
    }
  }

  /** `rev` null: um gasto novo. Senão, corrige o que tem o id de `novo`. */
  function salvar(
    chave: number,
    novo: NovoGasto,
    rev: number | null,
    responder: (fim: FimDoGasto) => void,
  ): Promise<void> {
    const { id, ...dados } = novo;
    const folha = { chave, novo, rev, responder };
    return escrever(async (chegou) => {
      const gravado = await enviar<Gasto>(chegou, {
        chave,
        id,
        oQue: t.oGasto(novo.descricao),
        mandar: async () =>
          (rev === null
            ? await criarGasto(conta, viagemId, novo)
            : await editarGasto(conta, viagemId, id, { ...dados, rev })
          ).gasto,
        // O gasto que se corrige já estava na lista: só com outra `rev` ele diz algo da correção.
        naLista: (lida) => lida.gastos.filter((g) => g.rev !== rev),
        igual: (g) => mesmoGasto(g, novo),
        jaSalvo: (g) => (rev === null ? jaSalvo(g, folha) : mudouAntes(g, folha)),
        sumiu: (lida) => {
          if (rev === null || lida.gastos.some((g) => g.id === id)) return false;
          perdido(folha);
          return true;
        },
        recusado: (e) => recusado(e, folha),
        incerto: () => responder('incerto'),
        semResposta: rev === null ? t.semRespostaCriar : t.semRespostaEditar,
        // A correção descartada que não gravou deixa o gasto como estava: não há o que avisar.
        descartado: rev === null ? t.sobre(novo.descricao, t.semRespostaDescartado) : undefined,
      });
      if (!gravado) return;
      incerta.current = null;
      responder('salvo');
      if (!vivo.current) return;
      const aberta = folhaAberta(chave);
      if (aberta) setPedido(null);
      if (!gravado.excluido) {
        const feito = rev === null ? t.salvo : t.atualizado;
        await terminar(mensagemSobre(novo.descricao, feito, aberta), (l) => comGasto(l, gravado));
        return;
      }
      await lerGastos();
      if (vivo.current)
        aviso(mensagemSobre(novo.descricao, t.salvoEExcluido(nomeOuVoce(gravado.excluido.por)), aberta));
    });
  }

  function marcar(folha: { chave: number; outro: string } & DividaDoPar, novo: NovoAcerto): Promise<void> {
    const { chave, outro, moeda } = folha;
    const comPessoa = (pagamento: string) => tp.comPessoa(pagamento, nomeDe(outro), novo.de === conta);
    const nome = comPessoa(tp.nome(dinheiro(novo.valor, moeda)));
    /** Chame antes de `fechar`: com a folha já fechada, a mensagem diz de que pagamento é. */
    const sobre = (mensagem: string) => mensagemSobre(nome, mensagem, folhaAberta(chave));
    const fechar = () => {
      if (folhaAberta(chave)) setPedido(null);
    };
    /** O valor novo não entrou: mostra o que já estava gravado, e as contas de agora. */
    const jaMarcado = (gravado: Acerto | undefined) => {
      erro(sobre(gravado ? tp.jaMarcado(dinheiro(gravado.valor, gravado.moeda)) : textos.errosApi.acerto_ja_salvo));
      fechar();
    };
    return escrever(async (chegou) => {
      const gravado = await enviar<Acerto>(chegou, {
        chave,
        id: novo.id,
        oQue: comPessoa(tp.oPagamento(dinheiro(novo.valor, moeda))),
        mandar: async () => (await criarAcerto(conta, viagemId, novo)).acerto,
        naLista: (lida) => lida.acertos,
        igual: (a) => mesmoAcerto(a, novo),
        jaSalvo: jaMarcado,
        recusado: async (e) => {
          const { codigo, corpo } = e instanceof ErroApi ? e : { codigo: null, corpo: {} };
          if (codigo === 'saldo_mudou') {
            // A moeda do grupo também pode ter mudado; sem nenhuma, ninguém deve nada.
            const { divida, moeda: agora } = corpo as { divida: number; moeda: Moeda | null };
            const saldo = fraseDoSaldo(novo.de === conta ? -divida : divida, nomeDe(outro), agora ?? moeda);
            erro(sobre(tp.saldoMudou(saldo)));
            fechar();
          } else if (codigo === 'acerto_ja_salvo') jaMarcado((corpo as { acerto?: Acerto }).acerto);
          else erro(sobre(mensagemDe(e)));
          if (codigo === 'saldo_mudou' || codigo === 'acerto_ja_salvo' || codigo === 'nao_encontrado')
            await lerGastos();
        },
        semResposta: tp.semResposta,
        nome,
      });
      if (!gravado) return;
      incerta.current = null;
      if (!vivo.current) return;
      const aberta = folhaAberta(chave);
      fechar();
      if (!gravado.cancelado) {
        await terminar(aberta ? tp.marcado : tp.esteMarcado(nome), (l) => comAcerto(l, gravado));
        return;
      }
      await lerGastos();
      if (vivo.current) aviso(mensagemSobre(nome, tp.marcadoEDesfeito(nomeOuVoce(gravado.cancelado.por)), aberta));
    });
  }

  /** Uma folha de gasto que mandou salvar. */
  interface Folha {
    chave: number;
    novo: NovoGasto;
    rev: number | null;
    responder: (fim: FimDoGasto) => void;
  }

  function jaSalvo(gravado: Gasto | undefined, { chave, novo, responder }: Folha) {
    responder('ja_salvo');
    if (!folhaAberta(chave)) erro(t.sobre(novo.descricao, textos.errosApi.gasto_ja_salvo));
    else if (gravado) erro(t.jaSalvoComo(gravado.descricao, dinheiro(gravado.valor, gravado.moeda)));
    else erro(textos.errosApi.gasto_ja_salvo);
  }

  /** O gasto mudou com a folha aberta: ela mostra na hora como ele está, e mantém o texto. Quem mudou vem depois. */
  function mudouAntes(agora: Gasto, { chave, novo, responder }: Folha) {
    ajustar((l) => comGasto(l, agora));
    if (!folhaAberta(chave)) {
      erro(t.sobre(novo.descricao, textos.errosApi.gasto_mudou));
      return;
    }
    responder({ conflito: agora });
    if (agora.excluido) return;
    lerVersoes(conta, viagemId, agora.id).then(
      ({ versoes, pessoas }) => {
        // A mudança que deu nesta `rev`: já pode haver outra depois.
        const por = versoes.find((v) => v.rev === agora.rev - 1)?.por;
        const autor = pessoas.find((p) => p.id === por);
        if (autor) responder({ autor, rev: agora.rev });
      },
      () => {
        // Sem o histórico, o aviso não diz quem foi.
      },
    );
  }

  /** O gasto que se corrigia não é mais da pessoa. */
  function perdido({ chave, novo }: Folha) {
    if (folhaAberta(chave)) setPedido(null);
    if (incerta.current === chave) incerta.current = null;
    erro(t.sobre(novo.descricao, t.naoExiste));
  }

  /** O servidor recusou: a folha continua com o texto e, no que der, já mostra o que mudou. */
  async function recusado(e: unknown, folha: Folha) {
    const { responder, novo, rev } = folha;
    const { codigo, corpo } = e instanceof ErroApi ? e : { codigo: null, corpo: {} };
    const mensagem = mensagemDe(e);
    if (rev !== null && codigo === 'nao_encontrado') {
      perdido(folha);
      await lerGastos();
    } else if (!folhaAberta(folha.chave)) {
      erro(t.sobre(novo.descricao, mensagem));
      await lerGastos();
    } else if (codigo === 'gasto_mudou') {
      mudouAntes((corpo as { gasto: Gasto }).gasto, folha);
      // Sem esperar: a pessoa já pode salvar de novo.
      void lerGastos();
    } else if (codigo === 'sem_cotacao') {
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
      jaSalvo((corpo as { gasto?: Gasto }).gasto, folha);
      await lerGastos();
    } else if (codigo === 'descricao_invalida') responder({ campo: 'descricao', mensagem });
    else if (codigo === 'valor_invalido') responder({ campo: 'valor', mensagem });
    else if (codigo === 'dia_invalido') responder({ campo: 'dia', mensagem: t.form.diaInvalido });
    else {
      erro(mensagem);
      // Alguém saiu, a própria pessoa deixou de ver a viagem, ou o gasto passou a outra pessoa.
      if (codigo === 'pessoa_saiu' || codigo === 'nao_encontrado' || codigo === 'sem_permissao') await lerGastos();
    }
  }

  /** Faz o que está na confirmação aberta: exclui ou restaura um gasto, ou desfaz um pagamento. */
  function confirmado(o: {
    id: string;
    /** No começo de uma mensagem. */
    nome: string;
    oQue: string;
    /** Devolve como a lista fica. */
    mandar: () => Promise<(lista: GastosDaViagem) => GastosDaViagem>;
    /** Já está como se quer? null: não está mais na lista. */
    pronto: (lida: GastosDaViagem) => boolean | null;
    feito: string;
    /** O mesmo, com a confirmação já fechada. Sem ele, `feito` com o nome na frente. */
    feitoFechada?: string;
    naoExiste: string;
    mensagem?: (e: unknown) => string;
    /** Descartada pela pessoa, sem resposta, e a releitura mostra que não gravou: não avisa nada. */
    calaSeDescartada?: boolean;
  }) {
    const mensagemDoErro = (e: unknown) => (o.mensagem ?? mensagemDe)(erroDaResposta(e));
    // Depois dos 10 s, a pessoa pode ter fechado a confirmação e aberto outra coisa.
    const aberta = () => alvoDe(naTela.current) === o.id;
    const sobre = (mensagem: string) => mensagemSobre(o.nome, mensagem, aberta());
    const fecharConfirmacao = () => {
      if (aberta()) setPedido(null);
    };
    void escrever(async (chegou) => {
      let mudar: ((lista: GastosDaViagem) => GastosDaViagem) | undefined;
      try {
        mudar = await gravar(o.mandar, o.oQue);
        chegou();
      } catch (e) {
        if (!vivo.current || telaSemConta(e)) return;
        if (e instanceof ErroSemConexao) {
          erro(sobre(mensagemDe(e)));
          return;
        }
        if (!incerto(e)) chegou();
        const lida = await lerGastos();
        if (!vivo.current) return;
        const pronto = lida && o.pronto(lida);
        if (!pronto) {
          const sumiu = lida !== null && pronto === null;
          const p = naTela.current;
          const descartada = !aberta() && !(p?.tipo === 'ver' && p.id === o.id);
          if (o.calaSeDescartada && descartada && incerto(e) && pronto === false) return;
          if (sumiu) erro(sobre(o.naoExiste));
          else erro(sobre(!lida && incerto(e) ? textos.viagem.semRespostaSemAtualizar : mensagemDoErro(e)));
          // Com a resposta perdida, dá para tentar de novo daqui; nas recusas, a tela estava velha.
          if (!incerto(e) || sumiu) fecharConfirmacao();
          return;
        }
        seSair(null);
      }
      if (!vivo.current) return;
      const feito = !aberta() && o.feitoFechada ? o.feitoFechada : sobre(o.feito);
      fecharConfirmacao();
      await terminar(feito, mudar);
    });
  }

  const excluir = (g: Gasto) =>
    confirmado({
      id: g.id,
      nome: g.descricao,
      oQue: t.oGasto(g.descricao),
      mandar: async () => {
        await excluirGasto(conta, viagemId, g.id, g.rev);
        return (l) => comGasto(l, { ...g, rev: g.rev + 1, excluido: { por: conta, em: Date.now() } });
      },
      pronto: (lida) => {
        const agora = lida.gastos.find((x) => x.id === g.id);
        return agora ? agora.excluido !== null : null;
      },
      feito: t.excluido,
      naoExiste: t.naoExiste,
    });

  const restaurar = (g: Gasto) =>
    confirmado({
      id: g.id,
      nome: g.descricao,
      oQue: t.oGasto(g.descricao),
      mandar: async () => {
        const { gasto } = await restaurarGasto(conta, viagemId, g.id, g.rev);
        return (l) => comGasto(l, gasto);
      },
      pronto: (lida) => {
        const agora = lida.gastos.find((x) => x.id === g.id);
        return agora ? agora.excluido === null : null;
      },
      feito: t.restaurado,
      naoExiste: t.naoExiste,
      // O gasto continua excluído, como a pessoa o deixou.
      calaSeDescartada: true,
      mensagem: (e) =>
        e instanceof ErroApi && e.codigo === 'moeda_do_grupo_mudou'
          ? t.restaurarOutraMoeda(t.moedas[g.moedaTotal], t.moedas[(e.corpo as Pick<Gasto, 'moeda'>).moeda])
          : mensagemDe(e),
    });

  function desfazer(a: Acerto) {
    const feito = a.de === conta;
    const comPessoa = (pagamento: string) => tp.comPessoa(pagamento, nomeDe(feito ? a.para : a.de), feito);
    const nome = comPessoa(tp.nome(dinheiro(a.valor, a.moeda)));
    confirmado({
      id: a.id,
      nome,
      oQue: comPessoa(tp.oPagamento(dinheiro(a.valor, a.moeda))),
      mandar: async () => {
        await desfazerAcerto(conta, viagemId, a.id);
        return (l) => comAcerto(l, { ...a, cancelado: { por: conta, em: Date.now() } });
      },
      pronto: (lida) => {
        const agora = lida.acertos.find((x) => x.id === a.id);
        return agora ? agora.cancelado !== null : null;
      },
      feito: tp.desfeito,
      feitoFechada: tp.esteDesfeito(nome),
      naoExiste: tp.naoExiste,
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
          {g.editado && ` · ${t.editado}`}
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
          className={`linha ${g?.excluido ? 'gasto-excluido' : ''}`}
          onClick={() => abrir({ tipo: g ? 'ver' : 'verAcerto', id })}
        >
          {g ? textoDoGasto(g) : textoDoAcerto(a)}
          <Icone nome="chevron-right" />
        </button>
      </li>
    );
  }

  /** Só o que a pessoa viu até sair do gasto. Não abre nada: ele não é mais dela. */
  const linhaDoTirado = (g: GastoTirado) => (
    <li key={g.gastoId} data-testid={`gasto-tirado-${g.gastoId}`} className="linha">
      <span className="linha-texto">
        <strong className="linha-titulo">{t.tirados.linha(g.porNome, g.descricao)}</strong>
        <span className="linha-sub">
          {[
            diaEMes(g.dia),
            dinheiro(g.total, g.moeda),
            g.pagou && t.tirados.vocePagou,
            g.parte === null ? t.tirados.naoDividia : t.suaParte(dinheiro(g.parte, g.moeda)),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span className="linha-sub">{quando(g.em)}</span>
      </span>
    </li>
  );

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

  const novoGasto = (
    <Botao
      icone="plus"
      curto={noComputador}
      data-testid="novo-gasto"
      onClick={() => abrir({ tipo: 'novo', chave: ++folhas.current })}
    >
      {t.novo}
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
        {!noComputador && novoGasto}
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
            {verExcluidos && <ul className="grupo linhas">{excluidos.map((gasto) => linhaDe({ gasto }))}</ul>}
          </section>
        )}
        {lista.tirados.length > 0 && (
          <section aria-labelledby="gastos-tirados">
            <h3 id="gastos-tirados" className="titulo-lista titulo-bloco">
              {t.tirados.titulo}
            </h3>
            <ul className="grupo linhas">{lista.tirados.map(linhaDoTirado)}</ul>
          </section>
        )}
      </>
    );
  }

  const visto = pedido?.tipo === 'ver' ? lista?.gastos.find((g) => g.id === pedido.id) : undefined;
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
      onKeyDownCapture={noComputador ? enterUmaVezNosBotoes : undefined}
    >
      {/* No iPhone, o título está no alto da aba. */}
      {noComputador && (
        <div className="titulo-com-acao">
          <h2 className="titulo-secao">{textos.viagem.secoes.gastos}</h2>
          {lista && novoGasto}
        </div>
      )}
      {conteudo()}

      {(pedido?.tipo === 'novo' || pedido?.tipo === 'editar') && lista && (
        <DialogoGasto
          key={pedido.chave}
          conta={conta}
          noComputador={noComputador}
          viagemId={viagemId}
          dados={lista}
          desatualizada={desatualizada}
          gasto={pedido.tipo === 'editar' ? pedido.gasto : undefined}
          ocupado={ocupado}
          liberado={liberado}
          espera={espera}
          aoSalvar={(novo, rev, responder) => salvar(pedido.chave, novo, rev, responder)}
          aoFechar={fechar}
          aoReler={reler}
          aoLimparErro={() => erro(null)}
          aoPerderViagem={() => aoPerder.current()}
        />
      )}

      {visto && lista && (
        <DetalheDoGasto
          key={visto.id}
          gasto={visto}
          conta={conta}
          viagemId={viagemId}
          pessoas={lista.pessoas}
          aoFechar={fechar}
          aoEditar={() => abrir({ tipo: 'editar', chave: ++folhas.current, gasto: visto })}
          aoExcluir={() => abrir({ tipo: 'excluir', gasto: visto })}
          aoRestaurar={() => abrir({ tipo: 'restaurar', gasto: visto })}
          aoSumir={() => {
            setPedido(null);
            erro(t.sobre(visto.descricao, t.naoExiste));
            void reler();
          }}
        />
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

      {pedido?.tipo === 'restaurar' && (
        <Confirmacao
          titulo={t.confirmarRestaurar(pedido.gasto.descricao)}
          texto={
            soDeQuemPagou(pedido.gasto.pagador, Object.keys(pedido.gasto.partes))
              ? t.efeitoRestaurarSoSeu
              : t.efeitoRestaurar
          }
          rotulo={t.botaoRestaurar}
          perigo={false}
          ocupado={ocupado}
          liberada={liberado}
          espera={espera}
          aoConfirmar={() => restaurar(pedido.gasto)}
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
          noComputador={noComputador}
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
