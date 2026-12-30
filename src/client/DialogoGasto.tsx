import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  converter,
  DESCRICAO_MAX,
  diaAceito,
  diasAceitos,
  MOEDAS,
  partesDe,
  repartir,
  soDeQuemPagou,
  valorAceito,
  type Gasto,
  type Moeda,
} from '../shared/gasto';
import { conferirNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { alterado } from './alterado';
import { ErroApi, lerCotacao, type Cotacao, type GastosDaViagem, type NovoGasto } from './api';
import { Camada, Confirmacao } from './camadas';
import { hojeLocal } from './datas';
import { BotaoDaDivisao, DivisaoDoGasto } from './DivisaoDoGasto';
import {
  completarNaProporcao,
  convertido,
  diaEMes,
  dinheiro,
  dividirPorValores,
  ehPorValores,
  gastoRepetido,
  lerValor,
  mesmoGasto,
  minhaParte,
  nomeNaLista,
  partesComNomes,
  passaDoMaximo,
  pessoasDoGasto,
  quemSaiu,
  quemVe,
  valorNoCampo,
  type Divisao,
} from './gastos';
import { antesDeDescartar, useTextoAberto, type FaseDoTexto } from './guarda';
import { Botao, Campo, comEnter, ErroDoCampo, seletorDe, useAoSairDoCampo, useFoco, useVivo } from './ui';
import { useTeclado } from './useTeclado';

const t = textos.gastos;
const tf = t.form;
const PARTE = 'gasto';

/** Na ordem da tela: com mais de um erro, o foco vai ao primeiro. */
const CAMPOS = ['valor', 'total', 'descricao', 'pagador', 'pessoas', 'divisao', 'dia'] as const;
type CampoDoGasto = (typeof CAMPOS)[number];
type Erros = Partial<Record<CampoDoGasto, string>>;

type Autor = { id: string; nome: string };

/** Como terminou o salvamento, no que a folha precisa saber. As mensagens gerais ficam com quem a abriu. */
export type FimDoGasto =
  | 'salvo'
  | 'sem_cotacao'
  /** Um envio anterior, com outros dados, tinha chegado: salvar de novo é outro gasto. */
  | 'ja_salvo'
  /** O servidor converteu para outro valor. */
  | { total: number; taxaDia: string | null }
  /** O grupo já divide nesta moeda. */
  | { moeda: Moeda }
  /** Não deu para saber se gravou. Pode vir outro fim depois. */
  | 'incerto'
  /** O gasto mudou com a folha aberta: como está agora. */
  | { conflito: Gasto }
  /** Quem fez o conflito desta `rev`. Vem depois dele, se deu para saber, e talvez com a folha já em outro. */
  | { autor: Autor; rev: number }
  /** A recusa é do que está num campo. */
  | { campo: CampoDoGasto; mensagem: string };

interface Props {
  conta: string;
  /** No `/admin`: Enter salva, e a data é digitada por partes. */
  noComputador: boolean;
  viagemId: string;
  dados: GastosDaViagem;
  /** A última releitura de `dados` falhou. */
  desatualizada: boolean;
  /** O gasto que se corrige, como estava quando a folha abriu; sem ele, é um gasto novo. */
  gasto?: Gasto;
  ocupado: boolean;
  /** Passaram os 10 s do salvamento: a pessoa já pode fechar. */
  liberado: boolean;
  /** Um aviso só desta folha, enquanto o salvamento não termina. */
  espera: string | null;
  /** `rev`: a do gasto que a pessoa viu; null no gasto novo. */
  aoSalvar: (novo: NovoGasto, rev: number | null, responder: (fim: FimDoGasto) => void) => Promise<void>;
  aoFechar: () => void;
  aoReler: () => Promise<unknown>;
  aoLimparErro: () => void;
  aoPerderViagem: () => void;
}

/** O total que a pessoa digita, no lugar da cotação. */
interface TotalDigitado {
  /** A do grupo, quando ela o digitou: em outra, ele não vale mais. */
  moeda: Moeda;
  /** null: ela ainda não mexeu no campo. Vazio também depois que o valor, a moeda ou o dia mudam. */
  texto: string | null;
}

/** A cotação de cada dia pedido nesta folha. */
type Cotacoes = Record<string, Cotacao | 'lendo' | 'falhou'>;

/** O total de um gasto em que ele foi digitado, como está no campo antes de a pessoa mexer. */
const totalDe = (g: Gasto): TotalDigitado => ({ moeda: g.moedaTotal, texto: null });

/** Os campos de um gasto por valores, sem conversão: as partes são o que foi digitado. */
const camposDe = (g: Gasto): Record<string, string> =>
  Object.fromEntries(Object.entries(g.partes).map(([id, parte]) => [id, valorNoCampo(parte)]));

function EscolhaDeMoeda({
  rotulo,
  prefixo,
  atual,
  ocupado,
  aoMudar,
}: {
  rotulo: string;
  prefixo: string;
  atual: Moeda;
  ocupado: boolean;
  aoMudar: (moeda: Moeda) => void;
}) {
  return (
    <div role="group" aria-label={rotulo} className="filtros moedas">
      {MOEDAS.map((m) => (
        <button
          key={m}
          type="button"
          tabIndex={0}
          data-testid={`${prefixo}-${m}`}
          aria-pressed={m === atual}
          aria-disabled={ocupado || undefined}
          onClick={() => !ocupado && aoMudar(m)}
        >
          {t.simbolos[m].trim()} {t.moedas[m]}
        </button>
      ))}
    </div>
  );
}

/** Lançar um gasto (F05), ou corrigir um. Com o resto no padrão, bastam o valor e a descrição. */
export function DialogoGasto({
  conta,
  noComputador,
  viagemId,
  dados,
  desatualizada,
  gasto,
  ocupado,
  liberado,
  espera,
  aoSalvar,
  aoFechar,
  aoReler,
  aoLimparErro,
  aoPerderViagem,
}: Props) {
  const idHtml = useId();
  const raiz = useRef<HTMLDivElement>(null);
  const vivo = useVivo();
  useTeclado();

  /** O gasto corrigido: o de quando a folha abriu ou, depois de um conflito, o de agora. */
  const [base, setBase] = useState(gasto ?? null);
  const [conflito, setConflito] = useState<{ rev: number; por: Autor | null } | null>(null);
  // Sem gasto nenhum, quem sai some da lista: fica guardado aqui, como quem saiu.
  const [conhecidas, setConhecidas] = useState(dados.pessoas);
  const novas = dados.pessoas.filter((p) => !conhecidas.some((c) => c.id === p.id));
  if (novas.length > 0) setConhecidas([...conhecidas, ...novas]);
  const sumiram = conhecidas.filter((c) => !dados.pessoas.some((p) => p.id === c.id));
  const todasAsPessoas = [...dados.pessoas, ...sumiram.map((p) => ({ ...p, ativo: false }))];
  // Quem entrou na viagem e no gasto depois da última leitura da lista (P524): fica à vista, e a folha não salva sem o nome.
  const foraDaLista = !base
    ? []
    : [...new Set([base.pagador, ...Object.keys(base.partes)])].filter(
        (id) => !todasAsPessoas.some((p) => p.id === id),
      );
  /** Uma lista que já traz uma versão mais nova do gasto, ou não o traz, não tem mais o que dizer: o servidor confere. */
  const listaVelha = dados.gastos.some((g) => g.id === base?.id && g.rev <= base.rev);
  const faltaNome = foraDaLista.length > 0 && listaVelha && !base?.excluido;
  const nomeForaDaLista = listaVelha ? tf.semNome : textos.convites.exMembro;
  // Quem já saiu da viagem só continua num gasto em que já estava.
  const pessoasPossiveis = [
    ...pessoasDoGasto(todasAsPessoas, base).map((p) => ({ id: p.id, nome: nomeNaLista(todasAsPessoas, p.id) })),
    ...foraDaLista.map((id) => ({ id, nome: nomeForaDaLista })),
  ];
  const todos = dados.pessoas.filter((p) => p.ativo).map((p) => p.id);
  /**
   * As partes gravadas de um gasto por valores e convertido, como estavam quando a folha abriu: o que foi digitado, na moeda
   * paga, não fica no banco. Nunca as de um conflito, que são a divisão de outra pessoa.
   */
  const [gravadas] = useState(() => (gasto && gasto.moeda !== gasto.moedaTotal && ehPorValores(gasto) ? gasto : null));
  const [inicial] = useState(() => ({
    valor: gasto ? valorNoCampo(gasto.valor) : '',
    moeda: gasto?.moeda ?? dados.moeda ?? ('GBP' as Moeda),
    descricao: gasto?.descricao ?? '',
    pagador: gasto?.pagador ?? conta,
    pessoas: gasto ? Object.keys(gasto.partes) : todos,
    dia: gasto?.dia ?? hojeLocal(),
    escolha: 'GBP' as Moeda,
    digitado: gasto?.informado ? totalDe(gasto) : null,
    porValores: gasto ? ehPorValores(gasto) : false,
    /** O digitado para cada pessoa, na moeda paga. Continua aqui com ela desmarcada, ou por igual. */
    partes: gasto && !gravadas && ehPorValores(gasto) ? camposDe(gasto) : ({} as Record<string, string>),
  }));
  // Vai com o pedido: repetir depois de uma resposta perdida não duplica o gasto.
  const [idDoGasto, setIdDoGasto] = useState(() => gasto?.id ?? (crypto.randomUUID() as string));
  const [form, setForm] = useState(inicial);
  /** O valor, a moeda ou o dia já mudou nesta folha: o total de antes não volta ao campo, nem com a conta de antes. */
  const [contaMudou, setContaMudou] = useState(false);
  /** Essa mudança apagou um total que estava no campo, e a pessoa ainda não escolheu de novo entre digitar e a cotação. */
  const [apagouTotal, setApagouTotal] = useState(false);
  const [erros, setErros] = useState<Erros>({});
  const [cotacoes, setCotacoes] = useState<Cotacoes>({});
  // O que uma recusa disse e a tela ainda não tinha. Vale só para o que estava na tela naquela hora.
  const [descoberta, setDescoberta] = useState<{ dados: GastosDaViagem; moeda: Moeda } | null>(null);
  const [doServidor, setDoServidor] = useState<{ chave: string; total: number; taxaDia: string | null } | null>(null);

  function mudar(parte: Partial<typeof form>, campo?: CampoDoGasto) {
    setForm((f) => ({ ...f, ...parte }));
    if (campo) setErros((e) => ({ ...e, [campo]: undefined }));
  }

  // ---- O que se divide ----

  // Alguém pode ter saído da viagem com a folha aberta. Continua à vista, e a folha não salva, até a pessoa mudar isso.
  const saiu = quemSaiu(dados.pessoas, form, base);
  const nomeDeQuemSaiu = (id: string) => todasAsPessoas.find((p) => p.id === id)?.nome ?? textos.convites.exMembro;
  const alguemSaiu = saiu.pagador !== null || saiu.divisao.length > 0;
  /** O que falta mudar por isso, em cada campo. Quem voltou à viagem não está aqui. */
  const errosDeSaida: Erros = {
    ...(saiu.pagador !== null && { pagador: tf.pagadorSaiu(nomeDeQuemSaiu(saiu.pagador)) }),
    ...(saiu.divisao.length > 0 && { pessoas: tf.divisaoSaiu(saiu.divisao.map(nomeDeQuemSaiu)) }),
  };
  /** Já tentou salvar assim: o que falta aparece nos campos. */
  const [cobrou, setCobrou] = useState(false);
  const errosNaTela: Erros = cobrou ? { ...erros, ...errosDeSaida } : erros;
  const { pagador } = form;
  const ficaram = pessoasPossiveis.map((p) => p.id).filter((id) => form.pessoas.includes(id));
  const pessoas = [...ficaram, ...saiu.divisao];
  const linhasDaDivisao = [
    ...pessoasPossiveis,
    ...saiu.divisao.map((id) => ({ id, nome: textos.reservas.exMembro(nomeDeQuemSaiu(id)) })),
  ];
  const dividido = !soDeQuemPagou(pagador, pessoas);
  const moedaConhecida = descoberta?.dados === dados ? descoberta.moeda : dados.moeda;
  const moedaGrupo = moedaConhecida ?? form.escolha;
  const converte = dividido && form.moeda !== moedaGrupo;
  const valor = lerValor(form.valor);
  /** A conta da folha é a do gasto que se corrige. */
  const mesmaContaNoDia = (dia: string) =>
    converte &&
    base?.valor === valor &&
    base.moeda === form.moeda &&
    base.dia === dia &&
    base.moedaTotal === moedaGrupo;
  const mesmaConta = mesmaContaNoDia(form.dia);
  // Digitado para outra moeda do grupo, o total não vale mais.
  const digitacao = form.digitado?.moeda === moedaGrupo ? form.digitado : null;
  /** Só no computador: o dia de quando a pessoa entrou no campo dele; null fora do campo. */
  const [diaAoEntrar, setDiaAoEntrar] = useState<string | null>(null);
  /** O dia mudou, e a pessoa ainda não saiu do campo: o total digitado continua à vista, mas não vale para salvar. */
  const diaPendente = digitacao !== null && diaAoEntrar !== null && diaAoEntrar !== form.dia;
  const mesmaContaDoTotal = diaPendente ? mesmaContaNoDia(diaAoEntrar) : mesmaConta;
  /** O total que já tinha sido digitado para esta conta. */
  const totalDeAntes = mesmaContaDoTotal && base?.informado ? valorNoCampo(base.total) : null;
  /** A conversão do gasto continua valendo, e a cotação não precisa ser lida. */
  const mantida = mesmaConta && base && (!base.informado || digitacao) ? base : null;
  const refaz = converte && !mantida;
  const diaValido = diaAceito(form.dia, Date.now());
  const cotacao = cotacoes[form.dia];
  const semCotacao = refaz && cotacao === 'falhou';
  const buscando = refaz && !digitacao && diaValido && (cotacao === undefined || cotacao === 'lendo');
  const digitando = converte && (semCotacao || digitacao !== null);
  const digitado = digitacao?.texto ?? (contaMudou ? '' : (totalDeAntes ?? ''));
  const mostraAntes = digitando && base?.informado && (!mesmaContaDoTotal || contaMudou);
  /** O campo está vazio porque a conta mudou: a folha diz o que fazer. Sem cotação, o aviso dela já diz. */
  const pedeTotal = digitando && !semCotacao && digitado === '' && (apagouTotal || mostraAntes);
  /** A pessoa tocou em "Digitar o valor": o campo recebe o foco. Aparecendo sozinho, não o tira de onde está. */
  const [pediuDigitar, setPediuDigitar] = useState(false);

  /** Muda o valor, a moeda ou o dia. O total digitado era para a conta de antes: o campo se esvazia. */
  function mudarConta(parte: Partial<Pick<typeof form, 'valor' | 'moeda' | 'dia'>>, campo: CampoDoGasto) {
    const nova = { ...form, ...parte };
    if (lerValor(nova.valor) === valor && nova.moeda === form.moeda && nova.dia === form.dia) {
      mudar(parte, campo);
      return;
    }
    esvaziarTotal(parte, campo);
  }

  function esvaziarTotal(parte: Partial<typeof form> = {}, campo?: CampoDoGasto) {
    setContaMudou(true);
    if (digitacao && digitado !== '') setApagouTotal(true);
    setPediuDigitar(false);
    mudar({ ...parte, digitado: form.digitado && { ...form.digitado, texto: '' } }, campo);
  }

  /**
   * Digitada no computador, a data passa por dias que não são o que a pessoa quer (P495): com o total digitado, ele só se
   * esvazia quando ela sai do campo, e só se o dia ficou diferente.
   */
  function decidirDia() {
    setDiaAoEntrar(null);
    if (diaPendente) esvaziarTotal();
  }
  const aoSairDoDia = useAoSairDoCampo(decidirDia);

  const chave = [valor, form.moeda, moedaGrupo, form.dia].join(' ');
  /** Pela cotação; null enquanto falta o valor ou a cotação. */
  const automatico =
    valor === null || typeof cotacao !== 'object'
      ? null
      : doServidor?.chave === chave
        ? doServidor
        : { total: converter(valor, form.moeda, moedaGrupo, cotacao), taxaDia: cotacao.taxaDia };
  const total = !converte ? valor : digitando ? lerValor(digitado) : ((mantida ?? automatico)?.total ?? null);

  // ---- Quanto cabe a cada um ----

  const pedirFoco = useFoco(raiz);
  const podeEscolher = pessoas.length > 1;
  const porValores = podeEscolher && form.porValores;
  /** A pessoa tocou em "Refazer a divisão": valem os campos, e não mais as partes gravadas. */
  const [refeita, setRefeita] = useState(false);
  const mantidas = porValores && !refeita ? gravadas : null;
  /** As partes gravadas eram deste valor, nesta moeda e entre estas pessoas. */
  const precisaRefazer =
    mantidas !== null &&
    (mantidas.valor !== valor ||
      mantidas.moeda !== form.moeda ||
      Object.keys(mantidas.partes).sort().join() !== [...pessoas].sort().join());
  const comCampos = porValores && !mantidas;
  const textoDaParte = (id: string) => (form.partes[id] ?? '').trim();
  const digitados = Object.fromEntries(pessoas.map((id) => [id, lerValor(textoDaParte(id))]));
  const invalidas = comCampos ? pessoas.filter((id) => textoDaParte(id) !== '' && digitados[id] === null) : [];
  // Falta ou passa mesmo antes de haver o total convertido: a conta é na moeda paga.
  const divisao: Divisao | null =
    comCampos && valor !== null && invalidas.length === 0
      ? dividirPorValores(valor, total ?? valor, digitados, idDoGasto)
      : null;
  const resto = divisao && 'partes' in divisao ? divisao.resto : [];
  /** O que se grava é isto, que está na tela. */
  const partes = !podeEscolher || total === null ? null : partesNaTela(total);
  function partesNaTela(total: number): Record<string, number> | null {
    if (!porValores) return partesDe({ total, pessoas }, idDoGasto);
    if (!mantidas) return divisao && 'partes' in divisao ? divisao.partes : null;
    if (precisaRefazer) return null;
    const pesos = pessoas.map((id) => mantidas.partes[id]!);
    return repartir(total, pessoas, pesos, idDoGasto);
  }
  const falta = divisao && 'falta' in divisao ? divisao.falta : null;
  /** Falta ou passa: curto, para acompanhar o que se digita. */
  const diferenca =
    falta !== null
      ? tf.faltam(dinheiro(falta, form.moeda))
      : divisao && 'passa' in divisao
        ? tf.passou(dinheiro(divisao.passa, form.moeda))
        : null;
  const problemaDaDivisao = precisaRefazer
    ? tf.precisaRefazer
    : invalidas.length > 0
      ? tf.parteInvalida
      : comCampos && pessoas.every((id) => textoDaParte(id) === '')
        ? tf.todosEmBranco
        : diferenca !== null
          ? tf.naoFecha(diferenca)
          : divisao && 'problema' in divisao
            ? tf.semResto
            : null;
  /** Já tentou salvar assim. */
  const [cobrouDivisao, setCobrouDivisao] = useState(false);
  const erroDaDivisao = cobrouDivisao ? problemaDaDivisao : null;
  /** O digitado antes de "Dividir o que falta na proporção", até a próxima mudança nos campos. */
  const [antesDaProporcao, setAntesDaProporcao] = useState<Record<string, string> | null>(null);
  /** Quem dividia antes de "Só eu", até a próxima mudança na divisão. */
  const [antesDeSoEu, setAntesDeSoEu] = useState<string[] | null>(null);

  function mudarDivisao(parte: Partial<Pick<typeof form, 'pessoas' | 'partes' | 'porValores'>>) {
    setCobrouDivisao(false);
    mudar(parte, 'pessoas');
  }

  function mudarPessoas(novas: string[]) {
    setAntesDaProporcao(null);
    setAntesDeSoEu(null);
    mudarDivisao({ pessoas: novas });
  }

  function alternarSoEu() {
    if (!soEu) {
      mudarPessoas([conta]);
      setAntesDeSoEu(ficaram);
      return;
    }
    // De novo, voltam os de antes. Aberta já só com a pessoa, marca quem estava no gasto ou, se era só dela, todos.
    const antes = (antesDeSoEu ?? inicial.pessoas).filter((id) => pessoasPossiveis.some((p) => p.id === id));
    mudarPessoas(antes.some((p) => p !== conta) ? antes : todos);
  }

  function dividirNaProporcao() {
    if (falta === null || valor === null) return;
    const completas = completarNaProporcao(valor, digitados as Record<string, number>, idDoGasto);
    setAntesDaProporcao(antesDaProporcao ?? form.partes);
    const textos = Object.entries(completas).map(([id, parte]) => [id, valorNoCampo(parte)]);
    mudarDivisao({ partes: { ...form.partes, ...(Object.fromEntries(textos) as Record<string, string>) } });
    // O botão tocado some.
    pedirFoco([seletorDe('gasto-desfazer-proporcao')]);
  }

  function desfazerProporcao() {
    if (!antesDaProporcao) return;
    mudarDivisao({ partes: antesDaProporcao });
    setAntesDaProporcao(null);
    pedirFoco([seletorDe('gasto-dividir-proporcao'), seletorDe('divisao-valores')]);
  }

  const pedidas = useRef(new Set<string>());
  const aoPerder = useRef(aoPerderViagem);
  useEffect(() => {
    aoPerder.current = aoPerderViagem;
  });
  useEffect(() => {
    const { dia } = form;
    // Um dia que falhou é pedido de novo quando a pessoa volta a ele.
    if (!refaz || !diaValido || pedidas.current.has(dia)) return;
    pedidas.current.add(dia);
    setCotacoes((c) => ({ ...c, [dia]: 'lendo' }));
    lerCotacao(conta, viagemId, dia).then(
      (lida) => vivo.current && setCotacoes((c) => ({ ...c, [dia]: lida })),
      (e: unknown) => {
        pedidas.current.delete(dia);
        if (!vivo.current) return;
        setCotacoes((c) => ({ ...c, [dia]: 'falhou' }));
        if (e instanceof ErroApi && e.status === 404) aoPerder.current();
      },
    );
  }, [refaz, diaValido, form.dia, conta, viagemId, vivo]);

  // ---- Texto não salvo ----

  const fase = useRef<FaseDoTexto>('aberto');
  const salvando = ocupado && !liberado;
  useLayoutEffect(() => {
    // O salvamento não terminou a tempo: fechar volta a perguntar.
    if (liberado && fase.current === 'salvando') fase.current = 'aberto';
  }, [liberado]);
  const mudou = alterado(inicial, form);
  useTextoAberto(
    {
      parte: PARTE,
      onde: gasto ? tf.ondeEditar : tf.onde,
      fase,
      continuaEm: () => false,
      descartar: aoFechar,
      alterado: mudou,
    },
    raiz,
    salvando,
  );

  // ---- Salvar ----

  function conferir(): Erros {
    const e: Erros = {};
    if (valor === null) e.valor = passaDoMaximo(form.valor) ? tf.valorAlto : tf.valorInvalido;
    else if (refaz && !digitando && (automatico === null || !valorAceito(automatico.total)))
      e.valor = tf.converteEmZero;
    if (digitando && (total === null || diaPendente)) e.total = tf.totalInvalido;
    const conferida = conferirNome(form.descricao, DESCRICAO_MAX);
    if ('problema' in conferida) {
      const { problema } = conferida;
      e.descricao =
        problema === 'vazio'
          ? tf.descricaoVazia
          : problema === 'longoDemais'
            ? tf.descricaoLonga
            : tf.descricaoNaoAceita;
    }
    if (pessoas.length === 0) e.pessoas = textos.errosApi.sem_pessoas;
    else if (pagador !== conta && !pessoas.includes(conta)) e.pessoas = textos.errosApi.voce_nao_esta_no_gasto;
    if (problemaDaDivisao) e.divisao = problemaDaDivisao;
    if (!diaValido) e.dia = tf.diaInvalido;
    return e;
  }

  function recusar(novos: Erros) {
    setErros(novos);
    const primeiro = CAMPOS.find((c) => novos[c] ?? errosDeSaida[c]);
    if (!primeiro) return;
    const campo = raiz.current?.querySelector(`[data-campo="${primeiro}"]`);
    const aConferir = primeiro === 'divisao' ? '[data-confira]' : '[data-saiu]';
    const alvo = campo?.querySelector<HTMLElement>(aConferir) ?? campo?.querySelector<HTMLElement>('input, select');
    alvo?.focus();
    // Só com o foco, a mensagem embaixo do campo pode ficar atrás do pé da folha.
    if (errosDeSaida[primeiro] || primeiro === 'divisao') alvo?.scrollIntoView({ block: 'center' });
  }

  /** O gasto igual a este, na pergunta; e o último que a pessoa já disse que é outro. */
  const [repetido, setRepetido] = useState<{ outro: Gasto; novo: NovoGasto } | null>(null);
  const aceito = useRef('');
  const chaveDoRepetido = (outro: Gasto, novo: NovoGasto) => [outro.id, novo.dia, novo.moeda, novo.valor].join(' ');

  const avisoSemNome = useRef<HTMLDivElement>(null);
  const [relendo, setRelendo] = useState(false);
  async function relerNomes() {
    setRelendo(true);
    await aoReler();
    if (vivo.current) setRelendo(false);
  }

  /** Um envio desta folha, com a `rev` de `base`, ficou sem resposta certa: ainda pode gravar, mesmo depois de uma releitura. */
  const emDuvida = useRef(false);

  async function salvar() {
    if (ocupado || buscando || base?.excluido) return;
    const problemas = conferir();
    // Clicou em Salvar direto do campo do dia: a saída dele só é tratada depois do clique.
    decidirDia();
    setCobrou(alguemSaiu);
    setCobrouDivisao(problemaDaDivisao !== null);
    if (faltaNome) {
      aoLimparErro();
      avisoSemNome.current?.querySelector('button')?.focus();
      avisoSemNome.current?.scrollIntoView({ block: 'center' });
      return;
    }
    if (
      alguemSaiu ||
      Object.keys(problemas).length > 0 ||
      valor === null ||
      total === null ||
      (porValores && !partes)
    ) {
      // As mensagens ficam nos campos.
      aoLimparErro();
      recusar(problemas);
      return;
    }
    setErros({});
    const novo: NovoGasto = {
      id: idDoGasto,
      descricao: form.descricao.trim(),
      dia: form.dia,
      moeda: form.moeda,
      valor,
      pagador,
      pessoas,
      moedaGrupo: dividido ? moedaGrupo : null,
      total,
      informado: digitando,
      // Quem corrige um gasto por valores diz que agora é por igual: sem isso, o servidor recusa, como a um app antigo.
      ...(porValores ? { partes } : base && ehPorValores(base) && { partes: null }),
    };
    if (base && !emDuvida.current && mesmoGasto(base, novo)) {
      // Nada a gravar: uma mudança vazia ficaria no histórico.
      fase.current = 'resolvido';
      aoFechar();
      return;
    }
    const outro = gastoRepetido(dados.gastos, novo, base);
    if (outro && aceito.current !== chaveDoRepetido(outro, novo)) {
      aoLimparErro();
      setRepetido({ outro, novo });
      return;
    }
    await enviar(novo);
  }

  const [enviando, setEnviando] = useState(false);
  async function enviar(novo: NovoGasto) {
    fase.current = 'salvando';
    setEnviando(true);
    await aoSalvar(novo, base?.rev ?? null, (fim) => {
      if (fim === 'salvo') fase.current = 'resolvido';
      else if (fim === 'sem_cotacao') setCotacoes((c) => ({ ...c, [novo.dia]: 'falhou' }));
      else if (fim === 'ja_salvo') setIdDoGasto(crypto.randomUUID());
      else if (fim === 'incerto') emDuvida.current = true;
      else if ('conflito' in fim) {
        const { conflito: agora } = fim;
        // Com outra `rev`, nenhum envio de antes grava mais.
        if (agora.rev !== base?.rev) emDuvida.current = false;
        setBase(agora);
        setConflito({ rev: agora.rev, por: null });
        // O total que estava no campo é texto da pessoa: não troca pelo de agora.
        if (digitando) mudar({ digitado: { moeda: moedaGrupo, texto: digitado } });
      } else if ('autor' in fim) setConflito((c) => (c?.rev === fim.rev ? { ...c, por: fim.autor } : c));
      else if ('moeda' in fim) setDescoberta({ dados, moeda: fim.moeda });
      else if ('total' in fim) setDoServidor({ chave, ...fim });
      else recusar({ [fim.campo]: fim.mensagem });
    });
    setEnviando(false);
    if (fase.current === 'salvando') fase.current = 'aberto';
  }

  // ---- Tela ----

  const avisoDeConflito = useRef<HTMLDivElement>(null);
  const revDoConflito = conflito?.rev;
  useEffect(() => {
    // A folha pode estar rolada, longe do aviso. O nome, que chega depois, não a rola de novo.
    if (revDoConflito !== undefined) avisoDeConflito.current?.scrollIntoView({ block: 'nearest' });
  }, [revDoConflito]);
  const tc = t.conflito;
  const nomeNoConflito = (id: string) => (foraDaLista.includes(id) ? nomeForaDaLista : nomeNaLista(todasAsPessoas, id));
  const nomeOuVoce = (id: string) => (id === conta ? textos.viagem.voce : nomeNoConflito(id));
  function textoDoConflito(g: Gasto) {
    if (g.excluido) {
      const { por } = g.excluido;
      return <p>{por === conta ? tc.excluidoPorVoce : tc.excluido(nomeNoConflito(por))}</p>;
    }
    // A parte de cada um, se a de agora ou a desta folha é por valores.
    const comPartes = porValores || [g, gasto].some((x) => x && ehPorValores(x));
    const pagou = g.pagador === conta ? t.vocePagou : t.pagou(nomeNoConflito(g.pagador));
    const agora = [
      g.descricao,
      dinheiro(g.valor, g.moeda),
      convertido(g),
      diaEMes(g.dia),
      pagou,
      tc.entre(comPartes ? partesComNomes(g, nomeOuVoce) : Object.keys(g.partes).map(nomeOuVoce)),
      minhaParte(g, conta),
    ];
    return (
      <>
        <p>
          {!conflito?.por ? tc.mudou : conflito.por.id === conta ? tc.mudouPorVoce : tc.mudouPor(conflito.por.nome)}
        </p>
        <p className="leve">{tc.agora(agora.filter(Boolean).join(' · '))}</p>
        <p className="leve">{tc.porCima}</p>
      </>
    );
  }

  const limites = diasAceitos(Date.now());
  const soEu = pessoas.length === 1 && pessoas[0] === conta;
  const envolvidos = pessoasPossiveis.filter((p) => p.id === pagador || pessoas.includes(p.id));
  const estouNele = envolvidos.some((p) => p.id === conta);
  const erroDe = (campo: CampoDoGasto) => (
    <ErroDoCampo id={`${idHtml}-${campo}`} testid={`erro-gasto-${campo}`} mensagem={errosNaTela[campo] ?? null} />
  );
  const doCampo = (campo: CampoDoGasto) => ({
    // No computador, quem lança outro em seguida já digita enquanto a lista é relida: nenhuma tecla se perde.
    readOnly: ocupado && (enviando || !noComputador),
    'aria-invalid': errosNaTela[campo] !== undefined,
    'aria-describedby': errosNaTela[campo] ? `${idHtml}-${campo}` : undefined,
  });

  /** Na ordem da tela. */
  const marcadas = linhasDaDivisao.map((p) => p.id).filter((id) => pessoas.includes(id));
  // O campo mais perto da mensagem, que fica embaixo da lista.
  const ultimaMarcada = marcadas.slice(-1);
  /** Com o erro à vista, ele já diz o mesmo. */
  const situacaoDaDivisao =
    diferenca ?? (resto.length > 0 ? tf.restoInclui : problemaDaDivisao !== erroDaDivisao ? problemaDaDivisao : null);

  /** Nos campos de texto. No do dia, Enter faz só o que o navegador já faz. */
  const aoTeclar = noComputador ? comEnter(() => void salvar()) : undefined;

  const folha = (
    <Camada
      tipo="folha"
      titulo={gasto ? t.editar : t.novo}
      testid="dialogo-gasto"
      alca
      pergunta={mudou}
      travada={salvando}
      foraFecha={false}
      espera={espera}
      aoFechar={() => antesDeDescartar(aoFechar, PARTE)}
      pe={
        <div className="pe-do-gasto">
          <p data-testid="gasto-quem-ve" aria-live="polite" className="leve">
            {pessoas.length === 0
              ? textos.errosApi.sem_pessoas
              : estouNele
                ? quemVe(envolvidos.map((p) => p.nome))
                : textos.errosApi.voce_nao_esta_no_gasto}
          </p>
          <Botao
            data-testid="salvar-gasto"
            ocupado={ocupado || buscando || !!base?.excluido}
            onClick={() => void salvar()}
          >
            {tf.salvar}
          </Botao>
        </div>
      }
    >
      <div ref={raiz} className="pilha form-gasto">
        {conflito && base && (
          <div ref={avisoDeConflito} role="alert" data-testid="gasto-conflito" className="cartao pilha-curta">
            {textoDoConflito(base)}
          </div>
        )}
        {faltaNome && (
          <div ref={avisoSemNome} role="alert" data-testid="gasto-sem-nome" className="cartao pilha-curta">
            {desatualizada && <p>{textos.viagens.desatualizada}</p>}
            <p>{tf.faltaNome}</p>
            <Botao
              tipo="suave"
              curto
              className="self-start"
              data-testid="gasto-reler"
              ocupado={relendo}
              onClick={() => void relerNomes()}
            >
              {textos.viagens.tentarDeNovo}
            </Botao>
          </div>
        )}
        {alguemSaiu && (
          <div role="alert" data-testid="gasto-saiu" className="cartao">
            <p>{tf.saiu([...new Set([saiu.pagador ?? [], saiu.divisao].flat())].map(nomeDeQuemSaiu))}</p>
          </div>
        )}
        <div className="pilha-curta">
          <div data-campo="valor" className="campo-valor">
            <Campo
              rotulo={tf.valor}
              valor={form.valor}
              aoMudar={(novo) => mudarConta({ valor: novo }, 'valor')}
              testid="gasto-valor"
              aoTeclar={aoTeclar}
              extras={{
                ...doCampo('valor'),
                inputMode: 'decimal',
                placeholder: '0,00',
                // Abre com o foco aqui (camadas.tsx).
                ...{ 'data-foco-inicial': true },
              }}
            />
            {erroDe('valor')}
          </div>
          <EscolhaDeMoeda
            rotulo={tf.moeda}
            prefixo="gasto-moeda"
            atual={form.moeda}
            ocupado={ocupado}
            aoMudar={(moeda) => mudarConta({ moeda }, 'valor')}
          />
          {dividido && moedaConhecida === null && (
            <div className="pilha-curta">
              <h3 className="titulo-lista">{tf.grupoDivideEm}</h3>
              <EscolhaDeMoeda
                rotulo={tf.grupoDivideEm}
                prefixo="grupo-moeda"
                atual={form.escolha}
                ocupado={ocupado}
                aoMudar={(escolha) => mudar({ escolha }, 'valor')}
              />
              <p className="mini">{tf.grupoDivideEmAjuda}</p>
            </div>
          )}
          {converte && (
            <div className={digitando ? 'pilha-curta' : 'gasto-conversao'}>
              {mantida && !digitando ? (
                <p data-testid="gasto-convertido" className="gasto-convertido">
                  {convertido(mantida)}
                </p>
              ) : buscando ? (
                <p data-testid="gasto-convertido" className="leve" role="status">
                  {tf.buscandoCotacao}
                </p>
              ) : (
                !digitando &&
                automatico && (
                  <p data-testid="gasto-convertido" className="gasto-convertido" role="status">
                    {t.convertido(dinheiro(automatico.total, moedaGrupo), diaEMes(automatico.taxaDia ?? form.dia))}
                  </p>
                )
              )}
              {semCotacao && (
                <p data-testid="gasto-sem-cotacao" role="alert" className="erro-do-campo">
                  {tf.semCotacao}
                </p>
              )}
              {mostraAntes && (
                <p data-testid="gasto-total-antes" className="leve">
                  {tf.totalDeAntes(dinheiro(base.total, base.moedaTotal))}
                </p>
              )}
              {digitando && (
                <div data-campo="total">
                  <Campo
                    rotulo={tf.total(t.moedas[moedaGrupo])}
                    valor={digitado}
                    aoMudar={(texto) => {
                      // De volta ao de antes, não há texto a perder.
                      const deAntes = texto === totalDeAntes;
                      if (deAntes) setContaMudou(false);
                      mudar({ digitado: { moeda: moedaGrupo, texto: deAntes ? null : texto } }, 'total');
                    }}
                    testid="gasto-total"
                    aoTeclar={aoTeclar}
                    autoFocus={pediuDigitar && !semCotacao}
                    extras={{ ...doCampo('total'), inputMode: 'decimal', placeholder: '0,00' }}
                  />
                  {erroDe('total')}
                </div>
              )}
              {/* Embaixo do campo: ao sumir na primeira tecla, não o tira do lugar. */}
              {pedeTotal && (
                <p data-testid="gasto-total-pedido" role="status" className="leve">
                  {tf.confiraTotal}
                </p>
              )}
              {!semCotacao && !buscando && (
                <Botao
                  tipo="suave"
                  curto
                  className="self-start"
                  data-testid="gasto-digitar-total"
                  ocupado={ocupado}
                  onClick={() => {
                    setErros((e) => ({ ...e, valor: undefined, total: undefined }));
                    setPediuDigitar(!digitando);
                    setApagouTotal(false);
                    mudar({ digitado: digitando ? null : { moeda: moedaGrupo, texto: null } });
                  }}
                >
                  {digitando ? tf.usarCotacao : tf.digitarValor}
                </Botao>
              )}
            </div>
          )}
        </div>

        <div data-campo="descricao">
          <Campo
            rotulo={tf.descricao}
            valor={form.descricao}
            aoMudar={(descricao) => mudar({ descricao }, 'descricao')}
            testid="gasto-descricao"
            aoTeclar={aoTeclar}
            extras={doCampo('descricao')}
          />
          {erroDe('descricao')}
        </div>

        <div data-campo="pagador">
          <label className="campo">
            <span>{tf.pagador}</span>
            <select
              data-testid="gasto-pagador"
              value={pagador}
              aria-disabled={ocupado || undefined}
              aria-invalid={errosNaTela.pagador !== undefined}
              aria-describedby={errosNaTela.pagador ? `${idHtml}-pagador` : undefined}
              onChange={(e) => !ocupado && mudar({ pagador: e.target.value }, 'pessoas')}
            >
              {/* Só mostra quem estava escolhido. */}
              {saiu.pagador !== null && (
                <option value={saiu.pagador} disabled>
                  {textos.reservas.exMembro(nomeDeQuemSaiu(saiu.pagador))}
                </option>
              )}
              {pessoasPossiveis.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === conta ? `${p.nome} (${textos.viagem.voce})` : p.nome}
                </option>
              ))}
            </select>
          </label>
          {erroDe('pagador')}
        </div>

        <div role="group" aria-labelledby={`${idHtml}-entre`} data-campo="pessoas">
          <div className="titulo-com-acao">
            <h3 id={`${idHtml}-entre`} className="titulo-lista">
              {tf.divididoEntre}
            </h3>
            <Botao
              tipo="suave"
              curto
              data-testid="gasto-so-eu"
              aria-pressed={soEu}
              ocupado={ocupado}
              onClick={alternarSoEu}
            >
              {tf.soEu}
            </Botao>
          </div>
          <DivisaoDoGasto
            linhas={linhasDaDivisao.map(({ id, nome }) => ({
              id,
              nome: id === conta ? `${nome} (${textos.viagem.voce})` : nome,
              marcada: pessoas.includes(id),
              saiu: saiu.divisao.includes(id),
            }))}
            modo={!podeEscolher ? null : porValores ? 'valores' : 'igual'}
            campos={comCampos ? form.partes : null}
            moeda={form.moeda}
            partes={partes}
            moedaTotal={converte ? moedaGrupo : form.moeda}
            resto={resto}
            confira={problemaDaDivisao === null ? [] : invalidas.length > 0 ? invalidas : ultimaMarcada}
            idDoErro={erroDaDivisao ? `${idHtml}-divisao` : null}
            somenteLeitura={doCampo('divisao').readOnly}
            ocupado={ocupado}
            aoMudarModo={(sim) => mudarDivisao({ porValores: sim })}
            // Mexer em quem divide já tira da divisão quem saiu da viagem. O valor dele não passa a ninguém antes disso.
            aoMarcar={(id) => mudarPessoas(pessoas.includes(id) ? ficaram.filter((x) => x !== id) : [...ficaram, id])}
            aoDigitar={(id, texto) => {
              setAntesDaProporcao(null);
              mudarDivisao({ partes: { ...form.partes, [id]: texto } });
            }}
            aoTeclar={aoTeclar}
          >
            {erroDe('pessoas')}
            {situacaoDaDivisao && (
              <p data-testid="gasto-divisao-situacao" role="status" className={diferenca ? 'nao-fecha' : 'leve'}>
                {situacaoDaDivisao}
              </p>
            )}
            {falta !== null && (
              <BotaoDaDivisao testid="gasto-dividir-proporcao" ocupado={ocupado} aoTocar={dividirNaProporcao}>
                {tf.dividirNaProporcao}
              </BotaoDaDivisao>
            )}
            {comCampos && antesDaProporcao && (
              <BotaoDaDivisao testid="gasto-desfazer-proporcao" ocupado={ocupado} aoTocar={desfazerProporcao}>
                {tf.desfazerProporcao}
              </BotaoDaDivisao>
            )}
            {mantidas && (
              <BotaoDaDivisao
                testid="gasto-refazer-divisao"
                data-confira
                ocupado={ocupado}
                aoTocar={() => {
                  setRefeita(true);
                  setCobrouDivisao(false);
                  pedirFoco([seletorDe(`gasto-parte-${marcadas[0]}`)], true);
                }}
              >
                {tf.refazerDivisao}
              </BotaoDaDivisao>
            )}
            <ErroDoCampo id={`${idHtml}-divisao`} testid="erro-gasto-divisao" mensagem={erroDaDivisao} />
          </DivisaoDoGasto>
        </div>

        <div data-campo="dia">
          <Campo
            rotulo={tf.dia}
            tipo="date"
            valor={form.dia}
            aoMudar={(dia) => (diaAoEntrar !== null && digitacao ? mudar({ dia }, 'dia') : mudarConta({ dia }, 'dia'))}
            testid="gasto-dia"
            extras={{
              ...doCampo('dia'),
              min: limites.min,
              max: limites.max,
              // Trocar de janela tira o foco e o devolve, sem a pessoa ter saído do campo.
              onFocus: () => noComputador && setDiaAoEntrar((antes) => antes ?? form.dia),
              onBlur: (e) => document.activeElement !== e.currentTarget && aoSairDoDia(),
            }}
          />
          {erroDe('dia')}
        </div>
      </div>
    </Camada>
  );

  return (
    <>
      {folha}
      {repetido && (
        <Confirmacao
          titulo={t.repetido.titulo}
          texto={t.repetido.texto(
            repetido.outro.descricao,
            dinheiro(repetido.outro.valor, repetido.outro.moeda),
            repetido.outro.pagador === conta
              ? t.vocePagou
              : t.pagou(nomeNaLista(dados.pessoas, repetido.outro.pagador)),
          )}
          rotulo={t.repetido.salvar}
          rotuloCancelar={t.repetido.voltar}
          perigo={false}
          ocupado={ocupado}
          aoConfirmar={() => {
            if (alguemSaiu) {
              // Saiu com a pergunta aberta: a folha volta e diz o que falta.
              setRepetido(null);
              void salvar();
              return;
            }
            aceito.current = chaveDoRepetido(repetido.outro, repetido.novo);
            setRepetido(null);
            void enviar(repetido.novo);
          }}
          aoCancelar={() => setRepetido(null)}
        />
      )}
    </>
  );
}
