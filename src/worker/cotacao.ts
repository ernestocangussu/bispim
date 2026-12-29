// Cotação do dia (F05), pela Frankfurter v1 (Banco Central Europeu): 1 euro em libras e em reais. A primeira leitura de um
// dia fica gravada e vale para todos os gastos dele, em todas as viagens. O pedido só leva o dia: nada de quem usa o app.
import type { Taxas } from '../shared/gasto';
import { dataValida } from '../shared/viagem';
import { AGORA } from './convite';
import { comando } from './reservas';
import { primeira } from './viagens';

const ESPERA_MS = 3_000;
/** Fim de semana e feriado usam o último dia útil; mais velha que isto, a taxa não é do dia pedido. */
const ATRASO_MAX_DIAS = 10;
/** Diferença de uma cotação gravada de dia próximo a partir da qual a nova é tratada como erro do serviço. */
const SALTO_MAX_PORCENTO = 15;
/** Quão longe pode estar o dia da cotação comparada: entre dias distantes, o câmbio muda mesmo. */
const PROXIMA_MAX_DIAS = 10;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface Cotacao extends Taxas {
  /** O dia útil em que a taxa foi publicada. */
  taxaDia: string;
}

const COLUNAS = `gbp_e6 AS gbpE6, brl_e6 AS brlE6, taxa_dia AS taxaDia`;
const DO_DIA = `SELECT ${COLUNAS} FROM cotacao WHERE dia = ?1`;

/** A cotação gravada para o dia; não chama o serviço. */
export const cotacaoGravada = (db: D1Database, dia: string) => comando(db, DO_DIA, [dia]).first<Cotacao>();

/** A resposta do serviço, até 3 s contando a leitura do corpo; null em qualquer falha. */
async function pedir(env: Env, dia: string): Promise<unknown> {
  // Em `vars`, o tipo é o valor escrito lá; aqui ela pode faltar.
  const { FRANKFURTER_URL: base } = env as { FRANKFURTER_URL?: string };
  if (!base || !URL.canParse(base)) return null;
  const controle = new AbortController();
  let relogio: ReturnType<typeof setTimeout> | null = null;
  // O prazo vale mesmo que a resposta não atenda ao cancelamento.
  const prazo = new Promise<null>((fim) => {
    relogio = setTimeout(() => {
      controle.abort();
      fim(null);
    }, ESPERA_MS);
  });
  const pedido = async (): Promise<unknown> => {
    try {
      const resposta = await fetch(`${base.replace(/\/+$/, '')}/v1/${dia}?base=EUR&symbols=GBP,BRL`, {
        redirect: 'manual',
        signal: controle.signal,
      });
      if (resposta.status === 200) return JSON.parse(await resposta.text());
      void resposta.body?.cancel().catch(() => undefined);
      console.warn(`Cotação: a Frankfurter respondeu ${resposta.status}.`);
      return null;
    } catch {
      return null;
    }
  };
  try {
    return await Promise.race([pedido(), prazo]);
  } finally {
    if (relogio !== null) clearTimeout(relogio);
  }
}

/** Milionésimos; null se não for uma taxa. */
function taxaE6(bruto: unknown): number | null {
  if (typeof bruto !== 'number') return null;
  const e6 = Math.round(bruto * 1e6);
  return Number.isSafeInteger(e6) && e6 > 0 ? e6 : null;
}

function lerResposta(bruto: unknown, dia: string): Cotacao | null {
  const r = bruto as { base?: unknown; date?: unknown; rates?: { GBP?: unknown; BRL?: unknown } | null } | null;
  if (r?.base !== 'EUR' || !dataValida(r.date)) return null;
  const atraso = (Date.parse(dia) - Date.parse(r.date)) / DIA_MS;
  if (atraso < 0 || atraso > ATRASO_MAX_DIAS) return null;
  const gbpE6 = taxaE6(r.rates?.GBP);
  const brlE6 = taxaE6(r.rates?.BRL);
  return gbpE6 && brlE6 ? { gbpE6, brlE6, taxaDia: r.date } : null;
}

const saltou = (nova: number, antes: number) => Math.abs(nova - antes) * 100 > antes * SALTO_MAX_PORCENTO;

/** A gravada para o dia ou, se ainda não há, a do serviço, que fica gravada. null: sem cotação. */
export async function cotacaoDoDia(env: Env, dia: string): Promise<Cotacao | null> {
  const db = env.DB;
  const [doDia, proxima] = await db.batch([
    comando(db, DO_DIA, [dia]),
    comando(
      db,
      // A faixa de `dia` é a da chave: `taxa_dia` é até ATRASO_MAX_DIAS antes dele.
      `SELECT ${COLUNAS} FROM cotacao
       WHERE dia BETWEEN date(?1, '-${PROXIMA_MAX_DIAS} days') AND date(?1, '+${PROXIMA_MAX_DIAS + ATRASO_MAX_DIAS} days')
         AND abs(julianday(taxa_dia) - julianday(?1)) <= ${PROXIMA_MAX_DIAS}
       ORDER BY abs(julianday(taxa_dia) - julianday(?1)), taxa_dia DESC LIMIT 1`,
      [dia],
    ),
  ]);
  const gravada = primeira<Cotacao>(doDia);
  if (gravada) return gravada;
  const nova = lerResposta(await pedir(env, dia), dia);
  if (!nova) return null;
  const perto = primeira<Cotacao>(proxima);
  if (perto && (saltou(nova.gbpE6, perto.gbpE6) || saltou(nova.brlE6, perto.brlE6))) {
    console.warn('Cotação: longe demais da gravada num dia próximo; recusada.');
    return null;
  }
  // Se outra pessoa gravou antes, vale a dela.
  const [, valendo] = await db.batch([
    comando(
      db,
      `INSERT INTO cotacao (dia, gbp_e6, brl_e6, taxa_dia, lida_em) VALUES (?1, ?2, ?3, ?4, ${AGORA})
       ON CONFLICT (dia) DO NOTHING`,
      [dia, nova.gbpE6, nova.brlE6, nova.taxaDia],
    ),
    comando(db, DO_DIA, [dia]),
  ]);
  return primeira<Cotacao>(valendo) ?? null;
}
