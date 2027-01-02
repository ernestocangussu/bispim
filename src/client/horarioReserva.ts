// Contas da tela de reservas (F03) que não dependem do React: agrupamento por dia, horário com a sigla do fuso e a
// lista de fusos. Nada aqui usa o fuso do computador, exceto `fusoDoComputador`.
import { diasEntre, diaTodo, fusoValido, siglaDoFuso } from '../shared/reserva';
import { textos } from '../shared/textos';
import type { PontaReserva, Reserva } from './api';
import { diaCurto, formatarData } from './datas';

/** Grupos pelo dia local do início, em ordem de data local; dentro do grupo, a ordem da API. */
export function agruparPorDia<R extends Pick<Reserva, 'inicio'>>(
  lista: readonly R[],
): { dia: string; reservas: R[] }[] {
  const grupos = new Map<string, R[]>();
  for (const r of lista) {
    const dia = r.inicio.local.slice(0, 10);
    const grupo = grupos.get(dia);
    if (grupo) grupo.push(r);
    else grupos.set(dia, [r]);
  }
  return [...grupos.keys()].sort().map((dia) => ({ dia, reservas: grupos.get(dia)! }));
}

/** Título do grupo: dia da semana e DD/MM/AAAA, calculados só pela data (sem fuso). */
export function tituloDoDia(dia: string): string {
  const semana = new Date(Date.UTC(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)) - 1, Number(dia.slice(8, 10))));
  return textos.reservas.dia(textos.reservas.diasDaSemana[semana.getUTCDay()]!, formatarData(dia));
}

/** "11:00 BRT". Só para ponta com hora. */
export const horaComSigla = (p: PontaReserva) => `${p.local.slice(11, 16)} ${siglaDoFuso(p.fuso, p.utc)}`;

/**
 * Horário local de cada ponta com a sigla do fuso, ex.: "22:00 BRT → 11:00 WET +1". O "+n" aparece quando o fim cai
 * em outro dia local que o início ("-n" se o relógio local do fim estiver num dia anterior).
 */
export function horarioDaReserva(r: Pick<Reserva, 'inicio' | 'fim'>): string {
  const inicio = diaTodo(r.inicio.local) ? textos.reservas.diaTodo : horaComSigla(r.inicio);
  if (!r.fim) return inicio;
  const n = diasEntre(r.inicio.local, r.fim.local);
  // Dia todo, num dia só: diz uma vez (P111).
  if (n === 0 && diaTodo(r.inicio.local) && diaTodo(r.fim.local)) return inicio;
  const salto = n === 0 ? '' : ` ${n > 0 ? '+' : ''}${n}`;
  let fim: string;
  if (!diaTodo(r.fim.local)) fim = horaComSigla(r.fim);
  else fim = n === 0 ? textos.reservas.diaTodo : formatarData(r.fim.local).slice(0, 5);
  return `${inicio} → ${fim}${salto}`;
}

export interface PontaNaTela {
  rotulo: string;
  /** Hora local, ou "Dia todo". */
  hora: string;
  /** Sigla do fuso. null no dia todo. */
  sigla: string | null;
  dia: string;
}

/** Início e fim separados, para o detalhe. Dia todo num dia só: uma ponta (P111). */
export function pontasDaReserva(r: Pick<Reserva, 'tipo' | 'inicio' | 'fim'>): PontaNaTela[] {
  const t = textos.reservas.horarios;
  const ponta = (rotulo: string, p: PontaReserva): PontaNaTela => ({
    rotulo,
    hora: diaTodo(p.local) ? textos.reservas.diaTodo : p.local.slice(11, 16),
    sigla: diaTodo(p.local) ? null : siglaDoFuso(p.fuso, p.utc),
    dia: diaCurto(p.local.slice(0, 10)),
  });
  const hotel = r.tipo === 'hospedagem';
  if (!r.fim || (diaTodo(r.inicio.local) && r.inicio.local === r.fim.local)) {
    return [ponta(hotel ? t.entrada : t.horario, r.inicio)];
  }
  return [ponta(hotel ? t.entrada : t.inicio, r.inicio), ponta(hotel ? t.saida : t.fim, r.fim)];
}

/** Fusos mais usados: vêm primeiro na lista. */
export const FUSOS_COMUNS = ['Europe/London', 'Europe/Lisbon', 'Europe/Paris', 'America/Sao_Paulo'] as const;

/** Fuso do computador; se o navegador não informar um fuso válido, o de São Paulo. */
export function fusoDoComputador(): string {
  try {
    const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (fusoValido(fuso)) return fuso;
  } catch {
    // sem Intl completo
  }
  return 'America/Sao_Paulo';
}

let todos: string[] | null = null;

/** Todos os fusos que o navegador conhece, menos os comuns (calculado uma vez). */
export function outrosFusos(): string[] {
  if (!todos) {
    let lista: string[] = [];
    try {
      lista = Intl.supportedValuesOf('timeZone');
    } catch {
      // navegador sem a lista: só os comuns e o do computador
    }
    const comuns = new Set<string>(FUSOS_COMUNS);
    todos = lista.filter((f) => !comuns.has(f));
  }
  return todos;
}

/** Busca sem diferenciar maiúsculas, com espaço valendo como "_" (ex.: "sao paulo"). */
export function filtrarFusos(lista: readonly string[], busca: string): string[] {
  const termo = busca.trim().toLowerCase().replace(/\s+/g, '_');
  if (!termo) return [...lista];
  return lista.filter((f) => f.toLowerCase().includes(termo));
}

/** Nome do fuso para mostrar ("America/Sao Paulo"); o valor gravado continua o IANA. */
export const nomeDoFuso = (fuso: string) => fuso.replace(/_/g, ' ');
