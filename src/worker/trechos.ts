// Tempo de transporte público entre dois itens do Roteiro (F12, PR 3b), pelo Transitous. Cada tempo é gravado e serve a todos
// os membros. O serviço é de voluntários: um pedido por trecho, com teto por dia.
// O endereço do pedido leva coordenadas: nem ele nem o erro do `fetch` entram em log, resposta ou exceção.
import { regraDoLink, type Ponto } from '../shared/rota-maps';
import type { TipoReserva } from '../shared/reserva';
import { chaveDoTrecho, dataDeReferencia, escolherViagem, pontoCurto } from '../shared/trecho';
import { AGORA } from './convite';
import { comando } from './reservas';
import { ACESSO, primeira } from './viagens';

/** Neste ambiente. O Transitous pede para combinar antes acima de 720 em 24 h, somando os dois ambientes. */
const PEDIDOS_POR_DIA_MAX = 300;
const ESPERA_MS = 12_000;
/** Quanto a busca reserva o trecho: mais que a espera. */
const RESERVA_MS = 20_000;
const GUARDA_MS = 30 * 24 * 60 * 60 * 1000;
/** Quanto esperar para pedir de novo o trecho sem rota e o que falhou. */
const SEM_ROTA_MS = 6 * 60 * 60 * 1000;
const FALHOU_MS = 60 * 60 * 1000;
const APP = 'Bispim/1.0';

const SOU_MEMBRO = `EXISTS (SELECT 1 FROM ${ACESSO})`;
const QUEM = `SELECT 1 AS membro FROM ${ACESSO}`;
/** A linha de `trecho` ainda vale. */
const VALE = `em > ${AGORA} - CASE estado WHEN 'achou' THEN ${GUARDA_MS} WHEN 'buscando' THEN ${RESERVA_MS}
  WHEN 'sem_rota' THEN ${SEM_ROTA_MS} ELSE ${FALHOU_MS} END`;
const HOJE = `date('now')`;

/** Os tempos gravados que ainda valem (null: não há rota), pela chave; null se a pessoa não é membro ativo. */
export async function lerTrechos(
  db: D1Database,
  viagemId: string,
  userId: string,
): Promise<Record<string, number | null> | null> {
  const valores = [viagemId, userId];
  const [acesso, trechos] = await db.batch([
    comando(db, QUEM, valores),
    comando(
      db,
      `SELECT chave, minutos FROM trecho
       WHERE viagem_id = ?1 AND estado IN ('achou', 'sem_rota') AND ${VALE} AND ${SOU_MEMBRO}`,
      valores,
    ),
  ]);
  if (!primeira(acesso)) return null;
  const linhas = (trechos?.results ?? []) as unknown as { chave: string; minutos: number | null }[];
  return Object.fromEntries(linhas.map((l) => [l.chave, l.minutos]));
}

interface LinhaDoItem {
  id: string;
  /** null: é um lugar. */
  tipo: TipoReserva | null;
  lat: number | null;
  lng: number | null;
  osmLat: number | null;
  osmLng: number | null;
}

/** O ponto exato e, sem ele, o aproximado, como na tela. null: não tem. */
type Ponta = Ponto | null | 'nao_existe';

function pontaDe(item: LinhaDoItem | undefined): Ponta {
  if (!item) return 'nao_existe';
  // No transporte, um ponto não diria se é o da partida ou o da chegada.
  if (item.tipo && regraDoLink(item.tipo) === 'nao_usa') return null;
  if (item.lat !== null && item.lng !== null) return { lat: item.lat, lng: item.lng };
  return item.osmLat !== null && item.osmLng !== null ? { lat: item.osmLat, lng: item.osmLng } : null;
}

/** Onde os dois itens (reservas ou lugares da viagem) estão agora; null se a pessoa não é membro ativo. */
export async function lerPontas(
  db: D1Database,
  viagemId: string,
  userId: string,
  ids: { de: string; para: string },
): Promise<{ de: Ponta; para: Ponta } | null> {
  const valores = [viagemId, userId, ids.de, ids.para];
  const daViagem = `WHERE viagem_id = ?1 AND id IN (?3, ?4) AND ${SOU_MEMBRO}`;
  const [acesso, itens] = await db.batch([
    comando(db, QUEM, valores),
    comando(
      db,
      `SELECT id, tipo, lat, lng, osm_lat AS osmLat, osm_lng AS osmLng FROM reserva ${daViagem}
       UNION ALL SELECT id, NULL, lat, lng, osm_lat, osm_lng FROM lugar ${daViagem}`,
      valores,
    ),
  ]);
  if (!primeira(acesso)) return null;
  const linhas = (itens?.results ?? []) as unknown as LinhaDoItem[];
  const ponta = (id: string) => pontaDe(linhas.find((l) => l.id === id));
  return { de: ponta(ids.de), para: ponta(ids.para) };
}

// ---- Pedido ----

interface Servico {
  base: string;
  /** Nome e versão do app e o endereço do código, como pedem as regras do Transitous. */
  identificacao: string;
}

/** null sem o endereço do serviço ou sem o contato: fica desligado. */
function configuracao(env: Env): Servico | null {
  // Em `vars`, o tipo é o valor escrito lá; aqui ela pode faltar.
  const { TRANSITOUS_URL: base, REPOSITORIO_URL: contato } = env as { TRANSITOUS_URL?: string } & Env;
  if (!base || !URL.canParse(base) || !contato || !URL.canParse(contato)) return null;
  return { base: base.replace(/\/+$/, ''), identificacao: `${APP} (+${contato})` };
}

/** Um pedido, com 12 s no máximo, contando a leitura do corpo. null em qualquer falha; 'freado' no 429. */
async function pedir({ base, identificacao }: Servico, parametros: Record<string, string>): Promise<unknown> {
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
      const resposta = await fetch(`${base}/api/v6/plan?${new URLSearchParams(parametros)}`, {
        headers: { 'user-agent': identificacao },
        redirect: 'manual',
        signal: controle.signal,
      });
      if (resposta.status === 200) return JSON.parse(await resposta.text());
      void resposta.body?.cancel().catch(() => undefined);
      // Só o código: diz se o serviço está fora do ar ou freando o app (429).
      console.warn(`Tempo de transporte: o Transitous respondeu ${resposta.status}.`);
      return resposta.status === 429 ? 'freado' : null;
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

type Resultado =
  | { estado: 'achou'; minutos: number }
  | { estado: 'sem_rota'; minutos: null }
  /** `freado`: o serviço pediu para esperar (429). */
  | { estado: 'falhou'; minutos: null; freado: boolean };

async function consultar(servico: Servico, de: Ponto, para: Ponto): Promise<Resultado> {
  const pedida = dataDeReferencia(new Date().toISOString().slice(0, 10), de.lng);
  const resposta = await pedir(servico, {
    fromPlace: pontoCurto(de),
    toPlace: pontoCurto(para),
    time: pedida,
    timetableView: 'false',
    directModes: '',
    detailedLegs: 'false',
    detailedTransfers: 'false',
    realtimeMode: 'OFF',
    timeout: '10',
  });
  // Sem a lista, o formato é outro: não quer dizer que não há rota.
  if (!Array.isArray((resposta as { itineraries?: unknown } | null)?.itineraries))
    return { estado: 'falhou', minutos: null, freado: resposta === 'freado' };
  const minutos = escolherViagem(resposta, pedida);
  return minutos === null ? { estado: 'sem_rota', minutos } : { estado: 'achou', minutos };
}

// ---- Um trecho ----

export type RespostaDoTrecho =
  | { chave: string; minutos: number | null }
  /**
   * `trecho`: só este espera, porque falhou há pouco. `falhou`: o pedido saiu agora e falhou. `servico`: não adianta pedir
   * outro agora.
   */
  | { estado: 'aguarde'; motivo: Motivo };

type Motivo = 'trecho' | 'falhou' | 'servico';

const aguarde = (motivo: Motivo): RespostaDoTrecho => ({ estado: 'aguarde', motivo });

/**
 * O tempo gravado ou, se falta, o do Transitous. Um pedido só, mesmo com duas pessoas juntas, e nunca mais que o teto do dia:
 * a reserva do trecho e o contador vêm antes dele, na mesma transação.
 */
export async function tempoDoTrecho(
  env: Env,
  viagemId: string,
  userId: string,
  de: Ponto,
  para: Ponto,
): Promise<RespostaDoTrecho> {
  const db = env.DB;
  const chave = chaveDoTrecho(de, para);
  const valores = [viagemId, userId, chave];
  const servico = configuracao(env);

  const reserva = [
    // Com o teto do dia atingido, o trecho não é reservado à toa.
    comando(
      db,
      `INSERT INTO trecho (viagem_id, chave, minutos, estado, em)
       SELECT ?1, ?3, NULL, 'buscando', ${AGORA} WHERE ${SOU_MEMBRO}
         AND NOT EXISTS (SELECT 1 FROM uso_transitous WHERE dia = ${HOJE} AND pedidos >= ${PEDIDOS_POR_DIA_MAX})
       ON CONFLICT (viagem_id, chave) DO UPDATE
         SET minutos = excluded.minutos, estado = excluded.estado, em = excluded.em WHERE NOT (${VALE})`,
      valores,
    ),
    // Só conta se o trecho acabou de ser reservado.
    comando(
      db,
      `INSERT INTO uso_transitous (dia, pedidos) SELECT ${HOJE}, 1 WHERE changes() > 0
       ON CONFLICT (dia) DO UPDATE SET pedidos = pedidos + 1 WHERE pedidos < ${PEDIDOS_POR_DIA_MAX}
       RETURNING pedidos`,
      [],
    ),
  ];
  const resultados = await db.batch([
    comando(db, `DELETE FROM trecho WHERE viagem_id = ?1 AND em <= ${AGORA} - ${GUARDA_MS} AND ${SOU_MEMBRO}`, valores),
    ...(servico ? reserva : []),
    comando(db, `SELECT estado, minutos, em FROM trecho WHERE viagem_id = ?1 AND chave = ?3 AND ${VALE}`, valores),
  ]);
  const linha = primeira<{ estado: string; minutos: number | null; em: number }>(resultados.at(-1));
  const minhaVez = servico !== null && primeira(resultados[2]) !== undefined;

  if (!minhaVez || !linha) {
    if (linha?.estado === 'achou' || linha?.estado === 'sem_rota') return { chave, minutos: linha.minutos };
    return aguarde(linha?.estado === 'falhou' ? 'trecho' : 'servico');
  }

  const resultado = await consultar(servico, de, para);
  const { estado, minutos } = resultado;
  // Se a vez venceu e outra pessoa reservou o trecho, `em` é outro, e a resposta atrasada não vale.
  await comando(
    db,
    `UPDATE trecho SET estado = ?3, minutos = ?4, em = ${AGORA}
     WHERE viagem_id = ?1 AND chave = ?2 AND estado = 'buscando' AND em = ?5`,
    [viagemId, chave, estado, minutos, linha.em],
  ).run();
  if (resultado.estado === 'falhou') return aguarde(resultado.freado ? 'servico' : 'falhou');
  return { chave, minutos };
}
