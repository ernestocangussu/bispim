// Leitura da resposta da AeroDataBox (F17, PR 2): `GET /flights/number/{numero}/{data}` devolve uma lista de trechos.
// Função pura: guarda só os campos de VooEncontrado, que são os que a tela usa e os termos permitem guardar.
import { deslocamentoMinutos, fusoValido } from '../shared/reserva';
import type { PontaDoVoo, VooEncontrado } from '../shared/transporte';

export type { PontaDoVoo, VooEncontrado } from '../shared/transporte';

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Texto aparado e não vazio; null para o resto. */
function texto(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t : null;
}

// Data e hora com espaço ou `T`, segundos opcionais e o deslocamento (`Z`, `+00:00` ou `+0000`) opcional.
// A AeroDataBox manda `2027-03-10 22:00+00:00` no local e `2027-03-10 22:00Z` no UTC (formato provável).
const DATA_HORA = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

interface DataHoraLida {
  /** `AAAA-MM-DDTHH:MM`, como foi escrita. */
  relogio: string;
  /** Deslocamento em minutos; null sem ele. */
  deslocamento: number | null;
}

function lerDataHora(v: unknown): DataHoraLida | null {
  const m = typeof v === 'string' ? DATA_HORA.exec(v.trim()) : null;
  if (!m) return null;
  const [, a, me, d, h, mi, , desl] = m;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  const ms = Date.UTC(Number(a), Number(me) - 1, Number(d), Number(h), Number(mi));
  if (!new Date(ms).toISOString().startsWith(`${a}-${me}-${d}`)) return null;
  let deslocamento: number | null = null;
  if (desl === 'Z') deslocamento = 0;
  else if (desl) {
    const n = desl.replace(':', '');
    deslocamento = (n.startsWith('-') ? -1 : 1) * (Number(n.slice(1, 3)) * 60 + Number(n.slice(3, 5)));
  }
  return { relogio: `${a}-${me}-${d}T${h}:${mi}`, deslocamento };
}

/** Instante UTC (ms, no minuto) do texto `utc` da API; null se não vier em UTC. */
function lerUtc(v: unknown): number | null {
  const lido = lerDataHora(v);
  if (!lido || lido.deslocamento === null) return null;
  return Date.parse(`${lido.relogio}:00Z`) - lido.deslocamento * 60_000;
}

/** Hora local do instante `utc` no `fuso`, em `AAAA-MM-DDTHH:MM`. */
function relogioNoFuso(utc: number, fuso: string): string | null {
  const minutos = deslocamentoMinutos(fuso, utc);
  return minutos === null ? null : new Date(utc + minutos * 60_000).toISOString().slice(0, 16);
}

/**
 * Hora local do horário programado, conferida: a hora do `local` tem de ser a que o `utc` dá no `fuso`. Sem `utc`,
 * sem fuso, ou se não bate (inclusive o deslocamento escrito no `local`): null.
 */
function horaConferida(horario: unknown, fuso: string | null): string | null {
  if (!fuso || !ehObjeto(horario)) return null;
  const local = lerDataHora(horario.local);
  const utc = lerUtc(horario.utc);
  if (!local || utc === null) return null;
  if (relogioNoFuso(utc, fuso) !== local.relogio) return null;
  if (local.deslocamento !== null && Date.parse(`${local.relogio}:00Z`) - local.deslocamento * 60_000 !== utc) {
    return null;
  }
  return local.relogio;
}

/** Uma ponta do trecho (`departure` ou `arrival`); null sem aeroporto. */
function lerPonta(v: unknown): PontaDoVoo | null {
  if (!ehObjeto(v) || !ehObjeto(v.airport)) return null;
  const a = v.airport;
  const iata = texto(a.iata);
  const aeroporto = texto(a.name) ?? texto(a.shortName) ?? iata;
  if (!aeroporto) return null;
  const fusoLido = texto(a.timeZone);
  // O Intl do Worker é quem diz se o fuso existe: o mesmo que converte as datas.
  const fuso = fusoLido && fusoValido(fusoLido) ? fusoLido : null;
  return { iata, aeroporto, cidade: texto(a.municipalityName), fuso, local: horaConferida(v.scheduledTime, fuso) };
}

/**
 * Trechos da resposta, na ordem da API, só os que têm aeroporto de partida. Resposta fora do formato: lista vazia.
 * `numero` é o da API (ex.: "AB 1234"), ou vazio; a rota troca pelo número buscado (no codeshare, o da API é o da operadora).
 */
export function lerRespostaDoVoo(json: unknown): VooEncontrado[] {
  if (!Array.isArray(json)) return [];
  const voos: VooEncontrado[] = [];
  for (const item of json) {
    if (!ehObjeto(item)) continue;
    const partida = lerPonta(item.departure);
    if (!partida) continue;
    voos.push({
      numero: texto(item.number) ?? '',
      companhia: ehObjeto(item.airline) ? texto(item.airline.name) : null,
      partida,
      chegada: lerPonta(item.arrival),
    });
  }
  return voos;
}
