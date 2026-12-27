import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  converter,
  DESCRICAO_MAX,
  diaAceito,
  diasAceitos,
  MOEDAS,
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
import {
  convertido,
  diaEMes,
  dinheiro,
  gastoRepetido,
  lerValor,
  mesmoGasto,
  minhaParte,
  nomeNaLista,
  passaDoMaximo,
  quemVe,
  valorNoCampo,
} from './gastos';
import { antesDeDescartar, useTextoAberto, type FaseDoTexto } from './guarda';
import { Botao, Campo, ErroDoCampo, useVivo } from './ui';
import { useTeclado } from './useTeclado';

const t = textos.gastos;
const tf = t.form;
const PARTE = 'gasto';

/** Na ordem da tela: com mais de um erro, o foco vai ao primeiro. */
const CAMPOS = ['valor', 'total', 'descricao', 'pessoas', 'dia'] as const;
type CampoDoGasto = (typeof CAMPOS)[number];
type Erros = Partial<Record<CampoDoGasto, string>>;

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
  /** O gasto mudou com a folha aberta: como está agora, e quem o mudou, se deu para saber. */
  | { conflito: Gasto; por: { id: string; nome: string } | null }
  /** A recusa é do que está num campo. */
  | { campo: CampoDoGasto; mensagem: string };

interface Props {
  conta: string;
  viagemId: string;
  dados: GastosDaViagem;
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
  aoLimparErro: () => void;
  aoPerderViagem: () => void;
}

/** O total que a pessoa digita, no lugar da cotação. */
interface TotalDigitado {
  /** A do grupo, quando ela o digitou: em outra, ele não vale mais. */
  moeda: Moeda;
  /** null: ela ainda não mexeu no campo. */
  texto: string | null;
  /** Digitado para a mesma conta (valor, moeda e dia) do gasto que se corrige. Se isso muda, ele não vale mais. */
  mesmaConta: boolean;
}

/** A cotação de cada dia pedido nesta folha. */
type Cotacoes = Record<string, Cotacao | 'lendo' | 'falhou'>;

/** O total de um gasto em que ele foi digitado, como está no campo antes de a pessoa mexer. */
const totalDe = (g: Gasto): TotalDigitado => ({ moeda: g.moedaTotal, texto: null, mesmaConta: true });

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
  viagemId,
  dados,
  gasto,
  ocupado,
  liberado,
  espera,
  aoSalvar,
  aoFechar,
  aoLimparErro,
  aoPerderViagem,
}: Props) {
  const idHtml = useId();
  const raiz = useRef<HTMLDivElement>(null);
  const vivo = useVivo();
  useTeclado();

  /** O gasto corrigido: o de quando a folha abriu ou, depois de um conflito, o de agora. */
  const [base, setBase] = useState(gasto ?? null);
  const [conflito, setConflito] = useState<{ id: string; nome: string } | 'alguem' | null>(null);
  // Quem já saiu da viagem só continua num gasto em que já estava.
  const pessoasPossiveis = dados.pessoas
    .filter((p) => p.ativo || (base !== null && (p.id === base.pagador || Object.hasOwn(base.partes, p.id))))
    .map((p) => ({ ...p, nome: nomeNaLista(dados.pessoas, p.id) }));
  const todos = dados.pessoas.filter((p) => p.ativo).map((p) => p.id);
  const [inicial] = useState(() => ({
    valor: gasto ? valorNoCampo(gasto.valor) : '',
    moeda: gasto?.moeda ?? dados.moeda ?? ('GBP' as Moeda),
    descricao: gasto?.descricao ?? '',
    pagador: gasto?.pagador ?? conta,
    pessoas: gasto ? Object.keys(gasto.partes) : todos,
    dia: gasto?.dia ?? hojeLocal(),
    escolha: 'GBP' as Moeda,
    digitado: gasto?.informado ? totalDe(gasto) : null,
  }));
  // Vai com o pedido: repetir depois de uma resposta perdida não duplica o gasto.
  const [idDoGasto, setIdDoGasto] = useState(() => gasto?.id ?? (crypto.randomUUID() as string));
  const [form, setForm] = useState(inicial);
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

  // Alguém pode ter saído da viagem com a folha aberta.
  const pagador = pessoasPossiveis.some((p) => p.id === form.pagador) ? form.pagador : conta;
  const pessoas = pessoasPossiveis.map((p) => p.id).filter((id) => form.pessoas.includes(id));
  const dividido = !soDeQuemPagou(pagador, pessoas);
  const moedaConhecida = descoberta?.dados === dados ? descoberta.moeda : dados.moeda;
  const moedaGrupo = moedaConhecida ?? form.escolha;
  const converte = dividido && form.moeda !== moedaGrupo;
  const valor = lerValor(form.valor);
  /** Nada do que faz a conta de `g` mudou na folha. */
  const mesmaContaDe = (g: Gasto | null) =>
    converte && g?.valor === valor && g.moeda === form.moeda && g.dia === form.dia && g.moedaTotal === moedaGrupo;
  const mesmaConta = mesmaContaDe(base);
  /** O total que já tinha sido digitado, se ainda serve; vazio, se não. */
  const totalDeAntes = mesmaConta && base?.informado ? valorNoCampo(base.total) : '';
  // Digitado para outra moeda do grupo, o total não vale mais.
  const digitacao = form.digitado?.moeda === moedaGrupo ? form.digitado : null;
  /** A conversão do gasto continua valendo, e a cotação não precisa ser lida. */
  const mantida = mesmaConta && base && (!base.informado || digitacao) ? base : null;
  const refaz = converte && !mantida;
  const diaValido = diaAceito(form.dia, Date.now());
  const cotacao = cotacoes[form.dia];
  const semCotacao = refaz && cotacao === 'falhou';
  const buscando = refaz && !digitacao && diaValido && (cotacao === undefined || cotacao === 'lendo');
  const digitando = converte && (semCotacao || digitacao !== null);
  const digitado = digitacao?.texto != null && digitacao.mesmaConta === mesmaConta ? digitacao.texto : totalDeAntes;
  /** A pessoa tocou em "Digitar o valor": o campo recebe o foco. Aparecendo sozinho, não o tira de onde está. */
  const [pediuDigitar, setPediuDigitar] = useState(false);

  const chave = [valor, form.moeda, moedaGrupo, form.dia].join(' ');
  /** Pela cotação; null enquanto falta o valor ou a cotação. */
  const automatico =
    valor === null || typeof cotacao !== 'object'
      ? null
      : doServidor?.chave === chave
        ? doServidor
        : { total: converter(valor, form.moeda, moedaGrupo, cotacao), taxaDia: cotacao.taxaDia };
  const total = !converte ? valor : digitando ? lerValor(digitado) : ((mantida ?? automatico)?.total ?? null);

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
    if (digitando && total === null) e.total = tf.totalInvalido;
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
    if (!diaValido) e.dia = tf.diaInvalido;
    return e;
  }

  function recusar(novos: Erros) {
    setErros(novos);
    const primeiro = CAMPOS.find((c) => novos[c]);
    if (!primeiro) return;
    raiz.current?.querySelector<HTMLElement>(`[data-campo="${primeiro}"] :is(input, select)`)?.focus();
  }

  /** O gasto igual a este, na pergunta; e o último que a pessoa já disse que é outro. */
  const [repetido, setRepetido] = useState<{ outro: Gasto; novo: NovoGasto } | null>(null);
  const aceito = useRef('');
  const chaveDoRepetido = (outro: Gasto, novo: NovoGasto) => [outro.id, novo.dia, novo.moeda, novo.valor].join(' ');

  async function salvar() {
    if (ocupado || buscando || base?.excluido) return;
    const problemas = conferir();
    if (Object.keys(problemas).length > 0 || valor === null || total === null) {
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
    };
    if (base && mesmoGasto(base, novo)) {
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

  async function enviar(novo: NovoGasto) {
    fase.current = 'salvando';
    await aoSalvar(novo, base?.rev ?? null, (fim) => {
      if (fim === 'salvo') fase.current = 'resolvido';
      else if (fim === 'sem_cotacao') setCotacoes((c) => ({ ...c, [novo.dia]: 'falhou' }));
      else if (fim === 'ja_salvo') setIdDoGasto(crypto.randomUUID());
      else if ('conflito' in fim) {
        const { conflito: agora } = fim;
        setBase(agora);
        setConflito(fim.por ?? 'alguem');
        // O total que estava no campo é texto da pessoa: não troca pelo de agora.
        if (digitando) mudar({ digitado: { moeda: moedaGrupo, texto: digitado, mesmaConta: mesmaContaDe(agora) } });
      } else if ('moeda' in fim) setDescoberta({ dados, moeda: fim.moeda });
      else if ('total' in fim) setDoServidor({ chave, ...fim });
      else recusar({ [fim.campo]: fim.mensagem });
    });
    if (fase.current === 'salvando') fase.current = 'aberto';
  }

  // ---- Tela ----

  const avisoDeConflito = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A folha pode estar rolada, longe do aviso.
    if (conflito) avisoDeConflito.current?.scrollIntoView({ block: 'nearest' });
  }, [conflito, base]);
  const tc = t.conflito;
  function textoDoConflito(g: Gasto) {
    if (g.excluido) {
      const { por } = g.excluido;
      return <p>{por === conta ? tc.excluidoPorVoce : tc.excluido(nomeNaLista(dados.pessoas, por))}</p>;
    }
    const pagou = g.pagador === conta ? t.vocePagou : t.pagou(nomeNaLista(dados.pessoas, g.pagador));
    const agora = [
      g.descricao,
      dinheiro(g.valor, g.moeda),
      convertido(g),
      diaEMes(g.dia),
      pagou,
      tc.entre(Object.keys(g.partes).map((id) => (id === conta ? textos.viagem.voce : nomeNaLista(dados.pessoas, id)))),
      minhaParte(g, conta),
    ];
    return (
      <>
        <p>
          {conflito === 'alguem' || conflito === null
            ? tc.mudou
            : conflito.id === conta
              ? tc.mudouPorVoce
              : tc.mudouPor(conflito.nome)}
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
    <ErroDoCampo id={`${idHtml}-${campo}`} testid={`erro-gasto-${campo}`} mensagem={erros[campo] ?? null} />
  );
  const doCampo = (campo: CampoDoGasto) => ({
    readOnly: ocupado,
    'aria-invalid': erros[campo] !== undefined,
    'aria-describedby': erros[campo] ? `${idHtml}-${campo}` : undefined,
  });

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
        <div className="pilha-curta">
          <div data-campo="valor" className="campo-valor">
            <Campo
              rotulo={tf.valor}
              valor={form.valor}
              aoMudar={(novo) => mudar({ valor: novo }, 'valor')}
              testid="gasto-valor"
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
            aoMudar={(moeda) => mudar({ moeda, digitado: base?.informado ? totalDe(base) : null }, 'valor')}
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
              {digitando && base?.informado && !mesmaConta && (
                <p data-testid="gasto-total-antes" className="leve">
                  {tf.totalDeAntes(dinheiro(base.total, base.moedaTotal))}. {!semCotacao && tf.confiraTotal}
                </p>
              )}
              {digitando && (
                <div data-campo="total">
                  <Campo
                    rotulo={tf.total(t.moedas[moedaGrupo])}
                    valor={digitado}
                    aoMudar={(texto) =>
                      // De volta ao de antes, não há texto a perder.
                      mudar(
                        {
                          digitado:
                            mesmaConta && base?.informado && texto === totalDeAntes
                              ? totalDe(base)
                              : { moeda: moedaGrupo, texto, mesmaConta },
                        },
                        'total',
                      )
                    }
                    testid="gasto-total"
                    autoFocus={pediuDigitar && !semCotacao}
                    extras={{ ...doCampo('total'), inputMode: 'decimal', placeholder: '0,00' }}
                  />
                  {erroDe('total')}
                </div>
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
                    mudar({ digitado: digitando ? null : { moeda: moedaGrupo, texto: null, mesmaConta } });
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
            extras={doCampo('descricao')}
          />
          {erroDe('descricao')}
        </div>

        <label className="campo">
          <span>{tf.pagador}</span>
          <select
            data-testid="gasto-pagador"
            value={pagador}
            aria-disabled={ocupado || undefined}
            onChange={(e) => !ocupado && mudar({ pagador: e.target.value }, 'pessoas')}
          >
            {pessoasPossiveis.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === conta ? `${p.nome} (${textos.viagem.voce})` : p.nome}
              </option>
            ))}
          </select>
        </label>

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
              // De novo, volta a marcar todos ou, ao corrigir um gasto dividido, quem estava nele.
              onClick={() =>
                mudar(
                  { pessoas: !soEu ? [conta] : inicial.pessoas.some((p) => p !== conta) ? inicial.pessoas : todos },
                  'pessoas',
                )
              }
            >
              {tf.soEu}
            </Botao>
          </div>
          <div className="grupo pessoas-do-gasto">
            {pessoasPossiveis.map((p) => (
              <label key={p.id} className="opcao">
                <input
                  type="checkbox"
                  data-testid={`gasto-pessoa-${p.id}`}
                  checked={pessoas.includes(p.id)}
                  aria-disabled={ocupado || undefined}
                  onChange={() => {
                    if (ocupado) return;
                    const marcada = pessoas.includes(p.id);
                    mudar({ pessoas: marcada ? pessoas.filter((x) => x !== p.id) : [...pessoas, p.id] }, 'pessoas');
                  }}
                />
                <span>{p.id === conta ? `${p.nome} (${textos.viagem.voce})` : p.nome}</span>
              </label>
            ))}
          </div>
          {erroDe('pessoas')}
        </div>

        <div data-campo="dia">
          <Campo
            rotulo={tf.dia}
            tipo="date"
            valor={form.dia}
            aoMudar={(dia) => mudar({ dia }, 'dia')}
            testid="gasto-dia"
            extras={{ ...doCampo('dia'), min: limites.min, max: limites.max }}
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
