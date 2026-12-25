// Contas de datas da viagem, sem React. "Hoje" é sempre o dia do aparelho (AAAA-MM-DD), que quem chama informa.
import { foraDasDatas } from '../shared/datas-da-viagem';
import { diasEntre, diaTodo } from '../shared/reserva';
import type { Lugar, PontaReserva, Reserva, ResumoViagem, Viagem } from './api';
import { datasDaReserva } from './datas';
import { agruparPorDia } from './horarioReserva';

/**
 * A viagem que o app abre sozinho: a em andamento (com mais de uma, a que começou por último) ou, sem nenhuma, a
 * próxima. Empate: o menor `id`. null se só há passadas, ou nenhuma.
 */
export function viagemParaAbrir(viagens: ResumoViagem[], hoje: string): string | null {
  const menorId = (a: ResumoViagem, b: ResumoViagem) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const porInicio = (a: ResumoViagem, b: ResumoViagem) =>
    a.dataInicio < b.dataInicio ? -1 : a.dataInicio > b.dataInicio ? 1 : 0;
  const emAndamento = viagens
    .filter((v) => v.dataInicio <= hoje && hoje <= v.dataFim)
    .sort((a, b) => porInicio(b, a) || menorId(a, b));
  const futuras = viagens.filter((v) => v.dataInicio > hoje).sort((a, b) => porInicio(a, b) || menorId(a, b));
  return (emAndamento[0] ?? futuras[0])?.id ?? null;
}

type Datas = Pick<Viagem, 'dataInicio' | 'dataFim'>;

const DIA_MS = 86_400_000;
/** Viagem mais longa que isto mostra só os dias em que há algo. */
const DIAS_MAX = 60;

const somarDias = (dia: string, n: number) =>
  new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const diaDe = (p: PontaReserva) => p.local.slice(0, 10);
const emAndamento = (v: Datas, hoje: string) => v.dataInicio <= hoje && hoje <= v.dataFim;

export interface DiaDoRoteiro {
  dia: string;
  /** Posição na viagem, a partir de 1. null: fora das datas dela. */
  numero: number | null;
  /** As que começam neste dia, pela data local: as de dia todo primeiro e, no resto, a ordem recebida (a da API). */
  reservas: Reserva[];
  /** Hospedagens que começaram antes e terminam neste dia ou depois. */
  hospedagens: Reserva[];
  /** Os lugares postos neste dia, na ordem recebida. */
  lugares: Lugar[];
}

/**
 * Todos os dias da viagem, mais os de fora dela em que começa uma reserva, acaba uma hospedagem ou há um lugar. Com mais
 * de 60 dias de viagem, só os dias assim e, com ela em andamento, hoje: pode não haver nenhum.
 */
export function diasDoRoteiro(viagem: Datas, reservas: Reserva[], hoje: string, lugares: Lugar[] = []): DiaDoRoteiro[] {
  const porDia = new Map(agruparPorDia(reservas).map((g) => [g.dia, g.reservas]));
  const comSaida = reservas.flatMap((r) => (r.tipo === 'hospedagem' && r.fim ? [{ r, saida: diaDe(r.fim) }] : []));
  const dias = new Set([...porDia.keys(), ...comSaida.map((h) => h.saida), ...lugares.flatMap((l) => l.dias)]);
  const total = diasEntre(viagem.dataInicio, viagem.dataFim) + 1;
  if (total <= DIAS_MAX) for (let i = 0; i < total; i++) dias.add(somarDias(viagem.dataInicio, i));
  else if (emAndamento(viagem, hoje)) dias.add(hoje);
  return [...dias].sort().map((dia) => {
    const doDia = porDia.get(dia) ?? [];
    return {
      dia,
      numero: emAndamento(viagem, dia) ? diasEntre(viagem.dataInicio, dia) + 1 : null,
      reservas: [...doDia.filter((r) => diaTodo(r.inicio.local)), ...doDia.filter((r) => !diaTodo(r.inicio.local))],
      hospedagens: comSaida.filter((h) => diaDe(h.r.inicio) < dia && dia <= h.saida).map((h) => h.r),
      lugares: lugares.filter((l) => l.dias.includes(dia)),
    };
  });
}

export type ItemDoDia = { tipo: 'reserva'; reserva: Reserva } | { tipo: 'lugar'; lugar: Lugar };

export const idDoItem = (i: ItemDoDia): string => (i.tipo === 'reserva' ? i.reserva.id : i.lugar.id);

/**
 * Reservas e lugares de um dia numa lista só. As reservas ficam na ordem recebida (a de `diasDoRoteiro`), qualquer que
 * seja a `ordem` gravada (ids; null: nenhuma). Cada lugar vem depois da reserva que o antecede nela e ainda está no dia,
 * ou no começo, se não há nenhuma; o que não está nela vai para o fim. Um id que não está no dia é ignorado.
 */
export function ordenarDia(reservas: Reserva[], lugares: Lugar[], ordem: string[] | null): ItemDoDia[] {
  const doDia = new Set(reservas.map((r) => r.id));
  const porId = new Map(lugares.map((l) => [l.id, l]));
  // Os lugares que seguem cada reserva; null: os do começo.
  const depoisDe = new Map<string | null, Lugar[]>();
  let anterior: string | null = null;
  for (const id of ordem ?? []) {
    const lugar = porId.get(id);
    if (lugar) {
      depoisDe.set(anterior, [...(depoisDe.get(anterior) ?? []), lugar]);
      porId.delete(id);
    } else if (doDia.has(id)) anterior = id;
  }
  const seguintes = (id: string | null) =>
    (depoisDe.get(id) ?? []).map((lugar): ItemDoDia => ({ tipo: 'lugar', lugar }));
  return [
    ...seguintes(null),
    ...reservas.flatMap((reserva): ItemDoDia[] => [{ tipo: 'reserva', reserva }, ...seguintes(reserva.id)]),
    ...[...porId.values()].map((lugar): ItemDoDia => ({ tipo: 'lugar', lugar })),
  ];
}

/** Cópia da lista com o lugar na posição `para` (de 0 à última; fora disso, a mais perto). */
export function moverLugar(itens: ItemDoDia[], lugarId: string, para: number): ItemDoDia[] {
  const lugar = itens.find((i) => i.tipo === 'lugar' && i.lugar.id === lugarId);
  if (!lugar) return [...itens];
  const outros = itens.filter((i) => i !== lugar);
  const posicao = Math.min(Math.max(para, 0), outros.length);
  return [...outros.slice(0, posicao), lugar, ...outros.slice(posicao)];
}

/**
 * Cada item do dia e o seguinte, na ordem. Com uma hospedagem em curso, e só uma, o primeiro trecho sai dela: com duas,
 * não dá para saber de qual cada pessoa sai.
 */
export function trechosDoDia(itens: ItemDoDia[], hospedagens: Reserva[]): { de: ItemDoDia; para: ItemDoDia }[] {
  const paradas: ItemDoDia[] =
    hospedagens.length === 1 ? [{ tipo: 'reserva', reserva: hospedagens[0]! }, ...itens] : itens;
  return paradas.slice(1).map((para, i) => ({ de: paradas[i]!, para }));
}

export type Contagem =
  { tipo: 'faltam'; dias: number } | { tipo: 'dia'; n: number; total: number } | { tipo: 'encerrada' };

/** Quantos dias faltam (na véspera, 1), em que dia a viagem está, ou que ela acabou. */
export function contagem(viagem: Datas, hoje: string): Contagem {
  if (hoje < viagem.dataInicio) return { tipo: 'faltam', dias: diasEntre(hoje, viagem.dataInicio) };
  if (hoje > viagem.dataFim) return { tipo: 'encerrada' };
  return {
    tipo: 'dia',
    n: diasEntre(viagem.dataInicio, hoje) + 1,
    total: diasEntre(viagem.dataInicio, viagem.dataFim) + 1,
  };
}

/**
 * A próxima reserva da pessoa: a do grupo todo ou que a inclui, com hora marcada, de menor início depois de `agora` (ms);
 * empate, a ordem recebida. Só com a viagem em andamento ou quando faltam até 24 h, mesmo fora das datas da viagem.
 */
export function aSeguir(
  viagem: Datas,
  reservas: Reserva[],
  usuarioId: string,
  agora: number,
  hoje: string,
): Reserva | null {
  let proxima: Reserva | null = null;
  for (const r of reservas) {
    if (diaTodo(r.inicio.local) || r.inicio.utc <= agora) continue;
    if (r.pessoas.length > 0 && !r.pessoas.some((p) => p.id === usuarioId)) continue;
    if (!proxima || r.inicio.utc < proxima.inicio.utc) proxima = r;
  }
  if (!proxima) return null;
  return emAndamento(viagem, hoje) || proxima.inicio.utc - agora <= DIA_MS ? proxima : null;
}

// ---- Visão geral ----

/** As hospedagens que começaram antes deste dia e terminam depois dele: sem o dia da saída, que `hospedagens` inclui. */
export const hospedagensNoMeio = ({ dia, hospedagens }: DiaDoRoteiro): Reserva[] =>
  hospedagens.filter((r) => r.fim !== null && diaDe(r.fim) > dia);

/** Antes desta hora local ainda é a noite do dia anterior. */
const FIM_DA_MADRUGADA = '04:00';

/** O dia da noite em que a reserva começa. Dia todo: o próprio dia. */
function noiteDoInicio({ local }: PontaReserva): string {
  const dia = local.slice(0, 10);
  return !diaTodo(local) && local.slice(11, 16) < FIM_DA_MADRUGADA ? somarDias(dia, -1) : dia;
}

const PASSAM_A_NOITE: readonly Reserva['tipo'][] = ['voo', 'trem', 'onibus'];

/** As noites que a reserva cobre, de `de` a `ate`, incluídas; null: nenhuma. */
function noitesCobertas(r: Reserva): { de: string; ate: string } | null {
  const de = noiteDoInicio(r.inicio);
  if (r.tipo === 'hospedagem') return { de, ate: r.fim ? somarDias(diaDe(r.fim), -1) : de };
  if (!PASSAM_A_NOITE.includes(r.tipo) || !r.fim) return null;
  // A viagem que termina na madrugada não cobre a noite dela.
  return { de, ate: somarDias(noiteDoInicio(r.fim), -1) };
}

/**
 * Os dias cuja noite ninguém tem onde dormir, de hoje (ou do início da viagem) à véspera do fim, pelas horas locais. A
 * hospedagem de uma pessoa cobre a noite do grupo; voo, trem e ônibus que chegam às 04:00 ou depois também. Sem nenhuma
 * reserva, lista vazia.
 */
export function noitesSemHospedagem(viagem: Datas, reservas: Reserva[], hoje: string): string[] {
  if (reservas.length === 0) return [];
  const cobertas = reservas.flatMap((r) => noitesCobertas(r) ?? []);
  const noites: string[] = [];
  const primeira = hoje > viagem.dataInicio ? hoje : viagem.dataInicio;
  for (let dia = primeira; dia < viagem.dataFim; dia = somarDias(dia, 1)) {
    if (!cobertas.some((c) => c.de <= dia && dia <= c.ate)) noites.push(dia);
  }
  return noites;
}

/** As próximas do grupo todo e de qualquer pessoa, por início; as de dia todo valem até o fim do dia. */
export function proximasReservas(reservas: Reserva[], agora: number, hoje: string, max: number): Reserva[] {
  return reservas
    .filter((r) => (diaTodo(r.inicio.local) ? r.inicio.local >= hoje : r.inicio.utc > agora))
    .sort((a, b) => a.inicio.utc - b.inicio.utc)
    .slice(0, max);
}

/** As que começam ou terminam fora das datas da viagem, na ordem recebida. */
export const reservasForaDaViagem = (viagem: Datas, reservas: Reserva[]): Reserva[] =>
  reservas.filter((r) => foraDasDatas(viagem, datasDaReserva(r)) !== null);
