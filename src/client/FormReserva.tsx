import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { conferirNome } from '../shared/nome';
import {
  contarTexto,
  DETALHES_MAX,
  fusoValido,
  LOCAL_MAX,
  LOCALIZADOR_MAX,
  localParaUtc,
  TIPOS_RESERVA,
  TITULO_MAX,
  type TipoReserva,
} from '../shared/reserva';
import { textos } from '../shared/textos';
import type { DadosReserva, Membro, PontaDigitada, Reserva } from './api';
import { filtrarFusos, FUSOS_COMUNS, fusoDoComputador, nomeDoFuso, outrosFusos } from './horarioReserva';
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
  pessoas: string[];
}

const t = textos.reservas.form;
const CLASSE_CAMPO = 'block w-full min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-[17px]';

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
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="block space-y-1">
        <span className="text-sm text-gray-700">{`${t.fuso} (${momento})`}</span>
        <select data-testid={testid} value={valor} onChange={(e) => aoMudar(e.target.value)} className={CLASSE_CAMPO}>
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
      <label className="block space-y-1">
        <span className="text-sm text-gray-700">{`${t.buscarFuso} (${momento})`}</span>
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
          className={CLASSE_CAMPO}
        />
      </label>
      {busca.trim() !== '' && outros.length === 0 && filtrarFusos(comuns, busca).length === 0 && (
        <p className="text-sm text-gray-700 sm:col-span-2">{t.nenhumFuso}</p>
      )}
    </div>
  );
}

function Rotulado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-gray-700">{rotulo}</span>
      {children}
    </label>
  );
}

interface Props {
  /** Reserva sendo editada; sem ela, criar. */
  reserva?: Reserva;
  /** Membros ativos da viagem: as opções de "para quem". */
  membros: Membro[];
  /** Fuso com que o formulário de criar começa. */
  fusoInicial: string;
  ocupado: boolean;
  aoSalvar: (dados: DadosCompletos) => void;
  aoCancelar: () => void;
  /** Mostra o erro de validação (o mesmo lugar dos erros da API). */
  aoErrar: (mensagem: string) => void;
}

/** Criar e editar reserva (só no computador). Enter envia, Esc cancela; tudo se alcança com Tab. */
export function FormReserva({ reserva, membros, fusoInicial, ocupado, aoSalvar, aoCancelar, aoErrar }: Props) {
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
  const [origem, setOrigem] = useState(reserva?.origem ?? '');
  const [destino, setDestino] = useState(reserva?.destino ?? '');
  const [localizador, setLocalizador] = useState(reserva?.localizador ?? '');
  const [detalhes, setDetalhes] = useState(reserva?.detalhes ?? '');
  const [pessoas, setPessoas] = useState<string[]>(reserva?.pessoas.map((p) => p.id) ?? []);

  // Opções: os membros ativos e quem já está na reserva e saiu da viagem (só sai se for desmarcado).
  const ativos = new Set(membros.map((m) => m.id));
  const opcoes = [
    ...membros.map((m) => ({ id: m.id, nome: m.nome, ativo: true })),
    ...(reserva?.pessoas.filter((p) => !ativos.has(p.id)).map((p) => ({ ...p, ativo: false })) ?? []),
  ];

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
    const textosOpcionais = { origem, destino, localizador, detalhes };
    const limites = { origem: LOCAL_MAX, destino: LOCAL_MAX, localizador: LOCALIZADOR_MAX, detalhes: DETALHES_MAX };
    const rotulos = { origem: t.origem, destino: t.destino, localizador: t.localizador, detalhes: t.detalhes };
    const limpos: Record<keyof typeof limites, string | null> = {
      origem: null,
      destino: null,
      localizador: null,
      detalhes: null,
    };
    for (const campo of Object.keys(limites) as (keyof typeof limites)[]) {
      const texto = textosOpcionais[campo].trim();
      if (contarTexto(texto, limites[campo]) > limites[campo]) return t.longo(rotulos[campo], limites[campo]);
      limpos[campo] = texto || null;
    }
    return { tipo, titulo: conferido.nome, inicio, fim, ...limpos, pessoas };
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    const dados = conferir();
    if (typeof dados === 'string') {
      aoErrar(dados);
      return;
    }
    aoSalvar(dados);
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
      className="space-y-4 rounded-xl border-2 border-blue-200 bg-white p-4"
    >
      <h3 id={`${id}-titulo`} className="font-semibold">
        {reserva ? t.tituloEditar : t.tituloNova}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Rotulado rotulo={t.tipo}>
          <select
            data-testid="campo-tipo"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoReserva)}
            className={CLASSE_CAMPO}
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
            autoFocus
            autoComplete="off"
            onChange={(e) => setTitulo(e.target.value)}
            className={CLASSE_CAMPO}
          />
        </Rotulado>
      </div>

      <fieldset className="space-y-2">
        <legend className="font-semibold">{t.inicio}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Rotulado rotulo={t.data}>
            <input
              type="date"
              data-testid="campo-inicio-data"
              value={inicioData}
              onChange={(e) => setInicioData(e.target.value)}
              className={CLASSE_CAMPO}
            />
          </Rotulado>
          <Rotulado rotulo={t.hora}>
            <input
              type="time"
              data-testid="campo-inicio-hora"
              value={inicioHora}
              onChange={(e) => setInicioHora(e.target.value)}
              className={CLASSE_CAMPO}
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

      <fieldset className="space-y-2">
        <legend className="font-semibold">{t.fim}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Rotulado rotulo={t.data}>
            <input
              type="date"
              data-testid="campo-fim-data"
              value={fimData}
              onChange={(e) => setFimData(e.target.value)}
              className={CLASSE_CAMPO}
            />
          </Rotulado>
          <Rotulado rotulo={t.hora}>
            <input
              type="time"
              data-testid="campo-fim-hora"
              value={fimHora}
              onChange={(e) => setFimHora(e.target.value)}
              className={CLASSE_CAMPO}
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

      <div className="grid gap-3 sm:grid-cols-2">
        <Rotulado rotulo={t.origem}>
          <input
            data-testid="campo-origem"
            value={origem}
            autoComplete="off"
            onChange={(e) => setOrigem(e.target.value)}
            className={CLASSE_CAMPO}
          />
        </Rotulado>
        <Rotulado rotulo={t.destino}>
          <input
            data-testid="campo-destino"
            value={destino}
            autoComplete="off"
            onChange={(e) => setDestino(e.target.value)}
            className={CLASSE_CAMPO}
          />
        </Rotulado>
        <Rotulado rotulo={t.localizador}>
          <input
            data-testid="campo-localizador"
            value={localizador}
            autoComplete="off"
            onChange={(e) => setLocalizador(e.target.value)}
            className={CLASSE_CAMPO}
          />
        </Rotulado>
      </div>
      <Rotulado rotulo={t.detalhes}>
        <textarea
          data-testid="campo-detalhes"
          value={detalhes}
          rows={3}
          onChange={(e) => setDetalhes(e.target.value)}
          className={`${CLASSE_CAMPO} py-2`}
        />
      </Rotulado>

      <fieldset className="space-y-1">
        <legend className="font-semibold">{t.paraQuem}</legend>
        <p className="text-sm text-gray-700">{t.paraQuemAjuda}</p>
        {opcoes.map((p) => (
          <label key={p.id} className="flex min-h-11 items-center gap-3 text-base">
            <input
              type="checkbox"
              data-testid={`pessoa-reserva-${p.id}`}
              checked={pessoas.includes(p.id)}
              onChange={(e) =>
                setPessoas((atual) => (e.target.checked ? [...atual, p.id] : atual.filter((x) => x !== p.id)))
              }
              className="size-6"
            />
            <span className="break-words">{p.ativo ? p.nome : textos.reservas.exMembro(p.nome)}</span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <Botao large rounded type="submit" data-testid="salvar-reserva" ocupado={ocupado} className="w-auto">
          {t.salvar}
        </Botao>
        <Botao
          large
          rounded
          tonal
          type="button"
          data-testid="cancelar-reserva"
          ocupado={ocupado}
          onClick={aoCancelar}
          className="w-auto"
        >
          {t.cancelar}
        </Botao>
      </div>
    </form>
  );
}
