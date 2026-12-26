import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  converter,
  DESCRICAO_MAX,
  diaAceito,
  diasAceitos,
  MOEDAS,
  soDeQuemPagou,
  valorAceito,
  type Moeda,
} from '../shared/gasto';
import { conferirNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { alterado } from './alterado';
import { ErroApi, lerCotacao, type Cotacao, type GastosDaViagem, type NovoGasto } from './api';
import { Camada } from './camadas';
import { hojeLocal } from './datas';
import { diaEMes, dinheiro, lerValor, passaDoMaximo, quemVe } from './gastos';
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
  /** A recusa é do que está num campo. */
  | { campo: CampoDoGasto; mensagem: string };

interface Props {
  conta: string;
  viagemId: string;
  dados: GastosDaViagem;
  ocupado: boolean;
  /** Passaram os 10 s do salvamento: a pessoa já pode fechar. */
  liberado: boolean;
  /** Um aviso só desta folha, enquanto o salvamento não termina. */
  espera: string | null;
  aoSalvar: (novo: NovoGasto, responder: (fim: FimDoGasto) => void) => Promise<void>;
  aoFechar: () => void;
  aoLimparErro: () => void;
  aoPerderViagem: () => void;
}

/** A cotação de cada dia pedido nesta folha. */
type Cotacoes = Record<string, Cotacao | 'lendo' | 'falhou'>;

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

/** Lançar um gasto (F05). Com o resto no padrão, bastam o valor e a descrição. */
export function DialogoGasto({
  conta,
  viagemId,
  dados,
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

  const ativos = dados.pessoas.filter((p) => p.ativo);
  const [inicial] = useState(() => ({
    valor: '',
    moeda: dados.moeda ?? ('GBP' as Moeda),
    descricao: '',
    pagador: conta,
    pessoas: ativos.map((p) => p.id),
    dia: hojeLocal(),
    escolha: 'GBP' as Moeda,
    digitado: null as { moeda: Moeda; texto: string } | null,
  }));
  // Vai com o pedido: repetir depois de uma resposta perdida não duplica o gasto.
  const [idDoGasto, setIdDoGasto] = useState(() => crypto.randomUUID() as string);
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
  const pagador = ativos.some((p) => p.id === form.pagador) ? form.pagador : conta;
  const pessoas = ativos.map((p) => p.id).filter((id) => form.pessoas.includes(id));
  const dividido = !soDeQuemPagou(pagador, pessoas);
  const moedaConhecida = descoberta?.dados === dados ? descoberta.moeda : dados.moeda;
  const moedaGrupo = moedaConhecida ?? form.escolha;
  const converte = dividido && form.moeda !== moedaGrupo;
  const diaValido = diaAceito(form.dia, Date.now());
  const cotacao = cotacoes[form.dia];
  const semCotacao = converte && cotacao === 'falhou';
  // Digitado para outra moeda do grupo, o total não vale mais.
  const digitado = form.digitado?.moeda === moedaGrupo ? form.digitado.texto : null;
  const buscando = converte && digitado === null && diaValido && (cotacao === undefined || cotacao === 'lendo');
  const digitando = converte && (semCotacao || digitado !== null);

  const valor = lerValor(form.valor);
  const chave = [valor, form.moeda, moedaGrupo, form.dia].join(' ');
  /** Pela cotação; null enquanto falta o valor ou a cotação. */
  const automatico =
    valor === null || typeof cotacao !== 'object'
      ? null
      : doServidor?.chave === chave
        ? doServidor
        : { total: converter(valor, form.moeda, moedaGrupo, cotacao), taxaDia: cotacao.taxaDia };
  const total = !converte ? valor : digitando ? lerValor(digitado ?? '') : (automatico?.total ?? null);

  const pedidas = useRef(new Set<string>());
  const aoPerder = useRef(aoPerderViagem);
  useEffect(() => {
    aoPerder.current = aoPerderViagem;
  });
  useEffect(() => {
    const { dia } = form;
    // Um dia que falhou é pedido de novo quando a pessoa volta a ele.
    if (!converte || !diaValido || pedidas.current.has(dia)) return;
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
  }, [converte, diaValido, form.dia, conta, viagemId, vivo]);

  // ---- Texto não salvo ----

  const fase = useRef<FaseDoTexto>('aberto');
  const salvando = ocupado && !liberado;
  useLayoutEffect(() => {
    // O salvamento não terminou a tempo: fechar volta a perguntar.
    if (liberado && fase.current === 'salvando') fase.current = 'aberto';
  }, [liberado]);
  const mudou = alterado(inicial, form);
  useTextoAberto(
    { parte: PARTE, onde: tf.onde, fase, continuaEm: () => false, descartar: aoFechar, alterado: mudou },
    raiz,
    salvando,
  );

  // ---- Salvar ----

  function conferir(): Erros {
    const e: Erros = {};
    if (valor === null) e.valor = passaDoMaximo(form.valor) ? tf.valorAlto : tf.valorInvalido;
    else if (converte && !digitando && (automatico === null || !valorAceito(automatico.total)))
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

  async function salvar() {
    if (ocupado || buscando) return;
    const problemas = conferir();
    if (Object.keys(problemas).length > 0 || valor === null || total === null) {
      // As mensagens ficam nos campos.
      aoLimparErro();
      recusar(problemas);
      return;
    }
    setErros({});
    fase.current = 'salvando';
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
    await aoSalvar(novo, (fim) => {
      if (fim === 'salvo') fase.current = 'resolvido';
      else if (fim === 'sem_cotacao') setCotacoes((c) => ({ ...c, [novo.dia]: 'falhou' }));
      else if (fim === 'ja_salvo') setIdDoGasto(crypto.randomUUID());
      else if ('moeda' in fim) setDescoberta({ dados, moeda: fim.moeda });
      else if ('total' in fim) setDoServidor({ chave, ...fim });
      else recusar({ [fim.campo]: fim.mensagem });
    });
    if (fase.current === 'salvando') fase.current = 'aberto';
  }

  // ---- Tela ----

  const limites = diasAceitos(Date.now());
  const soEu = pessoas.length === 1 && pessoas[0] === conta;
  const envolvidos = ativos.filter((p) => p.id === pagador || pessoas.includes(p.id));
  const estouNele = envolvidos.some((p) => p.id === conta);
  const erroDe = (campo: CampoDoGasto) => (
    <ErroDoCampo id={`${idHtml}-${campo}`} testid={`erro-gasto-${campo}`} mensagem={erros[campo] ?? null} />
  );
  const doCampo = (campo: CampoDoGasto) => ({
    readOnly: ocupado,
    'aria-invalid': erros[campo] !== undefined,
    'aria-describedby': erros[campo] ? `${idHtml}-${campo}` : undefined,
  });

  return (
    <Camada
      tipo="folha"
      titulo={t.novo}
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
          <Botao data-testid="salvar-gasto" ocupado={ocupado || buscando} onClick={() => void salvar()}>
            {tf.salvar}
          </Botao>
        </div>
      }
    >
      <div ref={raiz} className="pilha form-gasto">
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
            aoMudar={(moeda) => mudar({ moeda, digitado: null }, 'valor')}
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
              {buscando ? (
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
              {digitando && (
                <div data-campo="total">
                  <Campo
                    rotulo={tf.total(t.moedas[moedaGrupo])}
                    valor={digitado ?? ''}
                    aoMudar={(texto) => mudar({ digitado: { moeda: moedaGrupo, texto } }, 'total')}
                    testid="gasto-total"
                    // Só quando a pessoa pediu para digitar: sem cotação, o campo aparece sozinho.
                    autoFocus={!semCotacao}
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
                    mudar({ digitado: digitando ? null : { moeda: moedaGrupo, texto: '' } });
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
            {ativos.map((p) => (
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
              // De novo, volta a marcar todos.
              onClick={() => mudar({ pessoas: soEu ? ativos.map((p) => p.id) : [conta] }, 'pessoas')}
            >
              {tf.soEu}
            </Botao>
          </div>
          <div className="grupo pessoas-do-gasto">
            {ativos.map((p) => (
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
}
