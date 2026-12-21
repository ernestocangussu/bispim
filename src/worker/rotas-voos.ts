// Busca do voo pelo código e pela data (F17, PR 2): GET /api/voos?numero=AB1234&data=2027-03-10.
// A chave da AeroDataBox fica só aqui no Worker e nunca sai em resposta, erro ou log.
// Ordem: guarda de 7 dias (sem gastar); senão, chave; uma unidade da cota do mês (atômica); depois a API.
import { Hono, type Context } from 'hono';
import { numeroDoVooParaMostrar, normalizarNumeroDoVoo, type VooEncontrado } from '../shared/transporte';
import type { Auth } from './auth';
import { exigirSessao, semCache, type ComSessao } from './pedido';
import { lerRespostaDoVoo } from './voos';

const DIA_MS = 24 * 60 * 60 * 1000;
/** Os termos da AeroDataBox permitem guardar os dados por 7 dias no máximo. */
const GUARDA_MS = 7 * DIA_MS;
const ESPERA_MS = 5_000;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const diaUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Data no formato e de ontem até hoje + 365 dias, pelo UTC. */
function dataValida(data: string, agora: number): boolean {
  if (!DATA.test(data)) return false;
  const ms = Date.parse(`${data}T00:00:00Z`);
  if (Number.isNaN(ms) || diaUtc(ms) !== data) return false;
  return data >= diaUtc(agora - DIA_MS) && data <= diaUtc(agora + 365 * DIA_MS);
}

type Resultado = { tipo: 'achou'; voos: VooEncontrado[] } | { tipo: 'indisponivel' };

/** Pede à API, com 5 s no máximo. Qualquer falha vira 'indisponivel', sem registrar nada (a chave iria junto). */
async function pedirAApi(env: Env, chave: string, numero: string, data: string): Promise<Resultado> {
  let base: URL;
  try {
    base = new URL(env.AERODATABOX_URL);
  } catch {
    return { tipo: 'indisponivel' };
  }
  const url =
    `${env.AERODATABOX_URL.replace(/\/+$/, '')}/flights/number/${encodeURIComponent(numero)}/${data}` +
    '?dateLocalRole=Departure&withAircraftImage=false&withLocation=false';
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), ESPERA_MS);
  try {
    const resposta = await fetch(url, {
      headers: { 'X-RapidAPI-Key': chave, 'X-RapidAPI-Host': base.host, accept: 'application/json' },
      signal: controle.signal,
    });
    // 204 e 404: a API respondeu que não há esse voo.
    if (resposta.status === 204 || resposta.status === 404) return { tipo: 'achou', voos: [] };
    if (resposta.status !== 200) return { tipo: 'indisponivel' };
    let json: unknown;
    try {
      json = JSON.parse(await resposta.text());
    } catch {
      return { tipo: 'indisponivel' };
    }
    return { tipo: 'achou', voos: lerRespostaDoVoo(json) };
  } catch {
    return { tipo: 'indisponivel' };
  } finally {
    clearTimeout(relogio);
  }
}

const indisponivel = (c: Context<ComSessao>) => c.json({ erro: 'busca_indisponivel' }, 503);

function responder(c: Context<ComSessao>, voos: VooEncontrado[]) {
  if (voos.length === 0) return c.json({ erro: 'voo_nao_encontrado' }, 404);
  return c.json({ voos, fonte: 'aerodatabox' as const });
}

export function criarRotasVoos(obterAuth: () => Auth) {
  const rotas = new Hono<ComSessao>();

  rotas.get('/', semCache, exigirSessao(obterAuth), async (c) => {
    // Limite por pessoa, antes de qualquer outra conta (inclusive as buscas recusadas).
    const { success } = await c.env.LIMITE_VOOS.limit({ key: c.get('userId') });
    if (!success) return c.json({ erro: 'muitas_buscas' }, 429);

    const numero = normalizarNumeroDoVoo(c.req.query('numero') ?? '');
    if (!numero) return c.json({ erro: 'numero_invalido' }, 400);
    const data = c.req.query('data') ?? '';
    const agora = Date.now();
    if (!dataValida(data, agora)) return c.json({ erro: 'data_invalida' }, 400);

    const db = c.env.DB;
    const chaveGuarda = `${numero}|${data}`;
    // Cada busca apaga as vencidas e lê a guarda numa ida só ao banco.
    const [, lida] = await db.batch<{ resultado: string }>([
      db.prepare('DELETE FROM voo_busca WHERE expira_em <= ?1').bind(agora),
      db.prepare('SELECT resultado FROM voo_busca WHERE chave = ?1 AND expira_em > ?2').bind(chaveGuarda, agora),
    ]);
    const guardado = lida?.results[0];
    if (guardado) {
      try {
        return responder(c, JSON.parse(guardado.resultado) as VooEncontrado[]);
      } catch {
        // Linha estragada: segue como se não houvesse guarda (o INSERT abaixo a troca).
      }
    }

    const chave = c.env.AERODATABOX_KEY;
    if (!chave) return indisponivel(c);

    // Uma unidade da cota do mês (UTC), atômica: sem linha alterada, a cota acabou.
    const limite = Number(c.env.VOO_BUSCAS_MES);
    const mes = new Date(agora).toISOString().slice(0, 7);
    const [, soma] = await db.batch([
      db.prepare('INSERT INTO voo_cota (mes, usadas) VALUES (?1, 0) ON CONFLICT (mes) DO NOTHING').bind(mes),
      db
        .prepare('UPDATE voo_cota SET usadas = usadas + 1 WHERE mes = ?1 AND usadas < ?2')
        .bind(mes, Number.isFinite(limite) ? limite : 0),
    ]);
    if (!soma || soma.meta.changes !== 1) return indisponivel(c);

    const resultado = await pedirAApi(c.env, chave, numero, data);
    if (resultado.tipo === 'indisponivel') return indisponivel(c);
    // Vale sempre o número buscado (spec, casos de borda): no codeshare a API devolve o da operadora.
    const mostrado = numeroDoVooParaMostrar(numero);
    const voos = resultado.voos.map((v) => ({ ...v, numero: mostrado }));
    await db
      .prepare(
        'INSERT INTO voo_busca (chave, resultado, expira_em) VALUES (?1, ?2, ?3) ' +
          'ON CONFLICT (chave) DO UPDATE SET resultado = excluded.resultado, expira_em = excluded.expira_em',
      )
      .bind(chaveGuarda, JSON.stringify(voos), Date.now() + GUARDA_MS)
      .run();
    return responder(c, voos);
  });

  return rotas;
}
