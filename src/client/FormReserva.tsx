import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { conferirNome } from '../shared/nome';
import {
  contarTexto,
  cortarTexto,
  DETALHES_MAX,
  fusoValido,
  LOCAL_MAX,
  LOCALIZADOR_MAX,
  localParaUtc,
  TIPOS_RESERVA,
  TITULO_MAX,
  type TipoReserva,
} from '../shared/reserva';
import { lerLinkCurto, lerLinkDoMaps, regraDoLink } from '../shared/rota-maps';
import { textos } from '../shared/textos';
import {
  CAMPOS_TRANSPORTE,
  camposDoTipo,
  LIMITES_TRANSPORTE,
  linkDeTelefone,
  rotuloCurto,
  rotulosDoTipo,
  type CampoTransporte,
  type PontaDoVoo,
  type VooEncontrado,
} from '../shared/transporte';
import { lerLinkLongo, type DadosReserva, type Membro, type PontaDigitada, type Reserva } from './api';
import { BuscaDeVoo, siglaDaPonta } from './BuscaDeVoo';
import { filtrarFusos, FUSOS_COMUNS, fusoDoComputador, nomeDoFuso, outrosFusos } from './horarioReserva';
import { Icone } from './icones';
import { Botao } from './ui';

/** Todos os campos, conferidos. Opcionais vazios são null; `pessoas` vazio = o grupo todo. */
export interface DadosCompletos {
  tipo: TipoReserva;
  titulo: string;
  inicio: PontaDigitada;
  fim: PontaDigitada | null;
  origem: string | null;
  destino: string | null;
  localizador: string | null;
  detalhes: string | null;
  mapsLink: string | null;
  /** Transporte (F17): null nos campos que o tipo não usa. */
  empresa: string | null;
  numero: string | null;
  telefone: string | null;
  pessoas: string[];
}

const t = textos.reservas.form;

/** Link curto digitado: só é lido depois deste tempo sem mudança no campo (F08, PR 2, C21). Colado, é lido na hora. */
const ESPERA_DO_LINK_MS = 400;

/** Recusas da API que são do campo do link: a mensagem fica nele, e não no erro geral. */
const RECUSAS_DO_LINK = [
  'link_obrigatorio',
  'link_invalido',
  'link_curto',
  'link_sem_lugar',
  'link_nao_usado',
] as const satisfies readonly (keyof typeof textos.errosApi)[];
type RecusaDoLink = (typeof RECUSAS_DO_LINK)[number];

/** Mostra no campo do link (ou do telefone) a recusa da API. false: não é do link, ou não cabe no campo, e vale o erro geral. */
export type RecusarNoCampo = (codigo: string | null) => boolean;

/** Nome do lugar no link, no tamanho do campo do local: vazio se o link só tem o ponto; null se o link não serve.
 * No lugar escolhido na busca (F08, PR 2), o nome é o trecho antes da primeira vírgula. */
function localNoLink(link: string): string | null {
  const lido = lerLinkDoMaps(link);
  return 'erro' in lido ? null : cortarTexto(lido.nome ?? '', LOCAL_MAX);
}

const iguaisPonta = (a: PontaDigitada | null, b: PontaDigitada | null) =>
  a === b || (a !== null && b !== null && a.local === b.local && a.fuso === b.fuso);

/** Só o que mudou em relação à reserva: editar o título não reenvia "para quem" (C22) nem o resto. */
export function diferencas(antes: Reserva, depois: DadosCompletos): DadosReserva {
  const d: DadosReserva = {};
  if (depois.tipo !== antes.tipo) d.tipo = depois.tipo;
  if (depois.titulo !== antes.titulo) d.titulo = depois.titulo;
  if (!iguaisPonta(depois.inicio, antes.inicio)) d.inicio = depois.inicio;
  if (!iguaisPonta(depois.fim, antes.fim)) d.fim = depois.fim;
  for (const campo of ['origem', 'destino', 'localizador', 'detalhes'] as const) {
    if (depois[campo] !== antes[campo]) d[campo] = depois[campo];
  }
  // Com o tipo trocado, o link vai junto: é o tipo novo que diz se ele é exigido, e o gravado pode ter sido tirado
  // depois que o formulário abriu.
  // `??`: logo depois de uma publicação, a lista ainda pode ter vindo de um servidor sem este campo.
  if (d.tipo !== undefined || depois.mapsLink !== (antes.mapsLink ?? null)) d.mapsLink = depois.mapsLink;
  // Transporte: um campo que o tipo novo não usa vai como null, se havia algo gravado.
  for (const campo of CAMPOS_TRANSPORTE) {
    if (depois[campo] !== (antes[campo] ?? null)) d[campo] = depois[campo];
  }
  const eram = new Set(antes.pessoas.map((p) => p.id));
  if (depois.pessoas.length !== eram.size || depois.pessoas.some((id) => !eram.has(id))) d.pessoas = depois.pessoas;
  return d;
}

/** A reserva lida tem tudo o que `dados` pede (para conferir uma edição cuja resposta se perdeu). */
export function reservaTem(r: Reserva, dados: DadosReserva): boolean {
  const pessoas = new Set(r.pessoas.map((p) => p.id));
  return (
    (dados.tipo === undefined || r.tipo === dados.tipo) &&
    (dados.titulo === undefined || r.titulo === dados.titulo) &&
    (dados.inicio === undefined || iguaisPonta(r.inicio, dados.inicio)) &&
    (dados.fim === undefined || iguaisPonta(r.fim, dados.fim)) &&
    (['origem', 'destino', 'localizador', 'detalhes'] as const).every(
      (c) => dados[c] === undefined || r[c] === dados[c],
    ) &&
    (dados.mapsLink === undefined || r.mapsLink === dados.mapsLink) &&
    CAMPOS_TRANSPORTE.every((c) => dados[c] === undefined || (r[c] ?? null) === dados[c]) &&
    (dados.pessoas === undefined ||
      (dados.pessoas.length === pessoas.size && dados.pessoas.every((id) => pessoas.has(id))))
  );
}

interface CampoFusoProps {
  /** Qual ponta da reserva, em minúsculas ("início" ou "fim"): vai nos dois rótulos. */
  momento: string;
  testid: string;
  valor: string;
  aoMudar: (fuso: string) => void;
}

/** Fuso: os do plano primeiro, depois todos os outros, filtrados pela busca. O valor escolhido nunca some. */
function CampoFuso({ momento, testid, valor, aoMudar }: CampoFusoProps) {
  const [busca, setBusca] = useState('');
  const doComputador = fusoDoComputador();
  const comuns: string[] = [...FUSOS_COMUNS];
  if (!comuns.includes(doComputador)) comuns.push(doComputador);
  const outros = filtrarFusos(
    outrosFusos().filter((f) => !comuns.includes(f)),
    busca,
  );
  if (!comuns.includes(valor) && !outros.includes(valor)) outros.unshift(valor);
  return (
    <div className="dois-campos">
      <label className="campo">
        <span>{`${t.fuso} (${momento})`}</span>
        <select data-testid={testid} value={valor} onChange={(e) => aoMudar(e.target.value)}>
          <optgroup label={t.fusosComuns}>
            {comuns.map((f) => (
              <option key={f} value={f}>
                {nomeDoFuso(f)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t.outrosFusos}>
            {outros.map((f) => (
              <option key={f} value={f}>
                {nomeDoFuso(f)}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <label className="campo">
        <span>{`${t.buscarFuso} (${momento})`}</span>
        <input
          type="search"
          data-testid={`${testid}-busca`}
          value={busca}
          autoComplete="off"
          onChange={(e) => {
            const termo = e.target.value;
            setBusca(termo);
            // Um só resultado: já fica escolhido, sem precisar abrir a lista.
            const achados = filtrarFusos([...comuns, ...outrosFusos()], termo);
            if (termo.trim() && achados.length === 1) aoMudar(achados[0]!);
          }}
          onKeyDown={(e) => {
            // Enter na busca escolhe o primeiro resultado, sem enviar o formulário.
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const achados = filtrarFusos([...comuns, ...outrosFusos()], busca);
            if (busca.trim() && achados[0]) aoMudar(achados[0]);
          }}
        />
      </label>
      {busca.trim() !== '' && outros.length === 0 && filtrarFusos(comuns, busca).length === 0 && (
        <p className="mini">{t.nenhumFuso}</p>
      )}
    </div>
  );
}

function Rotulado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <label className="campo">
      <span>{rotulo}</span>
      {children}
    </label>
  );
}

/** "Londres Heathrow (LHR)": o aeroporto no campo de partida ou de chegada, no tamanho do campo. */
const aeroportoNoCampo = (p: PontaDoVoo) =>
  cortarTexto(p.iata && p.iata !== p.aeroporto ? `${p.aeroporto} (${p.iata})` : p.aeroporto, LOCAL_MAX);

interface Props {
  /** Conta que a tela mostra (vai no `X-Conta` da busca de voo). */
  conta: string;
  /** Reserva sendo editada; sem ela, criar. */
  reserva?: Reserva;
  /** Membros ativos da viagem: as opções de "para quem". */
  membros: Membro[];
  /** Fuso com que o formulário de criar começa. */
  fusoInicial: string;
  ocupado: boolean;
  aoSalvar: (dados: DadosCompletos, recusarNoCampo: RecusarNoCampo) => void;
  aoCancelar: () => void;
  /** Mostra o erro de validação (o mesmo lugar dos erros da API); null tira o que houver. */
  aoErrar: (mensagem: string | null) => void;
  /** A reserva mudou depois que o formulário abriu (409 `reserva_mudou`): mostra "Ver a versão nova". */
  conflito?: boolean;
  /** "Ver a versão nova". `alterado`: o formulário tem texto diferente do da reserva com que abriu. */
  aoVerVersaoNova?: (alterado: boolean) => void;
}

/** Criar e editar reserva (só no computador). Enter envia, Esc cancela; tudo se alcança com Tab. */
export function FormReserva({
  conta,
  reserva,
  membros,
  fusoInicial,
  ocupado,
  aoSalvar,
  aoCancelar,
  aoErrar,
  conflito = false,
  aoVerVersaoNova,
}: Props) {
  const id = useId();
  const [tipo, setTipo] = useState<TipoReserva>(reserva?.tipo ?? TIPOS_RESERVA[0]);
  // O tipo de agora, para a resposta do link curto, que chega depois deste desenho.
  const tipoAtual = useRef(tipo);
  tipoAtual.current = tipo;
  const [titulo, setTitulo] = useState(reserva?.titulo ?? '');
  const [inicioData, setInicioData] = useState(reserva?.inicio.local.slice(0, 10) ?? '');
  const [inicioHora, setInicioHora] = useState(reserva?.inicio.local.slice(11, 16) ?? '');
  const [inicioFuso, setInicioFuso] = useState(reserva?.inicio.fuso ?? fusoInicial);
  const [fimData, setFimData] = useState(reserva?.fim?.local.slice(0, 10) ?? '');
  const [fimHora, setFimHora] = useState(reserva?.fim?.local.slice(11, 16) ?? '');
  const [fimFuso, setFimFuso] = useState(reserva?.fim?.fuso ?? reserva?.inicio.fuso ?? fusoInicial);
  // Enquanto o fuso do fim não foi escolhido, ele acompanha o do início.
  const [fimFusoEscolhido, setFimFusoEscolhido] = useState(!!reserva?.fim);
  const [origem, setOrigem] = useState(reserva?.origem ?? '');
  // O local de agora, para a resposta do link curto, que chega depois deste desenho.
  const origemAtual = useRef(origem);
  origemAtual.current = origem;
  const [destino, setDestino] = useState(reserva?.destino ?? '');
  const [localizador, setLocalizador] = useState(reserva?.localizador ?? '');
  const [detalhes, setDetalhes] = useState(reserva?.detalhes ?? '');
  const [mapsLink, setMapsLink] = useState(reserva?.mapsLink ?? '');
  // Salvar sem o link obrigatório cobra o campo; antes disso, um formulário em branco não mostra erro.
  const [cobrarLink, setCobrarLink] = useState(false);
  // Recusa da API para o link e o tipo enviados: some quando um dos dois muda.
  const [recusa, setRecusa] = useState<RecusaDoLink | null>(null);
  // Conta as mudanças de link e de tipo: os campos continuam livres enquanto a resposta não chega.
  const mudancas = useRef(0);
  const campoLink = useRef<HTMLInputElement>(null);
  // Nome que o link pôs no local: trocar o link o troca também, se a pessoa não mexeu nele.
  const localDoLink = useRef(localNoLink(mapsLink));
  // Link curto lido com um tipo que não usa link na tela (C22): o local só é preenchido na volta a um tipo que usa.
  const localPendente = useRef(false);
  // Link curto (F08, PR 2): o servidor o troca pelo link longo. Só a resposta do texto atual do campo vale.
  // 'esperando': a pessoa ainda pode estar digitando, e o pedido não saiu.
  const [leituraAberta, setLeituraAberta] = useState<'esperando' | 'lendo' | null>(null);
  const [linkIlegivel, setLinkIlegivel] = useState(false);
  const leituraDoLink = useRef(0);
  const esperaDoLink = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Formulário fechado: a leitura em espera não sai, e a resposta que faltava é descartada.
  useEffect(
    () => () => {
      clearTimeout(esperaDoLink.current);
      leituraDoLink.current += 1;
    },
    [],
  );
  const [pessoas, setPessoas] = useState<string[]>(reserva?.pessoas.map((p) => p.id) ?? []);
  // Transporte (F17). Os valores ficam guardados ao trocar o tipo; só vão no envio os que o tipo usa.
  const [transporte, setTransporte] = useState<Record<CampoTransporte, string>>({
    empresa: reserva?.empresa ?? '',
    numero: reserva?.numero ?? '',
    telefone: reserva?.telefone ?? '',
  });
  // Salvar com o telefone inválido cobra o campo; enquanto a pessoa digita, ele não reclama.
  const [cobrarTelefone, setCobrarTelefone] = useState(false);
  // Recusa da API para o telefone enviado: some quando ele ou o tipo muda.
  const [recusaTelefone, setRecusaTelefone] = useState(false);
  const mudancasTelefone = useRef(0);
  const campoTelefone = useRef<HTMLInputElement>(null);

  // Opções: os membros ativos e quem já está na reserva e saiu da viagem (só sai se for desmarcado). As de quando o
  // formulário abriu: uma releitura não o altera, nem esconde alguém que está marcado.
  const [opcoes] = useState(() => {
    const ativos = new Set(membros.map((m) => m.id));
    return [
      ...membros.map((m) => ({ id: m.id, nome: m.nome, ativo: true })),
      ...(reserva?.pessoas.filter((p) => !ativos.has(p.id)).map((p) => ({ ...p, ativo: false })) ?? []),
    ];
  });

  const regra = regraDoLink(tipo);
  const linkLimpo = regra === 'nao_usa' ? '' : mapsLink.trim();
  const lido = linkLimpo ? lerLinkDoMaps(linkLimpo) : null;
  const problemaDoLink = lido
    ? 'erro' in lido
      ? lido.erro
      : null
    : regra === 'obrigatorio'
      ? 'link_obrigatorio'
      : null;
  // Até o link curto ser lido, não dá para salvar e o campo não mostra erro; se a leitura falhou, vale a mensagem dela.
  const faltaLerLink = leituraAberta !== null && regra !== 'nao_usa';
  const lendo = faltaLerLink && leituraAberta === 'lendo';
  const codigoDoErro = faltaLerLink
    ? null
    : linkIlegivel
      ? 'link_curto_indisponivel'
      : problemaDoLink && (lido || cobrarLink)
        ? problemaDoLink
        : recusa;
  const erroDoLink = codigoDoErro && textos.errosApi[codigoDoErro];

  const campos = camposDoTipo(tipo);
  const rotulos = rotulosDoTipo(tipo);
  const telefoneLimpo = campos.includes('telefone') ? transporte.telefone.trim() : '';
  const telefoneRuim = telefoneLimpo !== '' && linkDeTelefone(telefoneLimpo) === null;
  const erroDoTelefone = (telefoneRuim && cobrarTelefone) || recusaTelefone ? textos.errosApi.telefone_invalido : null;

  function mudarTransporte(campo: CampoTransporte, valor: string) {
    if (campo === 'telefone') {
      mudancasTelefone.current++;
      // Qualquer mudança tira o erro; a conferência só volta no próximo Salvar (esclarecimento 4).
      setCobrarTelefone(false);
      setRecusaTelefone(false);
    }
    setTransporte((atual) => ({ ...atual, [campo]: valor }));
  }

  function esquecerRecusa() {
    mudancas.current++;
    setRecusa(null);
  }

  /** Preenche o local com o nome do link, se estiver vazio ou ainda for o nome do link anterior. */
  function preencherLocal(link: string) {
    const local = localNoLink(link);
    const atual = origemAtual.current;
    if (local === null || (atual.trim() && atual !== localDoLink.current)) return;
    localDoLink.current = local;
    origemAtual.current = local;
    setOrigem(local);
  }

  function mudarLink(novo: string, colado: boolean) {
    esquecerRecusa();
    setMapsLink(novo);
    setLinkIlegivel(false);
    // Qualquer mudança no campo cancela a espera e descarta a resposta de uma leitura anterior.
    clearTimeout(esperaDoLink.current);
    leituraDoLink.current += 1;
    const texto = novo.trim();
    if (!lerLinkCurto(texto)) {
      setLeituraAberta(null);
      preencherLocal(novo);
      return;
    }
    if (colado) {
      seguirLink(texto);
      return;
    }
    setLeituraAberta('esperando');
    esperaDoLink.current = setTimeout(() => seguirLink(texto), ESPERA_DO_LINK_MS);
  }

  /** Pede ao servidor o link longo do link curto que está no campo. */
  function seguirLink(texto: string) {
    const leitura = leituraDoLink.current;
    setLeituraAberta('lendo');
    lerLinkLongo(conta, texto).then(
      ({ link }) => {
        if (leitura !== leituraDoLink.current) return;
        setLeituraAberta(null);
        // O campo passa a mostrar o link longo, lido como um colado da barra do navegador.
        setMapsLink(link);
        if (regraDoLink(tipoAtual.current) === 'nao_usa') {
          // C22: a pessoa trocou para um voo, por exemplo: o nome do lugar não é a partida dele.
          localPendente.current = true;
          return;
        }
        esquecerRecusa();
        preencherLocal(link);
      },
      () => {
        if (leitura !== leituraDoLink.current) return;
        setLeituraAberta(null);
        setLinkIlegivel(true);
        campoLink.current?.focus();
      },
    );
  }

  function mudarTipo(novo: TipoReserva) {
    esquecerRecusa();
    setCobrarTelefone(false);
    setRecusaTelefone(false);
    setTipo(novo);
    if (localPendente.current && regraDoLink(novo) !== 'nao_usa') {
      localPendente.current = false;
      preencherLocal(mapsLink);
    }
  }

  /** Dados conferidos, ou a mensagem do que está errado. */
  function conferir(): DadosCompletos | string {
    const conferido = conferirNome(titulo, TITULO_MAX);
    if ('problema' in conferido) {
      const { problema } = conferido;
      return problema === 'vazio' ? t.tituloVazio : problema === 'longoDemais' ? t.tituloLongo : t.tituloNaoAceito;
    }
    if (!inicioData) return t.semData;
    if (!fusoValido(inicioFuso) || (fimData && !fusoValido(fimFuso))) return t.fusoInvalido;
    const inicio = { local: inicioHora ? `${inicioData}T${inicioHora.slice(0, 5)}` : inicioData, fuso: inicioFuso };
    const inicioUtc = localParaUtc(inicio.local, inicio.fuso);
    if (inicioUtc === null) return t.dataInvalida;
    if (inicioUtc === 'hora_inexistente') return textos.errosApi.hora_inexistente;
    let fim: PontaDigitada | null = null;
    if (fimHora && !fimData) return t.fimSemData;
    if (fimData) {
      fim = { local: fimHora ? `${fimData}T${fimHora.slice(0, 5)}` : fimData, fuso: fimFuso };
      const fimUtc = localParaUtc(fim.local, fim.fuso);
      if (fimUtc === null) return t.dataInvalida;
      if (fimUtc === 'hora_inexistente') return textos.errosApi.hora_inexistente;
      if (fimUtc < inicioUtc) return t.fimAntes;
    }
    const textosOpcionais = { ...transporte, origem, destino, localizador, detalhes };
    const limites = {
      ...LIMITES_TRANSPORTE,
      origem: LOCAL_MAX,
      destino: LOCAL_MAX,
      localizador: LOCALIZADOR_MAX,
      detalhes: DETALHES_MAX,
    };
    const nomes = {
      empresa: rotulos.empresa ?? '',
      numero: rotulos.numero ?? '',
      telefone: t.telefone,
      origem: rotulos.origem,
      destino: rotulos.destino ?? '',
      localizador: t.localizador,
      detalhes: t.detalhes,
    };
    const limpos: Record<keyof typeof limites, string | null> = {
      empresa: null,
      numero: null,
      telefone: null,
      origem: null,
      destino: null,
      localizador: null,
      detalhes: null,
    };
    for (const campo of Object.keys(limites) as (keyof typeof limites)[]) {
      // Campos que o tipo não usa (transporte, ou o destino sem rótulo) não vão: null.
      const usado = campo in LIMITES_TRANSPORTE ? campos.includes(campo as CampoTransporte) : nomes[campo] !== '';
      if (!usado) continue;
      const texto = textosOpcionais[campo].trim();
      if (contarTexto(texto, limites[campo]) > limites[campo]) {
        return t.longo(rotuloCurto(nomes[campo]), limites[campo]);
      }
      limpos[campo] = texto || null;
    }
    return { tipo, titulo: conferido.nome, inicio, fim, ...limpos, mapsLink: linkLimpo || null, pessoas };
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado || faltaLerLink) return;
    setCobrarLink(true);
    setCobrarTelefone(true);
    setRecusa(null);
    setRecusaTelefone(false);
    const dados = conferir();
    if (typeof dados === 'string') {
      aoErrar(dados);
      return;
    }
    if (problemaDoLink) {
      // A mensagem fica no campo.
      aoErrar(null);
      campoLink.current?.focus();
      return;
    }
    if (telefoneRuim) {
      aoErrar(null);
      campoTelefone.current?.focus();
      return;
    }
    const enviadas = mudancas.current;
    const telefoneEnviado = mudancasTelefone.current;
    aoSalvar(dados, (codigo) => {
      if (codigo === 'telefone_invalido') {
        if (!campoTelefone.current || mudancasTelefone.current !== telefoneEnviado || mudancas.current !== enviadas) {
          return false;
        }
        setRecusaTelefone(true);
        campoTelefone.current.focus();
        return true;
      }
      const doLink = RECUSAS_DO_LINK.find((c) => c === codigo);
      // Sem o campo na tela, ou com o link ou o tipo já trocados, a mensagem no campo não valeria.
      if (!doLink || !campoLink.current || mudancas.current !== enviadas) return false;
      setRecusa(doLink);
      campoLink.current.focus();
      return true;
    });
  }

  /** O formulário tem texto diferente do da reserva com que abriu (um texto que não passa na conferência conta). */
  function alterado(): boolean {
    if (!reserva) return true;
    const dados = conferir();
    return typeof dados === 'string' || Object.keys(diferencas(reserva, dados)).length > 0;
  }

  /** "Usar estes dados": preenche o formulário com o trecho escolhido; nada é gravado antes de Salvar. */
  function usarVoo(v: VooEncontrado, dataBuscada: string) {
    setTransporte((atual) => ({
      ...atual,
      empresa: v.companhia ? cortarTexto(v.companhia, LIMITES_TRANSPORTE.empresa) : atual.empresa,
      numero: cortarTexto(v.numero, LIMITES_TRANSPORTE.numero),
    }));
    setOrigem(aeroportoNoCampo(v.partida));
    if (v.chegada) setDestino(aeroportoNoCampo(v.chegada));
    const { partida, chegada } = v;
    setInicioData(partida.local ? partida.local.slice(0, 10) : dataBuscada);
    if (partida.local) setInicioHora(partida.local.slice(11, 16));
    if (partida.fuso) {
      setInicioFuso(partida.fuso);
      if (!fimFusoEscolhido && !chegada?.fuso) setFimFuso(partida.fuso);
    }
    if (chegada?.local) {
      setFimData(chegada.local.slice(0, 10));
      setFimHora(chegada.local.slice(11, 16));
    }
    if (chegada?.fuso) {
      setFimFuso(chegada.fuso);
      setFimFusoEscolhido(true);
    }
    if (!titulo.trim()) {
      const trajeto = chegada ? `${siglaDaPonta(partida)} → ${siglaDaPonta(chegada)}` : siglaDaPonta(partida);
      setTitulo(cortarTexto(`${v.numero} ${trajeto}`, TITULO_MAX));
    }
  }

  const escolherInicioFuso = (fuso: string) => {
    setInicioFuso(fuso);
    if (!fimFusoEscolhido) setFimFuso(fuso);
  };

  return (
    <form
      noValidate
      onSubmit={enviar}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !ocupado) {
          e.preventDefault();
          aoCancelar();
        }
      }}
      aria-labelledby={`${id}-titulo`}
      data-testid="form-reserva"
      className="cartao formulario pilha"
    >
      <h3 id={`${id}-titulo`} className="font-semibold">
        {reserva ? t.tituloEditar : t.tituloNova}
      </h3>
      <div className="dois-campos">
        <Rotulado rotulo={t.tipo}>
          <select data-testid="campo-tipo" value={tipo} onChange={(e) => mudarTipo(e.target.value as TipoReserva)}>
            {TIPOS_RESERVA.map((x) => (
              <option key={x} value={x}>
                {textos.reservas.tipos[x]}
              </option>
            ))}
          </select>
        </Rotulado>
        <Rotulado rotulo={t.titulo}>
          <input
            data-testid="campo-titulo"
            value={titulo}
            autoFocus
            autoComplete="off"
            onChange={(e) => setTitulo(e.target.value)}
          />
        </Rotulado>
      </div>

      {campos.length > 0 && (
        <div className="dois-campos">
          {campos.includes('empresa') && (
            <Rotulado rotulo={rotulos.empresa ?? ''}>
              <input
                data-testid="campo-empresa"
                value={transporte.empresa}
                autoComplete="off"
                onChange={(e) => mudarTransporte('empresa', e.target.value)}
              />
            </Rotulado>
          )}
          {campos.includes('numero') && (
            <Rotulado rotulo={rotulos.numero ?? ''}>
              <input
                data-testid="campo-numero"
                value={transporte.numero}
                autoComplete="off"
                onChange={(e) => mudarTransporte('numero', e.target.value)}
              />
            </Rotulado>
          )}
          {campos.includes('telefone') && (
            <div>
              <Rotulado rotulo={t.telefone}>
                <input
                  ref={campoTelefone}
                  type="tel"
                  inputMode="tel"
                  data-testid="campo-telefone"
                  value={transporte.telefone}
                  autoComplete="off"
                  aria-invalid={erroDoTelefone !== null}
                  aria-describedby={erroDoTelefone ? `${id}-erro-telefone` : undefined}
                  onChange={(e) => mudarTransporte('telefone', e.target.value)}
                />
              </Rotulado>
              {erroDoTelefone && (
                <div className="notas-do-campo">
                  <p id={`${id}-erro-telefone`} role="alert" data-testid="erro-telefone" className="erro-do-campo">
                    {erroDoTelefone}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {tipo === 'voo' && <BuscaDeVoo conta={conta} numero={transporte.numero} data={inicioData} aoUsar={usarVoo} />}

      <fieldset className="pilha-curta">
        <legend className="font-semibold">{t.inicio}</legend>
        <div className="dois-campos">
          <Rotulado rotulo={t.data}>
            <input
              type="date"
              data-testid="campo-inicio-data"
              value={inicioData}
              onChange={(e) => setInicioData(e.target.value)}
            />
          </Rotulado>
          <Rotulado rotulo={t.hora}>
            <input
              type="time"
              data-testid="campo-inicio-hora"
              value={inicioHora}
              onChange={(e) => setInicioHora(e.target.value)}
            />
          </Rotulado>
        </div>
        <CampoFuso
          momento={t.inicio.toLowerCase()}
          testid="campo-inicio-fuso"
          valor={inicioFuso}
          aoMudar={escolherInicioFuso}
        />
      </fieldset>

      <fieldset className="pilha-curta">
        <legend className="font-semibold">{t.fim}</legend>
        <div className="dois-campos">
          <Rotulado rotulo={t.data}>
            <input
              type="date"
              data-testid="campo-fim-data"
              value={fimData}
              onChange={(e) => setFimData(e.target.value)}
            />
          </Rotulado>
          <Rotulado rotulo={t.hora}>
            <input
              type="time"
              data-testid="campo-fim-hora"
              value={fimHora}
              onChange={(e) => setFimHora(e.target.value)}
            />
          </Rotulado>
        </div>
        <CampoFuso
          momento="fim"
          testid="campo-fim-fuso"
          valor={fimFuso}
          aoMudar={(fuso) => {
            setFimFuso(fuso);
            setFimFusoEscolhido(true);
          }}
        />
      </fieldset>

      {regra !== 'nao_usa' && (
        <div>
          <Rotulado rotulo={regra === 'opcional' ? t.mapsLinkOpcional : t.mapsLink}>
            <input
              ref={campoLink}
              type="url"
              data-testid="campo-maps-link"
              value={mapsLink}
              autoComplete="off"
              aria-required={regra === 'obrigatorio'}
              aria-invalid={erroDoLink !== null}
              aria-busy={lendo || undefined}
              aria-describedby={`${erroDoLink ? `${id}-erro-link ` : ''}${lendo ? `${id}-lendo-link ` : ''}${id}-ajuda-link`}
              // onInput, e não onChange: colar o mesmo texto não muda o valor, e o React não chama o onChange.
              onInput={(e) =>
                mudarLink(e.currentTarget.value, (e.nativeEvent as InputEvent).inputType === 'insertFromPaste')
              }
            />
          </Rotulado>
          <div className="notas-do-campo">
            <p id={`${id}-ajuda-link`} className="mini">
              {t.mapsLinkAjuda}
            </p>
            {erroDoLink && (
              <p id={`${id}-erro-link`} role="alert" data-testid="erro-maps-link" className="erro-do-campo">
                {erroDoLink}
              </p>
            )}
            {lendo && (
              <p id={`${id}-lendo-link`} role="status" data-testid="lendo-link" className="mini">
                {t.lendoLink}
              </p>
            )}
            {lido && !('erro' in lido) && !erroDoLink && !lendo && (
              <p role="status" data-testid="lugar-lido" className="lugar-lido">
                <Icone nome="check" />
                <span>{lido.nome ? t.lugarLido(lido.nome) : t.pontoLido}</span>
              </p>
            )}
          </div>
        </div>
      )}

      <div className="dois-campos">
        <Rotulado rotulo={rotulos.origem}>
          <input
            data-testid="campo-origem"
            value={origem}
            autoComplete="off"
            onChange={(e) => setOrigem(e.target.value)}
          />
        </Rotulado>
        {rotulos.destino !== null && (
          <Rotulado rotulo={rotulos.destino}>
            <input
              data-testid="campo-destino"
              value={destino}
              autoComplete="off"
              onChange={(e) => setDestino(e.target.value)}
            />
          </Rotulado>
        )}
        <Rotulado rotulo={t.localizador}>
          <input
            data-testid="campo-localizador"
            value={localizador}
            autoComplete="off"
            onChange={(e) => setLocalizador(e.target.value)}
          />
        </Rotulado>
      </div>
      <Rotulado rotulo={t.detalhes}>
        <textarea
          data-testid="campo-detalhes"
          value={detalhes}
          rows={3}
          onChange={(e) => setDetalhes(e.target.value)}
        />
      </Rotulado>

      <fieldset className="pilha-curta">
        <legend className="font-semibold">{t.paraQuem}</legend>
        <p className="mini">{t.paraQuemAjuda}</p>
        {opcoes.map((p) => (
          <label key={p.id} className="opcao">
            <input
              type="checkbox"
              data-testid={`pessoa-reserva-${p.id}`}
              checked={pessoas.includes(p.id)}
              onChange={(e) =>
                setPessoas((atual) => (e.target.checked ? [...atual, p.id] : atual.filter((x) => x !== p.id)))
              }
            />
            <span>{p.ativo ? p.nome : textos.reservas.exMembro(p.nome)}</span>
          </label>
        ))}
      </fieldset>

      <div className="acoes">
        <Botao envia curto data-testid="salvar-reserva" ocupado={ocupado || faltaLerLink}>
          {t.salvar}
        </Botao>
        {conflito && aoVerVersaoNova && (
          <Botao
            tipo="suave"
            curto
            data-testid="ver-versao-nova"
            ocupado={ocupado}
            onClick={() => aoVerVersaoNova(alterado())}
          >
            {textos.reservas.verVersaoNova}
          </Botao>
        )}
        <Botao tipo="suave" curto data-testid="cancelar-reserva" ocupado={ocupado} onClick={aoCancelar}>
          {t.cancelar}
        </Botao>
      </div>
    </form>
  );
}
