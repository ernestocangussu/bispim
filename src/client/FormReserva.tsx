import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  fimFora,
  inicioFora,
  limitesDosCampos,
  TERMINAM_NO_DIA_SEGUINTE,
  ultimoDiaDoFim,
  type Periodo,
} from '../shared/datas-da-viagem';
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
import { regraDoLink } from '../shared/rota-maps';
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
import { alterado } from './alterado';
import type { DadosReserva, Membro, PontaDigitada, Reserva } from './api';
import { BuscaDeVoo, siglaDaPonta } from './BuscaDeVoo';
import { CampoLinkMaps, useLinkMaps } from './CampoLinkMaps';
import { datasDaReserva, formatarData } from './datas';
import { useTextoAberto, type TextoAberto } from './guarda';
import { filtrarFusos, FUSOS_COMUNS, fusoDoComputador, nomeDoFuso, outrosFusos } from './horarioReserva';
import { Botao, ErroDoCampo, useAoSairDoCampo } from './ui';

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

const TESTIDS_DO_LINK = {
  campo: 'campo-maps-link',
  erro: 'erro-maps-link',
  lendo: 'lendo-link',
  lido: 'lugar-lido',
};

/**
 * Mostra no campo do link, do telefone ou da data a recusa da API. false: não é de um deles, ou não cabe no campo, e
 * vale o erro geral. `viagem`: as datas relidas depois de uma recusa de data (I09).
 */
export type RecusarNoCampo = (codigo: string | null, viagem?: Periodo) => boolean;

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

/** Os campos de data e hora, na ordem da tela. */
const DATAS_E_HORAS = ['inicioData', 'inicioHora', 'fimData', 'fimHora'] as const;
type DataOuHora = (typeof DATAS_E_HORAS)[number];
const parDe = (campo: DataOuHora) => (campo.startsWith('inicio') ? 'inicio' : 'fim');

interface CampoFusoProps {
  /** Qual ponta da reserva, em minúsculas ("início" ou "fim"): vai nos dois rótulos. */
  momento: string;
  testid: string;
  valor: string;
  travado: boolean;
  aoMudar: (fuso: string) => void;
}

/** Fuso: os do plano primeiro, depois todos os outros, filtrados pela busca. O valor escolhido nunca some. */
function CampoFuso({ momento, testid, valor, travado, aoMudar }: CampoFusoProps) {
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
        <select
          data-testid={testid}
          value={valor}
          aria-disabled={travado || undefined}
          onChange={(e) => !travado && aoMudar(e.target.value)}
        >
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
          readOnly={travado}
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
            if (!travado && busca.trim() && achados[0]) aoMudar(achados[0]);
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
  /** As datas da viagem: mudam se ela for relida com o formulário aberto. */
  viagem: Periodo;
  /** Membros ativos da viagem: as opções de "para quem". */
  membros: Membro[];
  /** Fuso com que o formulário de criar começa. */
  fusoInicial: string;
  ocupado: boolean;
  /** Esta reserva está sendo salva: os campos ficam como estão, com o foco, e não aceitam digitação. */
  salvando: boolean;
  /** Por que não dá mais para salvar: sem Salvar, com o texto à vista para copiar. null: dá. */
  impedimento: string | null;
  /** Para perguntar antes de perder o texto. */
  texto: TextoAberto;
  aoSalvar: (dados: DadosCompletos, recusarNoCampo: RecusarNoCampo) => void;
  aoCancelar: () => void;
  /** Mostra o erro de validação (o mesmo lugar dos erros da API); null tira o que houver. */
  aoErrar: (mensagem: string | null) => void;
  /** A reserva mudou depois que o formulário abriu (409 `reserva_mudou`): mostra "Ver a versão nova". */
  conflito?: boolean;
  /** "Ver a versão nova". `mudou`: o formulário tem texto diferente do da reserva com que abriu. */
  aoVerVersaoNova?: (mudou: boolean) => void;
  /** O id do título, que fica no alto do painel. */
  idDoTitulo: string;
}

/**
 * Criar e editar reserva, no painel do computador: os campos rolam, e os botões ficam no pé, sempre à vista. Enter envia,
 * Esc cancela; tudo se alcança com Tab.
 */
export function FormReserva({
  conta,
  reserva,
  viagem,
  membros,
  fusoInicial,
  ocupado,
  salvando,
  impedimento,
  texto,
  aoSalvar,
  aoCancelar,
  aoErrar,
  conflito = false,
  aoVerVersaoNova,
  idDoTitulo,
}: Props) {
  const id = useId();
  const [tipo, setTipo] = useState<TipoReserva>(reserva?.tipo ?? TIPOS_RESERVA[0]);
  const [titulo, setTitulo] = useState(reserva?.titulo ?? '');
  const [inicioData, setInicioData] = useState(reserva?.inicio.local.slice(0, 10) ?? '');
  const [inicioHora, setInicioHora] = useState(reserva?.inicio.local.slice(11, 16) ?? '');
  const [inicioFuso, setInicioFuso] = useState(reserva?.inicio.fuso ?? fusoInicial);
  const [fimData, setFimData] = useState(reserva?.fim?.local.slice(0, 10) ?? '');
  const [fimHora, setFimHora] = useState(reserva?.fim?.local.slice(11, 16) ?? '');
  const [fimFuso, setFimFuso] = useState(reserva?.fim?.fuso ?? reserva?.inicio.fuso ?? fusoInicial);
  // Enquanto o fuso do fim não foi escolhido, ele acompanha o do início.
  const [fimFusoEscolhido, setFimFusoEscolhido] = useState(!!reserva?.fim);
  // Datas presas à viagem (I09). A mensagem aparece ao sair de um dos campos de data, ao trocar o tipo ou ao salvar, e
  // some assim que a data fica certa. Depois disso, só volta numa nova conferência: nunca no meio da digitação do ano.
  const campoInicioData = useRef<HTMLInputElement>(null);
  const campoInicioHora = useRef<HTMLInputElement>(null);
  const campoFimData = useRef<HTMLInputElement>(null);
  const campoFimHora = useRef<HTMLInputElement>(null);
  const [cobrado, setCobrado] = useState({ inicio: false, fim: false });
  const gravada = reserva && datasDaReserva(reserva);
  const foraDe = (v: Periodo, doTipo: TipoReserva) => ({
    inicio: inicioData !== '' && inicioFora(v, inicioData, gravada),
    fim: fimFora(v, { tipo: doTipo, fim: fimData || null }, gravada),
  });
  const fora = foraDe(viagem, tipo);
  if ((cobrado.inicio && !fora.inicio) || (cobrado.fim && !fora.fim)) {
    setCobrado({ inicio: cobrado.inicio && fora.inicio, fim: cobrado.fim && fora.fim });
  }
  const aoSairDaData = useAoSairDoCampo(() => setCobrado(fora));
  // A recusa é conferida com as datas da viagem relidas, que chegam depois deste desenho.
  const foraAgora = useRef((v: Periodo) => foraDe(v, tipo));
  useEffect(() => {
    foraAgora.current = (v) => foraDe(v, tipo);
  });
  const limites = limitesDosCampos(viagem, tipo, inicioData);
  const mensagemDoInicio = t.inicioFora(formatarData(viagem.dataInicio), formatarData(viagem.dataFim));
  const erroDoInicio = cobrado.inicio && fora.inicio ? mensagemDoInicio : null;
  const erroDoFim =
    cobrado.fim && fora.fim
      ? (TERMINAM_NO_DIA_SEGUINTE.includes(tipo) ? t.fimForaNoTransporte : t.fimFora)(
          formatarData(ultimoDiaDoFim(viagem, tipo)),
        )
      : null;

  // Data ou hora pela metade (D13b): o valor é vazio, e só o campo sabe que há algo digitado. Salvar cobra; a mensagem de
  // cada par some quando ele não tem mais campo pela metade, e só volta no próximo Salvar.
  const [incompletos, setIncompletos] = useState<DataOuHora[]>([]);
  const camposDeData = {
    inicioData: campoInicioData,
    inicioHora: campoInicioHora,
    fimData: campoFimData,
    fimHora: campoFimHora,
  };
  const lerIncompletos = () => DATAS_E_HORAS.filter((c) => camposDeData[c].current?.validity.badInput);
  function reconferirIncompletos() {
    if (incompletos.length === 0) return;
    const agora = lerIncompletos().filter((c) => incompletos.some((i) => parDe(i) === parDe(c)));
    if (agora.join() !== incompletos.join()) setIncompletos(agora);
  }
  /** Trocar `min` ou `max` apaga, no Chrome, a data pela metade: os novos esperam a pessoa completar ou apagar. */
  function porLimites() {
    for (const [campo, { min, max }] of [
      [campoInicioData.current, limites.inicio],
      [campoFimData.current, limites.fim],
    ] as const) {
      if (!campo || campo.validity.badInput) continue;
      if (campo.min !== min) campo.min = min;
      if (campo.max !== max) campo.max = max;
    }
  }
  function aoMexerNasDatas() {
    porLimites();
    reconferirIncompletos();
  }
  // Valor novo, digitado ou vindo da busca de voo. Apagar o que sobrou não muda o valor nem dispara `input`: aí é a tecla
  // que avisa (onKeyUp) ou, sem teclado, a saída do campo.
  useLayoutEffect(aoMexerNasDatas);
  const aoSairDoPar = useAoSairDoCampo(aoMexerNasDatas);
  const inicioIncompleto = incompletos.some((c) => parDe(c) === 'inicio');
  const fimIncompleto = incompletos.some((c) => parDe(c) === 'fim');
  const mensagemDoParInicio = inicioIncompleto ? t.pelaMetade : erroDoInicio;
  const mensagemDoParFim = fimIncompleto ? t.pelaMetade : erroDoFim;
  /** `aria-invalid` e `aria-describedby` de um campo do par. `fora`: a data dele está fora da viagem. */
  const ligarAoErro = (campo: DataOuHora, idDoErro: string, parIncompleto: boolean, fora = false) => {
    const errado = parIncompleto ? incompletos.includes(campo) : fora;
    return { 'aria-invalid': errado, 'aria-describedby': errado ? idDoErro : undefined };
  };

  /** Mostra o que está pela metade e leva o foco ao primeiro. false: nada está. */
  function recusarIncompletos(): boolean {
    const achados = lerIncompletos();
    setIncompletos(achados);
    const [primeiro] = achados;
    if (primeiro === undefined) return false;
    // A data do outro par pode estar fora da viagem: a mensagem dela aparece junto.
    setCobrado(fora);
    camposDeData[primeiro].current?.focus();
    return true;
  }

  /** Mostra o que está fora e leva o foco ao primeiro campo errado. false: as datas estão na viagem. */
  function recusarDatas(problema: { inicio: boolean; fim: boolean }): boolean {
    setCobrado(problema);
    if (problema.inicio) campoInicioData.current?.focus();
    else if (problema.fim) campoFimData.current?.focus();
    return problema.inicio || problema.fim;
  }

  const [origem, setOrigem] = useState(reserva?.origem ?? '');
  const [destino, setDestino] = useState(reserva?.destino ?? '');
  const [localizador, setLocalizador] = useState(reserva?.localizador ?? '');
  const [detalhes, setDetalhes] = useState(reserva?.detalhes ?? '');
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
  const linkMaps = useLinkMaps({
    conta,
    inicial: reserva?.mapsLink ?? '',
    regra,
    nome: origem,
    nomeMax: LOCAL_MAX,
    aoLerNome: setOrigem,
  });

  const form = useRef<HTMLFormElement>(null);
  const valores = {
    ...transporte,
    tipo,
    titulo,
    inicioData,
    inicioHora,
    inicioFuso,
    fimData,
    fimHora,
    fimFuso,
    mapsLink: linkMaps.texto,
    origem,
    destino,
    localizador,
    detalhes,
    pessoas,
  };
  const [iniciais] = useState(valores);
  const mudou = useTextoAberto({ ...texto, alterado: alterado(iniciais, valores) }, form, salvando);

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

  function mudarTipo(novo: TipoReserva) {
    linkMaps.trocarRegra(regraDoLink(novo));
    setCobrarTelefone(false);
    setRecusaTelefone(false);
    setTipo(novo);
    setCobrado(foraDe(viagem, novo));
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
    return { tipo, titulo: conferido.nome, inicio, fim, ...limpos, mapsLink: linkMaps.link, pessoas };
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado || impedimento !== null || linkMaps.faltaLer) return;
    linkMaps.cobrar();
    setCobrarTelefone(true);
    setRecusaTelefone(false);
    if (recusarIncompletos() || recusarDatas(fora)) {
      // A mensagem fica no campo.
      aoErrar(null);
      return;
    }
    const dados = conferir();
    if (typeof dados === 'string') {
      aoErrar(dados);
      return;
    }
    if (linkMaps.temProblema) {
      // A mensagem fica no campo.
      aoErrar(null);
      linkMaps.focar();
      return;
    }
    if (telefoneRuim) {
      aoErrar(null);
      campoTelefone.current?.focus();
      return;
    }
    const envioDoLink = linkMaps.registrarEnvio();
    const telefoneEnviado = mudancasTelefone.current;
    aoSalvar(dados, (codigo, viagemRelida) => {
      if (viagemRelida) return recusarDatas(foraAgora.current(viagemRelida));
      if (codigo === 'telefone_invalido') {
        if (!campoTelefone.current || mudancasTelefone.current !== telefoneEnviado || envioDoLink.mudou()) {
          return false;
        }
        setRecusaTelefone(true);
        campoTelefone.current.focus();
        return true;
      }
      return envioDoLink.recusar(codigo);
    });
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
      ref={form}
      noValidate
      onSubmit={enviar}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !ocupado) {
          e.preventDefault();
          aoCancelar();
        }
      }}
      aria-labelledby={idDoTitulo}
      data-testid="form-reserva"
      className="formulario painel-conteudo"
    >
      <div className="painel-corpo pilha">
        <div className="dois-campos">
          <Rotulado rotulo={t.tipo}>
            <select
              data-testid="campo-tipo"
              value={tipo}
              aria-disabled={salvando || undefined}
              onChange={(e) => !salvando && mudarTipo(e.target.value as TipoReserva)}
            >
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
              readOnly={salvando}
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
                  readOnly={salvando}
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
                  readOnly={salvando}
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
                    readOnly={salvando}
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
        {tipo === 'voo' && (
          <BuscaDeVoo
            conta={conta}
            numero={transporte.numero}
            data={inicioData}
            travada={salvando}
            foraDaViagem={inicioData && inicioFora(viagem, inicioData) ? mensagemDoInicio : null}
            aoUsar={usarVoo}
          />
        )}

        <fieldset className="pilha-curta">
          <legend className="font-semibold">{t.inicio}</legend>
          <div>
            <div className="dois-campos" onKeyUp={aoMexerNasDatas} onBlur={aoSairDoPar}>
              <Rotulado rotulo={t.data}>
                <input
                  ref={campoInicioData}
                  type="date"
                  data-testid="campo-inicio-data"
                  value={inicioData}
                  readOnly={salvando}
                  {...ligarAoErro('inicioData', `${id}-erro-inicio`, inicioIncompleto, erroDoInicio !== null)}
                  onBlur={aoSairDaData}
                  onChange={(e) => setInicioData(e.target.value)}
                />
              </Rotulado>
              <Rotulado rotulo={t.hora}>
                <input
                  ref={campoInicioHora}
                  type="time"
                  data-testid="campo-inicio-hora"
                  value={inicioHora}
                  readOnly={salvando}
                  {...ligarAoErro('inicioHora', `${id}-erro-inicio`, inicioIncompleto)}
                  onChange={(e) => setInicioHora(e.target.value)}
                />
              </Rotulado>
            </div>
            <ErroDoCampo id={`${id}-erro-inicio`} testid="erro-inicio-data" mensagem={mensagemDoParInicio} />
          </div>
          <CampoFuso
            momento={t.inicio.toLowerCase()}
            testid="campo-inicio-fuso"
            valor={inicioFuso}
            travado={salvando}
            aoMudar={escolherInicioFuso}
          />
        </fieldset>

        <fieldset className="pilha-curta">
          <legend className="font-semibold">{t.fim}</legend>
          <div>
            <div className="dois-campos" onKeyUp={aoMexerNasDatas} onBlur={aoSairDoPar}>
              <Rotulado rotulo={t.data}>
                <input
                  ref={campoFimData}
                  type="date"
                  data-testid="campo-fim-data"
                  value={fimData}
                  readOnly={salvando}
                  {...ligarAoErro('fimData', `${id}-erro-fim`, fimIncompleto, erroDoFim !== null)}
                  onBlur={aoSairDaData}
                  onChange={(e) => setFimData(e.target.value)}
                />
              </Rotulado>
              <Rotulado rotulo={t.hora}>
                <input
                  ref={campoFimHora}
                  type="time"
                  data-testid="campo-fim-hora"
                  value={fimHora}
                  readOnly={salvando}
                  {...ligarAoErro('fimHora', `${id}-erro-fim`, fimIncompleto)}
                  onChange={(e) => setFimHora(e.target.value)}
                />
              </Rotulado>
            </div>
            <ErroDoCampo id={`${id}-erro-fim`} testid="erro-fim-data" mensagem={mensagemDoParFim} />
          </div>
          <CampoFuso
            momento="fim"
            testid="campo-fim-fuso"
            valor={fimFuso}
            travado={salvando}
            aoMudar={(fuso) => {
              setFimFuso(fuso);
              setFimFusoEscolhido(true);
            }}
          />
        </fieldset>

        {regra !== 'nao_usa' && <CampoLinkMaps estado={linkMaps} testids={TESTIDS_DO_LINK} travado={salvando} />}

        <div className="dois-campos">
          <Rotulado rotulo={rotulos.origem}>
            <input
              data-testid="campo-origem"
              value={origem}
              readOnly={salvando}
              autoComplete="off"
              onChange={(e) => setOrigem(e.target.value)}
            />
          </Rotulado>
          {rotulos.destino !== null && (
            <Rotulado rotulo={rotulos.destino}>
              <input
                data-testid="campo-destino"
                value={destino}
                readOnly={salvando}
                autoComplete="off"
                onChange={(e) => setDestino(e.target.value)}
              />
            </Rotulado>
          )}
          <Rotulado rotulo={t.localizador}>
            <input
              data-testid="campo-localizador"
              value={localizador}
              readOnly={salvando}
              autoComplete="off"
              onChange={(e) => setLocalizador(e.target.value)}
            />
          </Rotulado>
        </div>
        <Rotulado rotulo={t.detalhes}>
          <textarea
            data-testid="campo-detalhes"
            value={detalhes}
            readOnly={salvando}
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
                aria-disabled={salvando || undefined}
                onChange={(e) =>
                  !salvando &&
                  setPessoas((atual) => (e.target.checked ? [...atual, p.id] : atual.filter((x) => x !== p.id)))
                }
              />
              <span>{p.ativo ? p.nome : textos.reservas.exMembro(p.nome)}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <footer className="painel-pe">
        {impedimento !== null && (
          <p role="alert" className="erro-do-campo">
            {impedimento}
          </p>
        )}
        <div className="acoes">
          {impedimento === null && (
            <Botao envia curto data-testid="salvar-reserva" ocupado={ocupado || linkMaps.faltaLer}>
              {t.salvar}
            </Botao>
          )}
          {conflito && impedimento === null && aoVerVersaoNova && (
            <Botao
              tipo="suave"
              curto
              data-testid="ver-versao-nova"
              ocupado={ocupado}
              onClick={() => aoVerVersaoNova(mudou())}
            >
              {textos.reservas.verVersaoNova}
            </Botao>
          )}
          <Botao tipo="suave" curto data-testid="cancelar-reserva" ocupado={ocupado} onClick={aoCancelar}>
            {t.cancelar}
          </Botao>
        </div>
      </footer>
    </form>
  );
}
