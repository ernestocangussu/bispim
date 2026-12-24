// Quanto se leva de um item do Roteiro ao seguinte (F12, PR 3): estimativa pela linha reta link da rota entre os dois e,
// acima de 3 km, as contas do tempo de transporte público. Nada aqui consulta serviço de fora (worker/trechos.ts).
import { LINK_MAX, pontoNoLink, type Ponto } from './rota-maps';

/** Um lado do trecho. */
export interface Parada {
  /** O ponto exato, do link do Google Maps. O aproximado nunca vem aqui: o link levaria a um lugar que é um palpite. */
  ponto: Ponto | null;
  /** Nome e endereço; no transporte, a chegada (de onde se sai) ou a partida (para onde se vai). */
  texto: string | null;
  transporte: boolean;
}

/** Valores sem arredondar; na tela, `minutosNaTela` e `kmNaTela`. */
export type Estimativa =
  | { modo: 'pe'; km: number; min: number }
  /** Longe demais para ir a pé: só a distância. */
  | { modo: 'longo'; km: number; minPe: number };

const RAIO_DA_TERRA_KM = 6371;
/** Quanto a rua é mais longa que a linha reta, e o passo: medidos em 45 pares, 44 com erro de até 20%. */
const DESVIO = 1.2;
const KM_POR_HORA_A_PE = 4.5;
const A_PE_MAX_KM = 3;
const MIN_KM = 0.1;
const MAX_KM = 100;

/** Distância estimada pelas ruas: a linha reta com o desvio. */
export function distanciaKm(de: Ponto, para: Ponto): number {
  const rad = (graus: number) => (graus * Math.PI) / 180;
  const h =
    Math.sin(rad(para.lat - de.lat) / 2) ** 2 +
    Math.cos(rad(de.lat)) * Math.cos(rad(para.lat)) * Math.sin(rad(para.lng - de.lng) / 2) ** 2;
  return 2 * RAIO_DA_TERRA_KM * Math.asin(Math.min(1, Math.sqrt(h))) * DESVIO;
}

/** A menos de 100 m, os dois são praticamente o mesmo lugar. */
export const coladas = (de: Ponto, para: Ponto) => distanciaKm(de, para) < MIN_KM;

/** null: menos de 100 m, ou mais de 100 km, já com o desvio. */
export function estimar(de: Ponto, para: Ponto): Estimativa | null {
  const km = distanciaKm(de, para);
  if (km < MIN_KM || km > MAX_KM) return null;
  const min = (km / KM_POR_HORA_A_PE) * 60;
  return km <= A_PE_MAX_KM ? { modo: 'pe', km, min } : { modo: 'longo', km, minPe: min };
}

/** Até 10 min, de 1 em 1 (mínimo 1); acima, de 5 em 5. */
export function minutosNaTela(min: number): number {
  const inteiro = Math.round(min);
  return inteiro <= 10 ? Math.max(1, inteiro) : Math.round(min / 5) * 5;
}

/** Uma casa até 10 km ("6,4", e "6" sem a casa zero); depois, inteira. */
export const kmNaTela = (km: number): string =>
  km.toLocaleString('pt-BR', { maximumFractionDigits: km < 10 ? 1 : 0, useGrouping: false });

const noLink = ({ ponto, texto, transporte }: Parada) =>
  // No transporte, um ponto não diria se é o da partida ou o da chegada.
  ponto && !transporte ? pontoNoLink(ponto) : texto?.trim() || null;

/** Endereço que abre o Google Maps com a rota entre os dois; null se falta um lado ou se ele passa do limite. */
export function linkEntre(de: Parada, para: Parada, modo: 'walking' | 'transit'): string | null {
  const origem = noLink(de);
  const destino = noLink(para);
  if (!origem || !destino) return null;
  // toWellFormed: um emoji cortado ao meio faria o encodeURIComponent falhar.
  const escrito = (texto: string) => encodeURIComponent(texto.toWellFormed());
  const link =
    `https://www.google.com/maps/dir/?api=1&origin=${escrito(origem)}&destination=${escrito(destino)}` +
    `&travelmode=${modo}`;
  return link.length > LINK_MAX ? null : link;
}

// ---- Transporte público (PR 3b) ----

/** "12.3000,-45.6000": 4 casas são uns 11 m. */
export const pontoCurto = ({ lat, lng }: Ponto): string =>
  // Duas vezes: -0.00001 daria "-0.0000".
  [lat, lng].map((n) => Number(n.toFixed(4)).toFixed(4)).join(',');

/** O nome do trecho, igual no servidor e na tela. Ida e volta são trechos diferentes. */
export const chaveDoTrecho = (de: Ponto, para: Ponto): string => `${pontoCurto(de)};${pontoCurto(para)}`;

const DIA_MS = 86_400_000;
const TERCA = 2;

/**
 * O instante a consultar, em UTC: umas 10h, no lugar, da primeira terça a 7 dias ou mais de `hoje` (AAAA-MM-DD), fora do fim
 * de ano (20/12 a 06/01). A data da viagem não serve: os horários de daqui a mais de um mês ainda faltam em várias cidades.
 */
export function dataDeReferencia(hoje: string, lng: number): string {
  let dia = Date.parse(`${hoje}T00:00:00Z`) + 7 * DIA_MS;
  dia += ((TERCA - new Date(dia).getUTCDay() + 7) % 7) * DIA_MS;
  const mesEDia = () => new Date(dia).toISOString().slice(5, 10);
  while (mesEDia() >= '12-20' || mesEDia() <= '01-06') dia += 7 * DIA_MS;
  const instante = dia + (10 - Math.round(lng / 15)) * 3_600_000;
  return `${new Date(instante).toISOString().slice(0, 19)}Z`;
}

const PARTIDA_MAX_MS = 60 * 60_000;

/**
 * Minutos da viagem que chega primeiro, sem a espera pela partida. null: nenhuma, resposta ilegível, ou a partida é mais de
 * 60 min depois da `pedida` (sem horários para o dia, o serviço responde com o primeiro que tem).
 */
export function escolherViagem(resposta: unknown, pedida: string): number | null {
  const lista = (resposta as { itineraries?: unknown } | null | undefined)?.itineraries;
  if (!Array.isArray(lista)) return null;
  let melhor: { parte: number; chega: number; duracao: number } | null = null;
  for (const item of lista as unknown[]) {
    const { startTime, endTime, duration: duracao } = (item ?? {}) as Record<string, unknown>;
    if (typeof startTime !== 'string' || typeof endTime !== 'string' || typeof duracao !== 'number') continue;
    const [parte, chega] = [Date.parse(startTime), Date.parse(endTime)];
    if (Number.isNaN(parte) || Number.isNaN(chega) || !Number.isFinite(duracao) || duracao <= 0) continue;
    if (!melhor || chega < melhor.chega || (chega === melhor.chega && duracao < melhor.duracao))
      melhor = { parte, chega, duracao };
  }
  // Escrito assim, uma `pedida` ilegível também dá null.
  if (!melhor || !(melhor.parte - Date.parse(pedida) <= PARTIDA_MAX_MS)) return null;
  return Math.max(1, Math.round(melhor.duracao / 60));
}
